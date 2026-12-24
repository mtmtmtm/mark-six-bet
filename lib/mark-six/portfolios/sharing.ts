import { DrawForecast, priorDraws, type FundBasis } from "../draw-gate/forecast";
import { FULL_UNIT_HKD } from "../rules";
import type { Draw } from "../types";
import { TOTAL_LINES } from "./combinatorics";
import {
  CROWD_FEATURES,
  crowdFeatures,
  expectedFundShare,
  expectedOtherUnits,
  relativeDemand,
  sharingDiscountNote,
  type CrowdFeatures,
  type CrowdModel,
} from "./crowd";
import { expectedPayout, lineTierProbabilities } from "./probability";
import { ticketLines } from "./tickets";
import type { PrizeTable, Ticket } from "./types";

/** Draw-level inputs for 1st-prize sharing, shared by every strategy. */
export interface FirstPrizeSharingAssumptions {
  /** 1st-division fund to be split among winning units (HKD). */
  fundHkd: number;
  fundSource: FundBasis | "historical-median";
  /** Expected turnover for the upcoming draw (HKD). */
  expectedTurnoverHkd: number;
  turnoverBasis: string;
  /** λ for an average line: expected other winning units = turnover ÷ HK$10 ÷ C(49,6). */
  averageLineOtherUnits: number;
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** Same pre-draw fund and sales inputs as the gate, even with an unsorted snapshot. */
export function firstPrizeSharingAssumptions(
  draws: readonly Draw[],
  upcoming: { estimatedFirstPrizeHkd: number | null; isSnowball: boolean; jackpotHkd?: number | null; drawDate?: string; id?: string } | null,
  fallbackFundHkd: number,
): FirstPrizeSharingAssumptions {
  const model = new DrawForecast();
  for (const past of priorDraws(draws, upcoming)) model.record(past);
  const { firstPrizeFundHkd, fundBasis, turnover } = model.evaluate({
    isSnowball: upcoming?.isSnowball ?? false,
    estimatedFirstPrizeHkd: upcoming?.estimatedFirstPrizeHkd ?? null,
    jackpotHkd: upcoming?.jackpotHkd ?? null,
  });
  const expectedTurnoverHkd = turnover.amount ?? 0;
  return {
    fundHkd: firstPrizeFundHkd || fallbackFundHkd,
    fundSource: fundBasis,
    expectedTurnoverHkd,
    turnoverBasis: turnover.basis === "unavailable" ? "No past sales available"
      : `${turnover.basis === "fund-regression" ? "Sales by fund size" : "Median sales"} from ${turnover.samples} past draws`,
    averageLineOtherUnits: round(expectedOtherUnits(expectedTurnoverHkd / FULL_UNIT_HKD, 1), 4),
  };
}

export interface TicketCrowd {
  crowdScore: number;
  relativeDemand: number;
}

export interface PortfolioCrowd {
  /** log2 of the mean relative demand across the portfolio's lines (0 = average line). */
  crowdScore: number;
  /** Mean relative demand across lines (1 = an average line). */
  relativeDemand: number;
  minRelativeDemand: number;
  maxRelativeDemand: number;
  lines: number;
  sharingDiscountNote: string;
  /** Mean feature counts per line. */
  features: CrowdFeatures;
}

export interface PortfolioSharing {
  /** Mean over lines of the expected other winning units if that line hits the 1st prize. */
  expectedOtherWinningUnits: number;
  /** Mean over lines of the expected fraction of the 1st-division fund the line's stake would take (at most 0.5 for HK$5 lines). */
  expectedFundShare: number;
}

export interface PortfolioCrowdResult {
  crowd: PortfolioCrowd;
  perTicket: TicketCrowd[];
  sharing: PortfolioSharing;
  /** Expected payout with line-specific sharing in divisions 1–3. */
  expectedPayoutHkd: number;
  /** Expected payout if each full unit took the whole 1st-division fund (the naive assumption). */
  expectedPayoutNoSharingHkd: number;
}

// In a walk-forward check after 100 training draws, lines below 0.75
// averaged 0.65 predicted demand vs 0.76 observed tier-3 units relative
// to uniform. Shrink negative log demand towards zero for pricing only.
export const pricingDemand = (raw: number) => raw < 1 ? raw ** 0.65 : raw;

function poolShare(units: number, lambda: number) {
  // For large winner counts (especially tier 3), the first-order Poisson
  // expansion avoids summing a long tail or underflowing exp(-lambda).
  return lambda > 50 ? units / (lambda + units - 1) : expectedFundShare(units, lambda);
}

/** Only the split changes with line demand. All lines keep the same odds. */
export function portfolioCrowd(
  tickets: readonly Ticket[],
  model: CrowdModel,
  prizes: PrizeTable,
  assumptions: FirstPrizeSharingAssumptions,
): PortfolioCrowdResult {
  const unitsSold = assumptions.expectedTurnoverHkd / FULL_UNIT_HKD;
  const probabilities = lineTierProbabilities();
  const featureTotals = Object.fromEntries(CROWD_FEATURES.map((name) => [name, 0])) as CrowdFeatures;
  const demands: number[] = [];
  let lambdaTotal = 0;
  let shareTotal = 0;
  let firstPrizeExpected = 0;
  let otherVariableExpected = 0;
  let naiveFirstPrize = 0;
  const perTicket = tickets.map((ticket) => {
    const ownUnits = ticket.lineStakeHkd / FULL_UNIT_HKD;
    // The table already includes average sharing. Adjust by the ratio of
    // shares to preserve its payout per dollar at demand 1 for either stake.
    const pools = [2, 3].map((tier) => {
      const lambda = unitsSold * probabilities[tier];
      const uniform = poolShare(ownUnits, lambda);
      return { lambda, payout: ownUnits * probabilities[tier] * prizes[tier] / uniform };
    });
    const ticketDemands = ticketLines(ticket).map((line) => {
      const demand = pricingDemand(relativeDemand(model, line));
      const lambda = expectedOtherUnits(unitsSold, demand);
      // With no sales history, omit first prize just as the gate does.
      const share = unitsSold > 0 ? expectedFundShare(ownUnits, lambda) : 0;
      const features = crowdFeatures(line);
      for (const name of CROWD_FEATURES) featureTotals[name] += features[name];
      lambdaTotal += lambda;
      shareTotal += share;
      firstPrizeExpected += (assumptions.fundHkd * share) / TOTAL_LINES;
      naiveFirstPrize += assumptions.fundHkd * ownUnits / TOTAL_LINES;
      for (const pool of pools) otherVariableExpected += pool.payout * poolShare(ownUnits, pool.lambda * demand);
      demands.push(demand);
      return demand;
    });
    const mean = ticketDemands.reduce((sum, value) => sum + value, 0) / (ticketDemands.length || 1);
    return { crowdScore: round(Math.log2(mean || 1), 3), relativeDemand: round(mean, 3) };
  });

  const lines = demands.length;
  const meanDemand = lines ? demands.reduce((sum, value) => sum + value, 0) / lines : 1;
  const otherTiers = otherVariableExpected + expectedPayout(tickets, [0, 0, 0, 0, ...prizes.slice(4)]);
  return {
    crowd: {
      crowdScore: round(Math.log2(meanDemand), 3),
      relativeDemand: round(meanDemand, 3),
      minRelativeDemand: round(lines ? Math.min(...demands) : 1, 3),
      maxRelativeDemand: round(lines ? Math.max(...demands) : 1, 3),
      lines,
      sharingDiscountNote: sharingDiscountNote(meanDemand),
      features: Object.fromEntries(CROWD_FEATURES.map((name) => [name, round(lines ? featureTotals[name] / lines : 0, 2)])) as CrowdFeatures,
    },
    perTicket,
    sharing: {
      expectedOtherWinningUnits: round(lines ? lambdaTotal / lines : 0, 4),
      expectedFundShare: round(lines ? shareTotal / lines : 0, 4),
    },
    expectedPayoutHkd: otherTiers + firstPrizeExpected,
    expectedPayoutNoSharingHkd: otherTiers + naiveFirstPrize,
  };
}
