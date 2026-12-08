import { PARTIAL_UNIT_HKD } from "../rules";
import type { Draw, MarkSixSnapshot } from "../types";
import { getUpcomingDraws } from "../store";
import { hotToCold, mainFrequencies } from "../analysis/frequency";
import { TOTAL_LINES } from "./combinatorics";
import { estimatePrizeTable, expectedPayout } from "./probability";
import { STRATEGIES, STRATEGY_IDS, buildPortfolio, optimalBreakevenShape, strategyProbabilities } from "./strategies";
import { payoutFor, ticketCost, ticketLabel, ticketLineCount, ticketTierCounts, tierRecord } from "./tickets";
import type { PortfolioProbabilities, PrizeTable, StrategyId, Ticket, TierRecord } from "./types";

export interface TicketPlanItem {
  kind: Ticket["kind"];
  label: string;
  bankers: number[];
  legs: number[];
  lineStakeHkd: number;
  partialUnit: boolean;
  lines: number;
  costHkd: number;
}

export interface EstimatedProbabilities extends PortfolioProbabilities {
  firstPrizeOneIn: number | null;
  anyPrizeOneIn: number | null;
  breakevenOneIn: number | null;
}

export interface StrategyRecommendation {
  id: StrategyId;
  label: string;
  objective: string;
  structure: string;
  budgetHkd: number;
  stakeHkd: number;
  unspentHkd: number;
  ticketPlan: TicketPlanItem[];
  combinations: number;
  numbers: number[];
  estimatedProbabilities: EstimatedProbabilities;
  expectedPayoutHkd: number;
  expectedReturnRatio: number;
  rationale: string[];
}

const oneIn = (probability: number) => (probability > 0 ? Math.round((1 / probability) * 10) / 10 : null);
const hkd = (amount: number) => `HK$${Math.round(amount).toLocaleString("en-US")}`;
const pct = (probability: number) => `${(probability * 100).toFixed(2)}%`;

export function ticketPlan(tickets: readonly Ticket[]): TicketPlanItem[] {
  return tickets.map((ticket) => ({
    kind: ticket.kind,
    label: ticketLabel(ticket),
    bankers: ticket.bankers,
    legs: ticket.legs,
    lineStakeHkd: ticket.lineStakeHkd,
    partialUnit: ticket.lineStakeHkd === PARTIAL_UNIT_HKD,
    lines: ticketLineCount(ticket),
    costHkd: ticketCost(ticket),
  }));
}

/** Smallest positive payout from exactly three main hits on one ticket. */
function smallestThreeHitPayout(ticket: Ticket, prizes: PrizeTable): number {
  let smallest = Infinity;
  for (let hitBankers = 0; hitBankers <= Math.min(3, ticket.bankers.length); hitBankers++) {
    const hitLegs = 3 - hitBankers;
    if (hitLegs > ticket.legs.length) continue;
    const counts = ticketTierCounts(ticket.bankers.length, ticket.legs.length, hitBankers, hitLegs, "none");
    const payout = payoutFor(counts, ticket.lineStakeHkd, prizes);
    if (payout > 0) smallest = Math.min(smallest, payout);
  }
  return smallest;
}

export interface RecommendationContext {
  windowDraws: number;
  hot: number[];
  cold: number[];
  isSnowball: boolean | null;
  estimatedFirstPrizeHkd: number | null;
}

function rationale(
  id: StrategyId,
  budgetHkd: number,
  tickets: readonly Ticket[],
  probabilities: PortfolioProbabilities,
  prizes: PrizeTable,
  context: RecommendationContext,
): string[] {
  const lines = tickets.reduce((sum, ticket) => sum + ticketLineCount(ticket), 0);
  const stake = tickets.reduce((sum, ticket) => sum + ticketCost(ticket), 0);
  const covered = new Set(tickets.flatMap((ticket) => [...ticket.bankers, ...ticket.legs])).size;
  const notes: string[] = [];
  const unspent = budgetHkd - stake;

  if (id === "jackpot") {
    notes.push(
      `${lines} distinct lines at HK$5 partial unit, the most lines ${hkd(budgetHkd)} can buy. P(1st prize) = ${lines} / ${TOTAL_LINES.toLocaleString("en-US")} (1 in ${oneIn(probabilities.firstPrize)?.toLocaleString("en-US")}). Any no-duplicate partial-unit structure gives the same odds; HK$10 singles would halve them.`,
      "Balls are ranked by a popularity heuristic (above 31 avoids birthday picks; lucky 8s and the hottest recent balls are avoided). This does not change the odds, but it lowers the chance of splitting a parimutuel 1st–3rd prize.",
      `Trade-off: every line shares the banker set, so wins cluster. P(any prize) is only ${pct(probabilities.anyPrize)}.`,
    );
    if (context.estimatedFirstPrizeHkd !== null) {
      notes.push(`Upcoming 1st-division estimate: ${hkd(context.estimatedFirstPrizeHkd)}${context.isSnowball ? " (Snowball draw)" : ""}. A partial-unit line wins half of a full-unit share.`);
    }
    if (context.isSnowball === false) notes.push("Odds are the same every draw, but expected value per dollar is better in Snowball or rollover draws.");
  } else if (id === "anyPrize") {
    const tickets7 = Math.min(tickets.length, 7);
    notes.push(
      `${tickets.length} × 5 Bankers + 2 Legs at HK$5 per line (HK$10 and 2 lines each), the smallest legal partial-unit entry, covering ${covered} of 49 balls.`,
      tickets7 === tickets.length
        ? "Tickets are disjoint and in one draw. When one ticket misses, the drawn balls must fall on the others, which raises P(any prize) compared with overlapping tickets or separate draws."
        : "The first 7 tickets partition 1–49. Extra tickets use the other parallel classes of the affine plane AG(2,7), so any two balls appear together on at most one ticket per cycle (an even pair spread).",
      `P(any prize) = ${pct(probabilities.anyPrize)} (1 in ${oneIn(probabilities.anyPrize)}), ${probabilities.method === "exact" ? "computed exactly" : `estimated from ${probabilities.samples?.toLocaleString("en-US")} simulated draws`}.`,
      `Each ticket mixes hot and cold balls from the last ${context.windowDraws} draws, with the hotter balls as bankers. Past frequencies do not predict draws; this only spreads the selection.`,
    );
  } else {
    const shape = optimalBreakevenShape(budgetHkd);
    const first = tickets[0];
    notes.push(
      `${shape.ticketCount} disjoint × ${ticketLabel(first)} at ${hkd(first.lineStakeHkd)} per line (${hkd(ticketCost(first))} each). This had the highest exact P(payout ≥ ${hkd(budgetHkd)}) among singles, 7-selection banker or multiple entries, and 8-number multiples.`,
      `A three-number match on one ticket returns at least ${hkd(smallestThreeHitPayout(first, prizes))}, so any 7th-prize hit already reaches the target.`,
      `P(breakeven) = ${pct(probabilities.breakeven)} (1 in ${oneIn(probabilities.breakeven)}).${budgetHkd % 40 === 0 ? " Four disjoint singles at budget ÷ 4 reach the 7.44% ceiling for budgets that are multiples of HK$40." : " Budgets that are multiples of HK$40 reach the 7.44% ceiling with four disjoint singles at budget ÷ 4."}`,
      "Balls alternate hot and cold across tickets. This spreads the selection but does not change the odds.",
    );
  }
  if (unspent > 0) notes.push(`${hkd(unspent)} stays unspent because no legal entry fits it under this strategy.`);
  return notes;
}

export function recommendStrategy(
  id: StrategyId,
  budgetHkd: number,
  counts: readonly number[],
  prizes: PrizeTable,
  context: RecommendationContext,
): StrategyRecommendation {
  const tickets = buildPortfolio(id, budgetHkd, counts);
  const probabilities = strategyProbabilities(id, budgetHkd, tickets, prizes);
  const stakeHkd = tickets.reduce((sum, ticket) => sum + ticketCost(ticket), 0);
  const expected = expectedPayout(tickets, prizes);
  return {
    id,
    ...STRATEGIES[id],
    budgetHkd,
    stakeHkd,
    unspentHkd: budgetHkd - stakeHkd,
    ticketPlan: ticketPlan(tickets),
    combinations: tickets.reduce((sum, ticket) => sum + ticketLineCount(ticket), 0),
    numbers: [...new Set(tickets.flatMap((ticket) => [...ticket.bankers, ...ticket.legs]))].sort((left, right) => left - right),
    estimatedProbabilities: {
      ...probabilities,
      firstPrizeOneIn: oneIn(probabilities.firstPrize),
      anyPrizeOneIn: oneIn(probabilities.anyPrize),
      breakevenOneIn: oneIn(probabilities.breakeven),
    },
    expectedPayoutHkd: Math.round(expected * 100) / 100,
    expectedReturnRatio: stakeHkd ? Math.round((expected / stakeHkd) * 10000) / 10000 : 0,
    rationale: rationale(id, budgetHkd, tickets, probabilities, prizes, context),
  };
}

export interface RecommendationResponse {
  budgetHkd: number;
  window: number;
  upcomingDraw: {
    id: string;
    drawNo: string;
    drawAt: string;
    salesCloseAt: string | null;
    isSnowball: boolean;
    snowballName: string | null;
    estimatedFirstPrizeHkd: number | null;
    jackpotHkd: number | null;
  } | null;
  prizeAssumptions: { unitPrizeHkd: TierRecord; basis: string };
  frequencies: { basedOnDraws: number; latestDrawId: string | null; hot: number[]; cold: number[] };
  strategies: StrategyRecommendation[];
  notes: string[];
}

export function recommend(snapshot: MarkSixSnapshot, budgetHkd: number, window: number, now = Date.now()): RecommendationResponse {
  const recent: Draw[] = snapshot.draws.slice(0, window); // snapshot draws are newest first
  const counts = mainFrequencies(recent);
  const ranking = hotToCold(counts);
  const next = getUpcomingDraws(snapshot, now)[0] ?? null;
  const prizes = estimatePrizeTable(snapshot.draws, next?.estimatedFirstPrizeHkd);
  const context: RecommendationContext = {
    windowDraws: recent.length,
    hot: ranking.slice(0, 5),
    cold: ranking.slice(-5).reverse(),
    isSnowball: next?.isSnowball ?? null,
    estimatedFirstPrizeHkd: next?.estimatedFirstPrizeHkd ?? null,
  };
  const strategies = STRATEGY_IDS.map((id) => recommendStrategy(id, budgetHkd, counts, prizes, context));
  return {
    budgetHkd,
    window,
    upcomingDraw: next && {
      id: next.id,
      drawNo: next.drawNo,
      drawAt: next.drawAt,
      salesCloseAt: next.salesCloseAt,
      isSnowball: next.isSnowball,
      snowballName: next.snowballName,
      estimatedFirstPrizeHkd: next.estimatedFirstPrizeHkd,
      jackpotHkd: next.jackpotHkd,
    },
    prizeAssumptions: {
      unitPrizeHkd: tierRecord(prizes),
      basis: `Full-unit dividends. Tiers 4–7 use the standard prizes. Tiers 2–3 use the median historical dividend in draws with winners. Tier 1 uses ${next?.estimatedFirstPrizeHkd ? "the published estimate for the upcoming draw" : "the median historical dividend"}, ignoring sharing. Partial-unit lines win half.`,
    },
    frequencies: { basedOnDraws: recent.length, latestDrawId: recent[0]?.id ?? null, hot: context.hot, cold: context.cold },
    strategies,
    notes: [
      "Every 6/49 combination is equally likely in every draw. Hot and cold frequencies are used to pick concrete balls, not to improve odds.",
      strategies.every((strategy) => strategy.expectedReturnRatio < 1)
        ? "Expected return is below the stake for every strategy. Use these plans to choose which kind of win to aim for, not as a way to profit."
        : "Expected return can exceed the stake only through an unusually large 1st-division fund, and only before jackpot sharing. Most draws still return less than the stake.",
    ],
  };
}
