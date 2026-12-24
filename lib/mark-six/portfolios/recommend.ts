import { PARTIAL_UNIT_HKD } from "../rules";
import type { Draw, MarkSixSnapshot } from "../types";
import { getUpcomingDraws } from "../store";
import { hotToCold, mainFrequencies } from "../analysis/frequency";
import { evaluateScheduledDrawGate, type DrawGate } from "../draw-gate/model";
import { TOTAL_LINES } from "./combinatorics";
import { fitCrowdModel, validateCrowdModel, type CrowdFeatures, type CrowdModel, type CrowdValidation } from "./crowd";
import { hashSeed } from "./numbers";
import { estimatePrizeTable } from "./probability";
import { firstPrizeSharingAssumptions, portfolioCrowd, type FirstPrizeSharingAssumptions, type PortfolioCrowd, type PortfolioSharing, type TicketCrowd } from "./sharing";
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
  /** Mean crowd demand of this ticket's lines (odds unchanged; affects 1st–3rd sharing only). */
  crowd?: TicketCrowd;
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
  /** Cost of `ticketPlan`, whether or not the draw is worth playing. */
  stakeHkd: number;
  /** What to stake on this draw: 0 when the draw gate says skip, otherwise `stakeHkd`. */
  recommendedStakeHkd: number;
  unspentHkd: number;
  ticketPlan: TicketPlanItem[];
  combinations: number;
  numbers: number[];
  estimatedProbabilities: EstimatedProbabilities;
  /** Expected payout per draw with expected 1st-prize sharing applied (see `firstPrizeSharing`). */
  expectedPayoutHkd: number;
  /** expectedPayoutHkd ÷ stake. */
  expectedReturnRatio: number;
  /** Naive expected payout: each full unit takes the whole 1st-division fund. */
  expectedPayoutNoSharingHkd: number;
  expectedReturnRatioNoSharing: number;
  /** Expected co-winners and fund share if one of these lines hits the 1st prize. */
  firstPrizeSharing: PortfolioSharing;
  /** Crowd demand of the portfolio's lines. Never changes win probability. */
  crowd: PortfolioCrowd;
  rationale: string[];
}

const oneIn = (probability: number) => (probability > 0 ? Math.round((1 / probability) * 10) / 10 : null);
const hkd = (amount: number) => `HK$${Math.round(amount).toLocaleString("en-US")}`;
const pct = (probability: number) => `${(probability * 100).toFixed(2)}%`;

export function ticketPlan(tickets: readonly Ticket[], crowd?: readonly TicketCrowd[]): TicketPlanItem[] {
  return tickets.map((ticket, index) => ({
    kind: ticket.kind,
    label: ticketLabel(ticket),
    bankers: ticket.bankers,
    legs: ticket.legs,
    lineStakeHkd: ticket.lineStakeHkd,
    partialUnit: ticket.lineStakeHkd === PARTIAL_UNIT_HKD,
    lines: ticketLineCount(ticket),
    costHkd: ticketCost(ticket),
    ...(crowd?.[index] ? { crowd: crowd[index] } : {}),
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
  drawDate?: string;
  drawNo?: string;
  gateAction: DrawGate["action"] | null;
  isSnowball: boolean | null;
  estimatedFirstPrizeHkd: number | null;
  crowdModel: CrowdModel;
  sharing: FirstPrizeSharingAssumptions;
}

function rationale(
  id: StrategyId,
  budgetHkd: number,
  tickets: readonly Ticket[],
  probabilities: PortfolioProbabilities,
  prizes: PrizeTable,
  context: RecommendationContext,
  crowd: PortfolioCrowd,
  sharing: PortfolioSharing,
): string[] {
  const lines = tickets.reduce((sum, ticket) => sum + ticketLineCount(ticket), 0);
  const stake = tickets.reduce((sum, ticket) => sum + ticketCost(ticket), 0);
  const covered = new Set(tickets.flatMap((ticket) => [...ticket.bankers, ...ticket.legs])).size;
  const notes: string[] = [];
  const unspent = budgetHkd - stake;

  if (context.gateAction === "skip") {
    notes.push(`The draw gate says skip, so the recommended stake is HK$0. The ${hkd(stake)} plan is shown for reference only.`);
  }
  if (id === "jackpot") {
    notes.push(
      `${lines} distinct lines at HK$5 partial unit, the most lines ${hkd(budgetHkd)} can buy. P(1st prize) = ${lines} / ${TOTAL_LINES.toLocaleString("en-US")} (1 in ${oneIn(probabilities.firstPrize)?.toLocaleString("en-US")}). Any no-duplicate partial-unit structure gives the same odds; HK$10 singles would halve them.`,
      `Lines are one sample from a low-demand band of near-tied unpopular lines, weighted toward lower crowd demand, with bankers spread across low/mid/high thirds of 1–49 so they are not one high-number block. Birthday and month numbers, runs, 8s and shared last digits stay soft features in a model fitted on past 5th/7th-prize winner counts; a higher sum pulls the other way. These lines average ${crowd.relativeDemand.toFixed(2)}× an average line's demand (crowd score ${crowd.crowdScore.toFixed(2)}). Odds are unchanged; if a line wins, the 1st–3rd prize is likely split among fewer winners.`,
      `If a line hits the 1st prize, about ${sharing.expectedOtherWinningUnits.toFixed(2)} other winning units are expected, so a HK$5 line would take about ${pct(sharing.expectedFundShare)} of the ${hkd(context.sharing.fundHkd)} fund on average (half the fund at most). Expected payout uses this share, not the whole fund.`,
      `Trade-off: every line shares the banker set, so wins cluster. P(any prize) is only ${pct(probabilities.anyPrize)}.`,
    );
    if (context.estimatedFirstPrizeHkd !== null) {
      notes.push(`The upcoming 1st-division fund is estimated at ${hkd(context.estimatedFirstPrizeHkd)}${context.isSnowball ? " for this Snowball draw" : ""}. A partial-unit line wins half of a full-unit share.`);
    }
  } else if (id === "anyPrize") {
    const tickets7 = Math.min(tickets.length, 7);
    notes.push(
      `${tickets.length} × 5 Bankers + 2 Legs at HK$5 per line (HK$10 and 2 lines each), the smallest legal partial-unit entry, covering ${covered} of 49 balls.`,
      tickets7 === tickets.length
        ? "Tickets are disjoint and in one draw. When one ticket misses, the drawn balls must fall on the others, which raises P(any prize) compared with overlapping tickets or separate draws."
        : "The first 7 tickets partition 1–49. Extra tickets use the other parallel classes of the affine plane AG(2,7), so any two balls appear together on at most one ticket per cycle (an even pair spread).",
      `P(any prize) = ${pct(probabilities.anyPrize)} (1 in ${oneIn(probabilities.anyPrize)}), ${probabilities.method === "exact" ? "computed exactly" : `estimated from ${probabilities.samples?.toLocaleString("en-US")} simulated draws`}.`,
    );
  } else {
    const shape = optimalBreakevenShape(budgetHkd);
    const first = tickets[0];
    notes.push(
      `${shape.ticketCount} disjoint × ${ticketLabel(first)} at ${hkd(first.lineStakeHkd)} per line (${hkd(ticketCost(first))} each). This had the highest exact P(payout ≥ ${hkd(budgetHkd)}) among singles, 7-selection banker or multiple entries, and 8-number multiples.`,
      `A three-number match on one ticket returns at least ${hkd(smallestThreeHitPayout(first, prizes))}, so any 7th-prize hit already reaches the target.`,
      `P(breakeven) = ${pct(probabilities.breakeven)} (1 in ${oneIn(probabilities.breakeven)}).${budgetHkd % 40 === 0 ? " Four disjoint singles at budget ÷ 4 reach the 7.44% ceiling for budgets that are multiples of HK$40." : " Budgets that are multiples of HK$40 reach the 7.44% ceiling with four disjoint singles at budget ÷ 4."}`,
    );
  }
  if (id !== "jackpot") {
    notes.push(
      `Balls are sampled so whole lines are ones fewer people are likely to pick. These lines average ${crowd.relativeDemand.toFixed(2)}× an average line's demand. Past hot or cold numbers are not used, and no number is ruled out.${covered >= 40 ? ` With ${covered} of 49 balls in play, popular numbers cannot be avoided, so the effect is smaller.` : ""}`,
      "This does not change the chance of winning. It can only mean fewer people to share a 1st–3rd prize with. The fixed 4th–7th prizes, which are nearly all wins, pay the same either way.",
    );
  }
  if (unspent > 0) notes.push(`${hkd(unspent)} stays unspent because no legal entry fits it under this strategy.`);
  return notes;
}

export function recommendStrategy(
  id: StrategyId,
  budgetHkd: number,
  prizes: PrizeTable,
  context: RecommendationContext,
): StrategyRecommendation {
  const seed = hashSeed(context.drawDate || context.drawNo || "default");
  const tickets = buildPortfolio(id, budgetHkd, context.crowdModel, seed);
  const probabilities = strategyProbabilities(id, budgetHkd, tickets, prizes);
  const stakeHkd = tickets.reduce((sum, ticket) => sum + ticketCost(ticket), 0);
  const scored = portfolioCrowd(tickets, context.crowdModel, prizes, context.sharing);
  const ratio = (payout: number) => (stakeHkd ? Math.round((payout / stakeHkd) * 10000) / 10000 : 0);
  return {
    id,
    ...STRATEGIES[id],
    budgetHkd,
    stakeHkd,
    recommendedStakeHkd: context.gateAction === "skip" ? 0 : stakeHkd,
    unspentHkd: budgetHkd - stakeHkd,
    ticketPlan: ticketPlan(tickets, scored.perTicket),
    combinations: tickets.reduce((sum, ticket) => sum + ticketLineCount(ticket), 0),
    numbers: [...new Set(tickets.flatMap((ticket) => [...ticket.bankers, ...ticket.legs]))].sort((left, right) => left - right),
    estimatedProbabilities: {
      ...probabilities,
      firstPrizeOneIn: oneIn(probabilities.firstPrize),
      anyPrizeOneIn: oneIn(probabilities.anyPrize),
      breakevenOneIn: oneIn(probabilities.breakeven),
    },
    expectedPayoutHkd: Math.round(scored.expectedPayoutHkd * 100) / 100,
    expectedReturnRatio: ratio(scored.expectedPayoutHkd),
    expectedPayoutNoSharingHkd: Math.round(scored.expectedPayoutNoSharingHkd * 100) / 100,
    expectedReturnRatioNoSharing: ratio(scored.expectedPayoutNoSharingHkd),
    firstPrizeSharing: scored.sharing,
    crowd: scored.crowd,
    rationale: rationale(id, budgetHkd, tickets, probabilities, prizes, context, scored.crowd, scored.sharing),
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
    gate?: DrawGate;
  } | null;
  prizeAssumptions: { unitPrizeHkd: TierRecord; basis: string; firstPrizeSharing: FirstPrizeSharingAssumptions };
  crowdModel: CrowdModelSummary;
  frequencies: { basedOnDraws: number; latestDrawId: string | null; hot: number[]; cold: number[] };
  strategies: StrategyRecommendation[];
  notes: string[];
}

export interface CrowdModelSummary {
  source: CrowdModel["source"];
  trainedDraws: number;
  trainedFrom: string | null;
  trainedThrough: string | null;
  target: string;
  /** Change in log demand per unit of each feature, before `lineScale`. */
  coefficients: CrowdFeatures;
  lineScale: number;
  validation: CrowdValidation;
  notes: string[];
}

const crowdCache = new WeakMap<readonly Draw[], Map<string, { model: CrowdModel; validation: CrowdValidation }>>();

/** Fits on draws before `beforeDate` and validates walk-forward; cached per snapshot. */
function crowdFor(draws: readonly Draw[], beforeDate: string | null) {
  let byDate = crowdCache.get(draws);
  if (!byDate) crowdCache.set(draws, (byDate = new Map()));
  const key = beforeDate ?? "";
  let entry = byDate.get(key);
  if (!entry) {
    const past = beforeDate ? draws.filter((draw) => draw.drawDate < beforeDate) : draws;
    entry = { model: fitCrowdModel(past), validation: validateCrowdModel(past) };
    byDate.set(key, entry);
  }
  return entry;
}

function crowdModelSummary(model: CrowdModel, validation: CrowdValidation): CrowdModelSummary {
  const round = (value: number) => Math.round(value * 1e5) / 1e5;
  return {
    source: model.source,
    trainedDraws: model.trainedDraws,
    trainedFrom: model.trainedFrom,
    trainedThrough: model.trainedThrough,
    target: "Mean log ratio of 5th- and 7th-prize winning units to turnover ÷ HK$10 × P(tier), i.e. how over-bought the winning numbers' 4- and 3-number sub-combinations were.",
    coefficients: Object.fromEntries(Object.entries(model.coefficients).map(([name, value]) => [name, round(value)])) as CrowdFeatures,
    lineScale: round(model.lineScale),
    validation,
    notes: [
      "crowdScore = log2(relativeDemand). 0 is an average line, −1 half as many co-holders, +1 twice as many.",
      "Crowd demand changes how a parimutuel 1st–3rd prize is shared, never the probability of winning it.",
      "Birthday numbers, months, runs, 8s and shared last digits are soft weights on estimated demand. Every strategy samples its lines from a low-demand band.",
      "Recent hot/cold frequency is not a crowd feature; it has not been shown to move dividends.",
      `Walk-forward check (${validation.draws} draws, each scored by a model fitted only on earlier draws): R² ${validation.r2Target} on the 5th/7th target, ${validation.r2Tier3} on 3rd-prize winner counts.`,
    ],
  };
}

export function recommend(snapshot: MarkSixSnapshot, budgetHkd: number, window: number, now = Date.now()): RecommendationResponse {
  const recent: Draw[] = snapshot.draws.slice(0, window); // snapshot draws are newest first
  const ranking = hotToCold(mainFrequencies(recent)); // for display only, never used to pick balls
  const next = getUpcomingDraws(snapshot, now)[0] ?? null;
  const gate = next ? evaluateScheduledDrawGate(next, snapshot.draws) : null;
  const prizes = estimatePrizeTable(snapshot.draws, next?.estimatedFirstPrizeHkd);
  const sharing = firstPrizeSharingAssumptions(snapshot.draws, next, prizes[1]);
  prizes[1] = sharing.fundHkd;
  const crowd = crowdFor(snapshot.draws, next?.drawDate ?? null);
  const context: RecommendationContext = {
    drawDate: next?.drawDate,
    drawNo: next?.drawNo,
    gateAction: gate?.action ?? null,
    isSnowball: next?.isSnowball ?? null,
    estimatedFirstPrizeHkd: next?.estimatedFirstPrizeHkd ?? null,
    crowdModel: crowd.model,
    sharing,
  };
  const strategies = STRATEGY_IDS.map((id) => recommendStrategy(id, budgetHkd, prizes, context));
  return {
    budgetHkd,
    window,
    upcomingDraw: next
      ? {
          id: next.id,
          drawNo: next.drawNo,
          drawAt: next.drawAt,
          salesCloseAt: next.salesCloseAt,
          isSnowball: next.isSnowball,
          snowballName: next.snowballName,
          estimatedFirstPrizeHkd: next.estimatedFirstPrizeHkd,
          jackpotHkd: next.jackpotHkd,
          ...(gate ? { gate } : {}),
        }
      : null,
    prizeAssumptions: {
      unitPrizeHkd: tierRecord(prizes),
      basis: `Full-unit dividends. Tiers 4–7 use the standard prizes. Tiers 2–3 are priced from draws under the current HKJC rules period (since 2024-05-21), with average sharing built in. Tier 1 is the 1st-division fund (${sharing.fundSource === "published-estimate" ? "published estimate for the upcoming draw" : "median fund paid in past draws with winners"}). expectedPayoutHkd splits it with Poisson-expected co-winners: λ = expected turnover ÷ HK$10 × line relative demand ÷ 13,983,816, and a line staking u units takes fund × u ÷ max(1, u + others). expectedPayoutNoSharingHkd gives each full unit the whole fund. Partial-unit lines win half a unit dividend.${gate ? ` The draw gate also reports a share-adjusted cents-back score (${gate.action}).` : ""}`,
      firstPrizeSharing: sharing,
    },
    crowdModel: crowdModelSummary(crowd.model, crowd.validation),
    frequencies: { basedOnDraws: recent.length, latestDrawId: recent[0]?.id ?? null, hot: ranking.slice(0, 5), cold: ranking.slice(-5).reverse() },
    strategies,
    notes: [
      ...(gate?.action === "skip" ? ["The draw gate says skip this draw, so every recommended stake is HK$0. The plans stay visible for reference."] : []),
      "Every 6/49 combination is equally likely in every draw. Hot and cold frequencies are shown for interest only and do not choose balls.",
      strategies.every((strategy) => strategy.expectedReturnRatio < 1)
        ? "Expected return is below the stake for every strategy. Use these plans to choose which kind of win to aim for, not as a way to profit."
        : "Expected return can exceed the stake only through an unusually large 1st-division fund, even after expected sharing. Most draws still return less than the stake.",
      "Crowd scores only estimate how many people would share a 1st–3rd prize. They never change the chance of winning, and quieter lines do not make the game profitable.",
    ],
  };
}
