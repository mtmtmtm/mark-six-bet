import type { PrizeTier } from "../rules";
import type { Draw } from "../types";
import { chronological, mainFrequencies } from "../analysis/frequency";
import { DrawGateModel, type DrawGate } from "../draw-gate/model";
import { crowdObservations, fitCrowdModelFromRows } from "../portfolios/crowd";
import { estimatePrizeTable, expectedPayout } from "../portfolios/probability";
import { hashSeed } from "../portfolios/numbers";
import { STRATEGIES, STRATEGY_IDS, buildPortfolio, strategyProbabilities } from "../portfolios/strategies";
import { emptyTierCounts, fixedPrize, scoreTicket, ticketCost, tierRecord } from "../portfolios/tickets";
import type { PortfolioProbabilities, StrategyId, TierRecord } from "../portfolios/types";

export interface EquityPoint {
  drawId: string;
  drawDate: string;
  stake: number;
  payout: number;
  pnl: number;
  equity: number;
}

export interface WinWayEvent {
  drawId: string;
  drawDate: string;
  numbers: readonly number[];
  specialNumber: number;
  payout: number;
  /** Winning lines per tier in this draw. */
  tiers: TierRecord;
  /** True when a tier 1–3 line won but the draw has no usable dividend for it. */
  unpriced: boolean;
}

export interface BacktestSummary {
  draws: number;
  totalStake: number;
  totalPayout: number;
  netPnl: number;
  roi: number | null;
  hitRateAny: number;
  hitRateBreakeven: number;
  jackpotHits: number;
  maxDrawdown: number;
  bestDraw: { drawId: string; payout: number } | null;
  unpricedHits: number;
  winWays: {
    /** Winning lines per tier over the whole period. */
    tierCounts: TierRecord;
    /** Draws with at least one winning line in each tier. */
    drawsWithTier: TierRecord;
  };
  /** Model expectations per draw, for comparison with the realized rates. */
  expected: { hitRateAny: number; hitRateBreakeven: number; payoutPerDraw: number; method: PortfolioProbabilities["method"] };
}

export interface GateBacktestSummary {
  totalStake: number;
  totalPayout: number;
  netPnl: number;
  roi: number | null;
  drawsPlayed: number;
  centsBack: number | null;
  skippedDraws: number;
  equityCurve: EquityPoint[];
}

export interface StrategyBacktest {
  id: StrategyId;
  label: string;
  structure: string;
  budgetHkd: number;
  summary: BacktestSummary;
  equityCurve: EquityPoint[];
  winWaysTimeline: WinWayEvent[];
  /** Always-play curve with stake/payout zeroed on gate skips; equity rebuilt. */
  gateFiltered: GateBacktestSummary;
}

export interface BacktestOptions {
  budgetHkd: number;
  window: number;
  from?: string | null;
  to?: string | null;
  strategies?: readonly StrategyId[];
}

export interface BacktestResult {
  budgetHkd: number;
  window: number;
  from: string | null;
  to: string | null;
  drawCount: number;
  assumptions: string[];
  strategies: StrategyBacktest[];
  drawGate: {
    assumptions: string[];
    decisions: (Pick<EquityPoint, "drawId" | "drawDate"> & Pick<DrawGate, "action" | "score">)[];
    strategies: { id: StrategyId; alwaysPlay: GateBacktestSummary; gateFiltered: GateBacktestSummary }[];
  };
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Rebuild equity on non-skip draws; skipped draws keep stake/payout 0 and flat equity. */
function gateFilteredPath(
  equityCurve: readonly EquityPoint[],
  decisions: readonly { action: string }[],
): GateBacktestSummary {
  let equity = 0;
  let totalStake = 0;
  let totalPayout = 0;
  let drawsPlayed = 0;
  let skippedDraws = 0;
  const points: EquityPoint[] = [];
  for (let index = 0; index < equityCurve.length; index++) {
    const point = equityCurve[index]!;
    if (decisions[index]?.action === "skip") {
      skippedDraws++;
      points.push({ ...point, stake: 0, payout: 0, pnl: 0, equity });
      continue;
    }
    totalStake += point.stake;
    totalPayout += point.payout;
    drawsPlayed++;
    equity = round2(equity + point.pnl);
    points.push({ ...point, equity });
  }
  const netPnl = round2(totalPayout - totalStake);
  return {
    totalStake,
    totalPayout: round2(totalPayout),
    netPnl,
    roi: totalStake ? round2((100 * netPnl) / totalStake) / 100 : null,
    drawsPlayed,
    centsBack: totalStake ? round2((100 * totalPayout) / totalStake) : null,
    skippedDraws,
    equityCurve: points,
  };
}

function gateSummary(points: readonly EquityPoint[]): GateBacktestSummary {
  return gateFilteredPath(
    points,
    points.map((point) => ({ action: point.stake > 0 ? "play" : "skip" })),
  );
}

/**
 * Full-unit dividends for one historical draw, indexed by tier. Tiers 4–7 use
 * the standard prizes. Tiers 1–3 use the published dividend when the tier had
 * winners; otherwise the value is null because our hypothetical win would have
 * taken a pool we cannot price from the snapshot.
 */
export function drawPrizeTable(draw: Draw): (number | null)[] {
  const table: (number | null)[] = [0];
  for (let tier = 1 as PrizeTier; tier <= 7; tier = (tier + 1) as PrizeTier) {
    const fixed = fixedPrize(tier);
    if (fixed !== null) {
      table[tier] = fixed;
      continue;
    }
    const prize = draw.prizes.find((item) => item.tier === tier);
    table[tier] = prize && prize.unitPrizeHkd !== null && prize.unitPrizeHkd > 0 && (prize.winningUnits ?? 0) > 0
      ? prize.unitPrizeHkd
      : null;
  }
  return table;
}

/**
 * Walk-forward simulation: before each draw, every strategy rebuilds its
 * tickets from frequencies of the preceding `window` draws only (no
 * look-ahead), stakes the same budget, and is scored against the actual main
 * and extra numbers. Our own bets are assumed not to change dividends.
 */
export function runBacktest(draws: readonly Draw[], options: BacktestOptions): BacktestResult {
  const ordered = chronological(draws);
  const { budgetHkd, window } = options;
  const from = options.from ?? null;
  const to = options.to ?? null;
  const ids = options.strategies ?? STRATEGY_IDS;
  const modelPrizes = estimatePrizeTable(ordered);
  const crowdRows = ids.includes("jackpot") ? crowdObservations(ordered) : [];
  const indices: { draw: Draw; index: number }[] = [];
  const decisions: BacktestResult["drawGate"]["decisions"] = [];
  const gate = new DrawGateModel();
  for (const [index, draw] of ordered.entries()) {
    if (to && draw.drawDate > to) break;
    if (!from || draw.drawDate >= from) {
      const { action, score } = gate.evaluate({ isSnowball: draw.isSnowball, estimatedFirstPrizeHkd: null, jackpotHkd: null });
      indices.push({ draw, index });
      decisions.push({ drawId: draw.id, drawDate: draw.drawDate, action, score });
    }
    gate.record(draw);
  }

  const results = ids.map((id) => {
    const equityCurve: EquityPoint[] = [];
    const winWaysTimeline: WinWayEvent[] = [];
    const tierCounts = emptyTierCounts();
    const drawsWithTier = emptyTierCounts();
    let equity = 0;
    let peak = 0;
    let maxDrawdown = 0;
    let totalStake = 0;
    let totalPayout = 0;
    let anyHits = 0;
    let breakevenHits = 0;
    let jackpotHits = 0;
    let unpricedHits = 0;
    let bestDraw: BacktestSummary["bestDraw"] = null;
    let modelTickets = buildPortfolio(id, budgetHkd, mainFrequencies([]));

    for (const { draw, index } of indices) {
      const history = ordered.slice(Math.max(0, index - window), index);
      const crowd = id === "jackpot"
        ? fitCrowdModelFromRows(crowdRows.filter((row) => row.drawDate < draw.drawDate))
        : undefined;
      const seed = id === "jackpot" ? hashSeed(draw.drawDate) : undefined;
      const tickets = buildPortfolio(id, budgetHkd, mainFrequencies(history), crowd, seed);
      modelTickets = tickets;
      const prizes = drawPrizeTable(draw);
      const main = new Set(draw.numbers);
      const drawTiers = emptyTierCounts();
      let stake = 0;
      let payout = 0;
      let unpriced = false;
      for (const ticket of tickets) {
        stake += ticketCost(ticket);
        const counts = scoreTicket(ticket, main, draw.specialNumber);
        for (let tier = 1; tier <= 7; tier++) {
          if (!counts[tier]) continue;
          drawTiers[tier] += counts[tier];
          const prize = prizes[tier];
          if (prize === null) unpriced = true;
          else payout += (counts[tier] * prize * ticket.lineStakeHkd) / 10;
        }
      }
      payout = round2(payout);
      const pnl = round2(payout - stake);
      equity = round2(equity + pnl);
      peak = Math.max(peak, equity);
      maxDrawdown = Math.max(maxDrawdown, round2(peak - equity));
      totalStake += stake;
      totalPayout += payout;
      equityCurve.push({ drawId: draw.id, drawDate: draw.drawDate, stake, payout, pnl, equity });

      const won = drawTiers.some((count) => count > 0);
      if (won) {
        anyHits++;
        for (let tier = 1; tier <= 7; tier++) {
          tierCounts[tier] += drawTiers[tier];
          if (drawTiers[tier]) drawsWithTier[tier]++;
        }
        if (drawTiers[1]) jackpotHits++;
        if (unpriced) unpricedHits++;
        if (!bestDraw || payout > bestDraw.payout) bestDraw = { drawId: draw.id, payout };
        winWaysTimeline.push({
          drawId: draw.id,
          drawDate: draw.drawDate,
          numbers: draw.numbers,
          specialNumber: draw.specialNumber,
          payout,
          tiers: tierRecord(drawTiers),
          unpriced,
        });
      }
      if (payout >= budgetHkd) breakevenHits++;
    }

    const model = strategyProbabilities(id, budgetHkd, modelTickets, modelPrizes);
    const count = indices.length;
    const summary: BacktestSummary = {
      draws: count,
      totalStake,
      totalPayout: round2(totalPayout),
      netPnl: round2(totalPayout - totalStake),
      roi: totalStake ? Math.round(((totalPayout - totalStake) / totalStake) * 10000) / 10000 : null,
      hitRateAny: count ? anyHits / count : 0,
      hitRateBreakeven: count ? breakevenHits / count : 0,
      jackpotHits,
      maxDrawdown,
      bestDraw,
      unpricedHits,
      winWays: { tierCounts: tierRecord(tierCounts), drawsWithTier: tierRecord(drawsWithTier) },
      expected: {
        hitRateAny: model.anyPrize,
        hitRateBreakeven: model.breakeven,
        payoutPerDraw: round2(expectedPayout(modelTickets, modelPrizes)),
        method: model.method,
      },
    };
    const alwaysPlay = gateSummary(equityCurve);
    const gateFiltered = gateFilteredPath(equityCurve, decisions);
    return {
      id,
      label: STRATEGIES[id].label,
      structure: STRATEGIES[id].structure,
      budgetHkd,
      summary,
      equityCurve,
      winWaysTimeline,
      gateFiltered,
    } satisfies StrategyBacktest;
  });

  return {
    budgetHkd,
    window,
    from,
    to,
    drawCount: indices.length,
    assumptions: [
      "One portfolio per strategy per draw, each staking the same budget. Equity is cumulative P&L from zero.",
      `Any-prize and breakeven balls are spread using main-number frequencies of up to ${window} preceding draws (walk-forward, no look-ahead).`,
      "Jackpot lines use the crowd model refitted before each draw on all earlier draws' dividends only (walk-forward). It changes who would share a win, not the odds.",
      "Tiers 4–7 pay the standard HK$9,600 / 640 / 320 / 40 per full unit. Tiers 1–3 pay the draw's published dividend. Partial-unit lines win half.",
      "A tier 1–3 win in a draw with no published winners has no usable dividend. It counts as a win with payout 0 and is flagged `unpriced`.",
      "Our stakes are assumed not to change dividends (no extra sharing).",
      "hitRateBreakeven counts draws with payout ≥ budget, matching the breakeven objective.",
    ],
    strategies: results,
    drawGate: {
      assumptions: [
        "The gate uses the draw's announced Snowball status and learns rollover depth, comparable funds, sales and dividends exclusively from earlier settled draws.",
        "Historical pre-draw announcements of the fund and jackpot are unavailable. The gate uses a fund proxy from earlier results.",
        "The gate-filtered path uses the same tickets and stake as always-play on small and play draws. Skipped draws have zero stake and payout; equity is rebuilt only on played draws.",
        "Returns use the strategy backtest's historical dividends, including zero recorded payout for unpriced wins.",
      ],
      decisions,
      strategies: results.map(({ id, equityCurve, gateFiltered }) => ({
        id,
        alwaysPlay: gateSummary(equityCurve),
        gateFiltered,
      })),
    },
  };
}
