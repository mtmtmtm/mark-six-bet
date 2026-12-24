import type { PrizeTier } from "../rules";
import type { Draw } from "../types";
import { chronological } from "../analysis/frequency";
import { DrawGateModel, type DrawGate } from "../draw-gate/model";
import { crowdObservations, fitCrowdModelFromRows, type CrowdModel } from "../portfolios/crowd";
import { DEFAULT_PRIZE_TABLE, estimatePrizeTable, expectedPayout } from "../portfolios/probability";
import { hashSeed } from "../portfolios/numbers";
import { STRATEGIES, STRATEGY_IDS, buildPortfolio, strategyProbabilities } from "../portfolios/strategies";
import { emptyTierCounts, fixedPrize, scoreTicket, ticketCost, tierRecord } from "../portfolios/tickets";
import type { PortfolioProbabilities, PrizeTable, StrategyId, Ticket, TierRecord } from "../portfolios/types";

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
  /**
   * Model expectations per draw, for comparison with the realized rates.
   * `payoutPerDraw` averages each draw's estimate, priced only from earlier draws.
   */
  expected: { hitRateAny: number; hitRateBreakeven: number; payoutPerDraw: number; method: PortfolioProbabilities["method"] };
}

/**
 * What the model expected before the draws, unlike the realized totals, which
 * are mostly luck. Sums stake × the draw gate's `expectedReturnRatio` over the
 * played draws, each ratio using earlier draws only. The ratio prices an
 * average line, so low-demand tickets should do slightly better.
 */
export interface ExpectedReturnSummary {
  payoutHkd: number | null;
  /** Expected HK$ back per HK$100 staked. */
  centsBack: number | null;
  /** (stake − expected payout) ÷ years in the window, skipped draws included. Needs at least two draws. */
  lossPerYearHkd: number | null;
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
  expected: ExpectedReturnSummary;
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
  /** Echoed in the result. Recent frequencies no longer choose balls. */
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
    decisions: (Pick<EquityPoint, "drawId" | "drawDate"> & Pick<DrawGate, "action" | "score" | "expectedReturnRatio">)[];
    strategies: { id: StrategyId; alwaysPlay: GateBacktestSummary; gateFiltered: GateBacktestSummary }[];
  };
}

const round2 = (value: number) => Math.round(value * 100) / 100;

const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365.25;

/** Years covered by the draws, counting one average gap per draw. Null below two draw dates. */
function yearsCovered(points: readonly EquityPoint[]): number | null {
  if (points.length < 2) return null;
  const days = (Date.parse(points.at(-1)!.drawDate) - Date.parse(points[0].drawDate)) / DAY_MS;
  return days > 0 ? (days * points.length) / (points.length - 1) / DAYS_PER_YEAR : null;
}

/** Rebuild equity on played draws; the others keep stake/payout 0 and flat equity. */
function pathSummary(
  equityCurve: readonly EquityPoint[],
  decisions: BacktestResult["drawGate"]["decisions"],
  plays: (index: number) => boolean,
): GateBacktestSummary {
  let equity = 0;
  let totalStake = 0;
  let totalPayout = 0;
  let expectedPayoutHkd = 0;
  let drawsPlayed = 0;
  let skippedDraws = 0;
  const points = equityCurve.map((point, index): EquityPoint => {
    if (!plays(index)) {
      skippedDraws++;
      return { ...point, stake: 0, payout: 0, pnl: 0, equity };
    }
    totalStake += point.stake;
    totalPayout += point.payout;
    expectedPayoutHkd += point.stake * decisions[index].expectedReturnRatio;
    drawsPlayed++;
    equity = round2(equity + point.pnl);
    return { ...point, equity };
  });
  const netPnl = round2(totalPayout - totalStake);
  const years = yearsCovered(equityCurve);
  return {
    totalStake,
    totalPayout: round2(totalPayout),
    netPnl,
    roi: totalStake ? round2((100 * netPnl) / totalStake) / 100 : null,
    drawsPlayed,
    centsBack: totalStake ? round2((100 * totalPayout) / totalStake) : null,
    skippedDraws,
    equityCurve: points,
    expected: {
      payoutHkd: equityCurve.length ? round2(expectedPayoutHkd) : null,
      centsBack: totalStake ? round2((100 * expectedPayoutHkd) / totalStake) : null,
      lossPerYearHkd: years ? round2((totalStake - expectedPayoutHkd) / years) : null,
    },
  };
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
 * tickets with a crowd model fitted on earlier draws only (no look-ahead),
 * stakes the same budget, and is scored against the actual main and extra
 * numbers. Our own bets are assumed not to change dividends.
 */
export function runBacktest(draws: readonly Draw[], options: BacktestOptions): BacktestResult {
  const ordered = chronological(draws);
  const { budgetHkd, window } = options;
  const from = options.from ?? null;
  const to = options.to ?? null;
  const ids = options.strategies ?? STRATEGY_IDS;
  const crowdRows = crowdObservations(ordered);
  /** Each draw in the window with everything known before it. */
  const steps: { draw: Draw; crowd: CrowdModel; seed: number; prizes: PrizeTable }[] = [];
  const decisions: BacktestResult["drawGate"]["decisions"] = [];
  const gate = new DrawGateModel();
  for (const [index, draw] of ordered.entries()) {
    if (to && draw.drawDate > to) break;
    if (!from || draw.drawDate >= from) {
      const { action, score, expectedReturnRatio } = gate.evaluate({
        isSnowball: draw.isSnowball,
        estimatedFirstPrizeHkd: draw.preDrawEstimate?.estimatedFirstPrizeHkd ?? null,
        jackpotHkd: draw.preDrawEstimate?.jackpotHkd ?? null,
      });
      decisions.push({ drawId: draw.id, drawDate: draw.drawDate, action, score, expectedReturnRatio });
      steps.push({
        draw,
        crowd: fitCrowdModelFromRows(crowdRows.filter((row) => row.drawDate < draw.drawDate)),
        seed: hashSeed(draw.drawDate),
        prizes: estimatePrizeTable(ordered.slice(0, index)),
      });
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
    let modelTickets: Ticket[] | null = null;
    let modelPayout = 0;

    for (const { draw, crowd, seed, prizes: priorPrizes } of steps) {
      const tickets = buildPortfolio(id, budgetHkd, crowd, seed);
      modelTickets = tickets;
      modelPayout += expectedPayout(tickets, priorPrizes);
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

    // Every tier 1–3 win clears any allowed budget, so the rule-based minimum prizes give the same rates.
    const model = strategyProbabilities(id, budgetHkd, modelTickets ?? buildPortfolio(id, budgetHkd), DEFAULT_PRIZE_TABLE);
    const count = steps.length;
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
        payoutPerDraw: count ? round2(modelPayout / count) : 0,
        method: model.method,
      },
    };
    const gateFiltered = pathSummary(equityCurve, decisions, (index) => decisions[index].action !== "skip");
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
    drawCount: steps.length,
    assumptions: [
      "One portfolio per strategy per draw, each staking the same budget. Equity is cumulative P&L from zero.",
      "Every strategy picks balls with a crowd model refitted before each draw on earlier draws' winner counts only (walk-forward). It changes how many people would share a win, not the odds.",
      "Hot and cold frequencies do not choose balls, so `window` has no effect on this simulation.",
      "Tiers 4–7 pay the standard HK$9,600 / 640 / 320 / 40 per full unit. Tiers 1–3 pay the draw's published dividend. Partial-unit lines win half.",
      "A tier 1–3 win in a draw with no published winners has no usable dividend. It counts as a win with payout 0 and is flagged `unpriced`.",
      "Our stakes are assumed not to change dividends (no extra sharing).",
      "hitRateBreakeven counts draws with payout ≥ budget, matching the breakeven objective.",
      "summary.expected.payoutPerDraw prices each draw from earlier draws' dividends only.",
      "Realized returns are mostly luck, because one large win or its absence decides them. The `expected` figures are the better guide to cost.",
    ],
    strategies: results,
    drawGate: {
      assumptions: [
        "The gate uses the draw's announced Snowball status and learns rollover depth, comparable funds, sales and dividends exclusively from earlier settled draws.",
        "The gate uses the fund and jackpot HKJC advertised before the draw where they were archived. Most past draws have no archive, so it estimates the fund from earlier results.",
        "The gate-filtered path uses the same tickets and stake as always-play on draws the gate plays. Skipped draws have zero stake and payout; equity is rebuilt only on played draws.",
        "Returns use the strategy backtest's historical dividends, including zero recorded payout for unpriced wins.",
        "`expected` is stake × the gate's expectedReturnRatio before each played draw. It prices an average line, so low-demand tickets should do slightly better. Loss per year spreads the total over the whole window, skipped draws included.",
      ],
      decisions,
      strategies: results.map(({ id, equityCurve, gateFiltered }) => ({
        id,
        alwaysPlay: pathSummary(equityCurve, decisions, (index) => equityCurve[index].stake > 0),
        gateFiltered,
      })),
    },
  };
}
