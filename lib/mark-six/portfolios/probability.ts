import { BALL_COUNT, FULL_UNIT_HKD, LINE_SIZE } from "../rules";
import type { Draw } from "../types";
import { NON_MAIN_BALLS, TOTAL_LINES, choose } from "./combinatorics";
import { payoutFor, ticketLines, ticketTierCounts, type ExtraLocation } from "./tickets";
import type { PortfolioProbabilities, PrizeTable, Ticket } from "./types";

/**
 * Probability that one six-number line wins each tier (index 1–7).
 * P(k main matches) = C(6,k)·C(43,6−k)/C(49,6); given k matches, the extra
 * number is one of the line's 6−k unmatched numbers with probability (6−k)/43.
 */
export function lineTierProbabilities(): number[] {
  const mains = (k: number) => (choose(LINE_SIZE, k) * choose(NON_MAIN_BALLS, LINE_SIZE - k)) / TOTAL_LINES;
  const withExtra = (k: number) => (LINE_SIZE - k) / NON_MAIN_BALLS;
  return [
    0,
    mains(6),
    mains(5) * withExtra(5),
    mains(5) * (1 - withExtra(5)),
    mains(4) * withExtra(4),
    mains(4) * (1 - withExtra(4)),
    mains(3) * withExtra(3),
    mains(3) * (1 - withExtra(3)),
  ];
}

/** Expected payout in HKD. Linear in lines, so exact for any portfolio. */
export function expectedPayout(tickets: readonly Ticket[], prizes: PrizeTable): number {
  const perLine = lineTierProbabilities();
  const perFullUnitLine = perLine.reduce((sum, p, tier) => sum + (tier ? p * prizes[tier] : 0), 0);
  return tickets.reduce(
    (sum, ticket) => sum + choose(ticket.legs.length, LINE_SIZE - ticket.bankers.length) * perFullUnitLine * ticket.lineStakeHkd / 10,
    0,
  );
}

// HKJC increased the Snowball deduction from this draw onwards. Allow a
// month of draws before discarding the older, larger second and third pools.
const NEW_POOL_RULES_FROM = "2024-05-21";
const MIN_NEW_DRAWS = 12;

/** Equivalent dividend such that P(tier) × dividend / HK$10 = paid / sales. */
function pooledDividend(draws: readonly Draw[], tier: 2 | 3, probability: number): number {
  let sales = 0;
  let paid = 0;
  let recentSales = 0;
  let recentPaid = 0;
  let recentCount = 0;
  for (const draw of draws) {
    const prize = draw.prizes.find((item) => item.tier === tier);
    const units = prize?.winningUnits;
    const dividend = prize?.unitPrizeHkd;
    const turnover = draw.turnoverHkd;
    // A known miss contributes sales and zero payout. Missing results do neither.
    if (!turnover || turnover <= 0 || units == null || units < 0) continue;
    if (units > 0 && (dividend == null || dividend <= 0)) continue;
    const payout = units * (dividend ?? 0);
    sales += turnover;
    paid += payout;
    if (draw.drawDate >= NEW_POOL_RULES_FROM) {
      recentSales += turnover;
      recentPaid += payout;
      recentCount++;
    }
  }
  if (!sales) return DEFAULT_PRIZE_TABLE[tier];
  const ratio = recentCount >= MIN_NEW_DRAWS ? recentPaid / recentSales : paid / sales;
  return ratio * FULL_UNIT_HKD / probability;
}

/** Tiers 2–3 are effective full-unit dividends for an average line. */
export function estimatePrizeTable(draws: readonly Draw[], firstPrizeOverrideHkd?: number | null): PrizeTable {
  const table = [...DEFAULT_PRIZE_TABLE];
  const probabilities = lineTierProbabilities();
  table[2] = pooledDividend(draws, 2, probabilities[2]);
  table[3] = pooledDividend(draws, 3, probabilities[3]);
  if (firstPrizeOverrideHkd) {
    table[1] = firstPrizeOverrideHkd;
  } else {
    const values = draws
      .map((draw) => draw.prizes.find((prize) => prize.tier === 1 && (prize.winningUnits ?? 0) > 0)?.unitPrizeHkd)
      .filter((value): value is number => value != null && value > 0)
      .sort((left, right) => left - right);
    if (values.length) table[1] = values[Math.floor(values.length / 2)];
  }
  return table;
}

/**
 * HKJC's HK$8M minimum first-division fund and the full-unit minimums
 * for tiers 2–3 implied by the 2× prize ladder in Lotteries Rule 3.6.
 */
export const DEFAULT_PRIZE_TABLE: PrizeTable = [0, 8_000_000, 38_400, 19_200, 9_600, 640, 320, 40];

function isDisjoint(tickets: readonly Ticket[]): boolean {
  const seen = new Set<number>();
  for (const ticket of tickets) {
    for (const ball of [...ticket.bankers, ...ticket.legs]) {
      if (seen.has(ball)) return false;
      seen.add(ball);
    }
  }
  return true;
}

/** Distinct lines across the portfolio, for the exact jackpot probability. */
export function distinctLineCount(tickets: readonly Ticket[]): number {
  const keys = new Set<string>();
  for (const ticket of tickets) for (const line of ticketLines(ticket)) keys.add(line.join(","));
  return keys.size;
}

interface Shape {
  bankers: number;
  legs: number;
  stake: number;
}

const shapeOf = (ticket: Ticket): Shape => ({ bankers: ticket.bankers.length, legs: ticket.legs.length, stake: ticket.lineStakeHkd });

/**
 * Exact P(any prize) and P(payout ≥ target) for tickets with pairwise
 * disjoint selections. Balls on the same ticket with the same role are
 * exchangeable, so the draw only matters through how many main numbers land
 * in each (ticket, role) group and which group holds the extra number. We
 * enumerate those allocations with hypergeometric weights.
 */
function exactDisjoint(tickets: readonly Ticket[], prizes: PrizeTable, target: number) {
  const shapes = tickets.map(shapeOf);
  const count = shapes.length;
  const uncovered = BALL_COUNT - shapes.reduce((sum, shape) => sum + shape.bankers + shape.legs, 0);
  const hitBankers = new Array<number>(count).fill(0);
  const hitLegs = new Array<number>(count).fill(0);
  const denominator = TOTAL_LINES * NON_MAIN_BALLS;
  let anyPrize = 0;
  let breakeven = 0;

  const evaluate = (index: number, extra: ExtraLocation) => {
    const shape = shapes[index];
    const counts = ticketTierCounts(shape.bankers, shape.legs, hitBankers[index], hitLegs[index], extra);
    let wins = 0;
    for (let tier = 1; tier <= 7; tier++) wins += counts[tier];
    return { payout: payoutFor(counts, shape.stake, prizes), win: wins > 0 };
  };

  const leaf = (drawn: number, weight: number) => {
    const rest = LINE_SIZE - drawn;
    if (rest > uncovered) return;
    const mainWeight = weight * choose(uncovered, rest);
    const base = shapes.map((_, index) => evaluate(index, "none"));
    const basePayout = base.reduce((sum, item) => sum + item.payout, 0);
    const baseWinners = base.filter((item) => item.win).length;
    const accumulate = (positions: number, payout: number, winners: number) => {
      if (positions <= 0) return;
      const probability = (mainWeight * positions) / denominator;
      if (winners > 0) anyPrize += probability;
      if (payout >= target - 1e-9) breakeven += probability;
    };

    accumulate(uncovered - rest, basePayout, baseWinners);
    for (let index = 0; index < count; index++) {
      const shape = shapes[index];
      for (const [extra, positions] of [
        ["banker", shape.bankers - hitBankers[index]],
        ["leg", shape.legs - hitLegs[index]],
      ] as const) {
        if (positions <= 0) continue;
        const moved = evaluate(index, extra);
        accumulate(
          positions,
          basePayout - base[index].payout + moved.payout,
          baseWinners - Number(base[index].win) + Number(moved.win),
        );
      }
    }
  };

  const walk = (index: number, drawn: number, weight: number) => {
    if (index === count) {
      leaf(drawn, weight);
      return;
    }
    const shape = shapes[index];
    for (let b = 0; b <= Math.min(shape.bankers, LINE_SIZE - drawn); b++) {
      for (let l = 0; l <= Math.min(shape.legs, LINE_SIZE - drawn - b); l++) {
        hitBankers[index] = b;
        hitLegs[index] = l;
        walk(index + 1, drawn + b + l, weight * choose(shape.bankers, b) * choose(shape.legs, l));
      }
    }
  };
  walk(0, 0, 1);
  return { anyPrize, breakeven };
}

/** Small, fast, seedable PRNG so Monte Carlo estimates are reproducible. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function monteCarlo(tickets: readonly Ticket[], prizes: PrizeTable, target: number, samples: number, seed: number) {
  const random = mulberry32(seed);
  const balls = Array.from({ length: BALL_COUNT }, (_, index) => index + 1);
  const isMain = new Uint8Array(BALL_COUNT + 1);
  const shapes = tickets.map(shapeOf);
  let anyPrize = 0;
  let breakeven = 0;
  for (let sample = 0; sample < samples; sample++) {
    for (let index = 0; index < LINE_SIZE + 1; index++) {
      const swap = index + Math.floor(random() * (BALL_COUNT - index));
      [balls[index], balls[swap]] = [balls[swap], balls[index]];
    }
    for (let index = 0; index < LINE_SIZE; index++) isMain[balls[index]] = 1;
    const extraBall = balls[LINE_SIZE];
    let payout = 0;
    let win = false;
    for (let index = 0; index < tickets.length; index++) {
      const ticket = tickets[index];
      let hitBankers = 0;
      let hitLegs = 0;
      let extra: ExtraLocation = "none";
      for (const ball of ticket.bankers) {
        hitBankers += isMain[ball];
        if (ball === extraBall) extra = "banker";
      }
      for (const ball of ticket.legs) {
        hitLegs += isMain[ball];
        if (ball === extraBall) extra = "leg";
      }
      if (hitBankers + hitLegs < 3) continue;
      const counts = ticketTierCounts(shapes[index].bankers, shapes[index].legs, hitBankers, hitLegs, extra);
      const amount = payoutFor(counts, shapes[index].stake, prizes);
      if (amount > 0) win = true;
      payout += amount;
    }
    if (win) anyPrize++;
    if (payout >= target - 1e-9) breakeven++;
    for (let index = 0; index < LINE_SIZE; index++) isMain[balls[index]] = 0;
  }
  return { anyPrize: anyPrize / samples, breakeven: breakeven / samples };
}

export interface EvaluateOptions {
  samples?: number;
  seed?: number;
  /** Force Monte Carlo even for disjoint tickets (used in tests). */
  forceMonteCarlo?: boolean;
}

/**
 * Probabilities for one draw. Exact when tickets are disjoint, otherwise a
 * seeded Monte Carlo estimate. All probabilities depend only on ticket shapes,
 * not on which numbers were chosen, because every 6/49 outcome is equally likely.
 */
export function evaluatePortfolio(
  tickets: readonly Ticket[],
  prizes: PrizeTable,
  targetHkd: number,
  options: EvaluateOptions = {},
): PortfolioProbabilities {
  const firstPrize = distinctLineCount(tickets) / TOTAL_LINES;
  if (!tickets.length) {
    return { firstPrize: 0, anyPrize: 0, breakeven: 0, breakevenTargetHkd: targetHkd, method: "exact", samples: null };
  }
  if (!options.forceMonteCarlo && isDisjoint(tickets)) {
    const { anyPrize, breakeven } = exactDisjoint(tickets, prizes, targetHkd);
    return { firstPrize, anyPrize, breakeven, breakevenTargetHkd: targetHkd, method: "exact", samples: null };
  }
  const samples = options.samples ?? 100_000;
  const { anyPrize, breakeven } = monteCarlo(tickets, prizes, targetHkd, samples, options.seed ?? 20020704);
  return { firstPrize, anyPrize, breakeven, breakevenTargetHkd: targetHkd, method: "monte-carlo", samples };
}
