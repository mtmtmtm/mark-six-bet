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
import { expectedPayout } from "./probability";
import { ticketLines } from "./tickets";
import type { PrizeTable, Ticket } from "./types";

/** Draw-level inputs for 1st-prize sharing, shared by every strategy. */
export interface FirstPrizeSharingAssumptions {
  /** 1st-division fund to be split among winning units (HKD). */
  fundHkd: number;
  fundSource: "published-estimate" | "historical-median";
  /** Expected turnover for the upcoming draw (HKD). */
  expectedTurnoverHkd: number;
  turnoverBasis: string;
  /** λ for an average line: expected other winning units = turnover ÷ HK$10 ÷ C(49,6). */
  averageLineOtherUnits: number;
}

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * Fund: the published estimate when present, else the median 1st-division
 * fund paid in past draws with winners (dividend × units, floored at one unit).
 * Turnover: median of the latest 10 draws of the same kind (Snowball or not),
 * falling back to the latest 10 draws. Uses only past draws.
 */
export function firstPrizeSharingAssumptions(
  draws: readonly Draw[],
  upcoming: { estimatedFirstPrizeHkd: number | null; isSnowball: boolean } | null,
  fallbackFundHkd: number,
): FirstPrizeSharingAssumptions {
  const newestFirst = [...draws].sort((left, right) => right.drawDate.localeCompare(left.drawDate));
  const withTurnover = newestFirst.filter((draw) => draw.turnoverHkd && draw.turnoverHkd > 0);
  const sameKind = upcoming ? withTurnover.filter((draw) => draw.isSnowball === upcoming.isSnowball).slice(0, 10) : [];
  const basisDraws = sameKind.length >= 3 ? sameKind : withTurnover.slice(0, 10);
  const expectedTurnoverHkd = median(basisDraws.map((draw) => draw.turnoverHkd!));
  const turnoverBasis = sameKind.length >= 3
    ? `median of the latest ${basisDraws.length} ${upcoming!.isSnowball ? "Snowball" : "regular"} draws`
    : `median of the latest ${basisDraws.length} draws`;

  let fundHkd = upcoming?.estimatedFirstPrizeHkd ?? 0;
  let fundSource: FirstPrizeSharingAssumptions["fundSource"] = "published-estimate";
  if (!fundHkd) {
    const paid = draws
      .map((draw) => draw.prizes.find((prize) => prize.tier === 1))
      .filter((prize) => prize && prize.unitPrizeHkd && (prize.winningUnits ?? 0) > 0)
      .map((prize) => prize!.unitPrizeHkd! * Math.max(1, prize!.winningUnits!));
    fundHkd = paid.length ? median(paid) : fallbackFundHkd;
    fundSource = "historical-median";
  }
  return {
    fundHkd,
    fundSource,
    expectedTurnoverHkd,
    turnoverBasis,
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
  /** Expected payout with 1st-prize sharing (tiers 2–7 as in `prizes`). */
  expectedPayoutHkd: number;
  /** Expected payout if each full unit took the whole 1st-division fund (the naive assumption). */
  expectedPayoutNoSharingHkd: number;
}

/**
 * Scores every line of a portfolio and prices the 1st prize with expected
 * sharing. Win probabilities are not touched: each line still wins the 1st
 * prize with probability 1 / C(49,6). Tiers 2–3 keep their historical-median
 * dividends, which already include average sharing.
 */
export function portfolioCrowd(
  tickets: readonly Ticket[],
  model: CrowdModel,
  prizes: PrizeTable,
  assumptions: FirstPrizeSharingAssumptions,
): PortfolioCrowdResult {
  const unitsSold = assumptions.expectedTurnoverHkd / FULL_UNIT_HKD;
  const featureTotals = Object.fromEntries(CROWD_FEATURES.map((name) => [name, 0])) as CrowdFeatures;
  const demands: number[] = [];
  let lambdaTotal = 0;
  let shareTotal = 0;
  let firstPrizeExpected = 0;
  const perTicket = tickets.map((ticket) => {
    const ownUnits = ticket.lineStakeHkd / FULL_UNIT_HKD;
    const ticketDemands = ticketLines(ticket).map((line) => {
      const demand = relativeDemand(model, line);
      const lambda = expectedOtherUnits(unitsSold, demand);
      const share = expectedFundShare(ownUnits, lambda);
      const features = crowdFeatures(line);
      for (const name of CROWD_FEATURES) featureTotals[name] += features[name];
      lambdaTotal += lambda;
      shareTotal += share;
      firstPrizeExpected += (assumptions.fundHkd * share) / TOTAL_LINES;
      demands.push(demand);
      return demand;
    });
    const mean = ticketDemands.reduce((sum, value) => sum + value, 0) / (ticketDemands.length || 1);
    return { crowdScore: round(Math.log2(mean || 1), 3), relativeDemand: round(mean, 3) };
  });

  const lines = demands.length;
  const meanDemand = lines ? demands.reduce((sum, value) => sum + value, 0) / lines : 1;
  const otherTiers = expectedPayout(tickets, [0, 0, ...prizes.slice(2)]);
  const naive = expectedPayout(tickets, [0, assumptions.fundHkd, ...prizes.slice(2)]);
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
    expectedPayoutNoSharingHkd: naive,
  };
}
