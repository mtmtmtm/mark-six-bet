import { BALL_COUNT, LINE_SIZE } from "../rules";
import { relativeDemand, type CrowdModel } from "./crowd";
import { mulberry32 } from "./probability";
export { mulberry32 as createRng } from "./probability";

export const LOW_DEMAND_BAND = 0.5;
export const LOW_DEMAND_SLACK = 1.15;

/** FNV-1a over the string's UTF-16 code units. */
export function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return hash >>> 0;
}

export function sampleWeightedWithoutReplacement(
  items: readonly { id: number; weight: number }[],
  count: number,
  rng: () => number,
): number[] {
  const remaining = [...items];
  const selected: number[] = [];
  while (selected.length < count && remaining.length > 0) {
    const total = remaining.reduce((sum, item) => sum + item.weight, 0);
    let threshold = rng() * total;
    let index = 0;
    while (index < remaining.length - 1 && threshold >= remaining[index].weight) {
      threshold -= remaining[index].weight;
      index++;
    }
    selected.push(remaining.splice(index, 1)[0].id);
  }
  return selected;
}

/** Picks one index with probability proportional to its (non-negative) weight. */
export function weightedPick(weights: readonly number[], random: () => number): number {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (!(total > 0)) return Math.floor(random() * weights.length);
  let target = random() * total;
  for (let index = 0; index < weights.length; index++) {
    target -= Math.max(0, weights[index]);
    if (target < 0) return index;
  }
  return weights.length - 1;
}

/** Draws `count` distinct items, each step weighted by the remaining weights. */
export function weightedSample<T>(items: readonly T[], weights: readonly number[], count: number, random: () => number): T[] {
  const pool = items.map((item, index) => ({ item, weight: weights[index] }));
  const result: T[] = [];
  while (result.length < count && pool.length > 0) {
    const index = weightedPick(
      pool.map((entry) => entry.weight),
      random,
    );
    result.push(pool[index].item);
    pool.splice(index, 1);
  }
  return result;
}

/** Candidates whose demand is within the low-demand band: ≤ max(LOW_DEMAND_BAND, best × slack). */
export function lowDemandBand<T>(candidates: readonly { item: T; demand: number }[]): { item: T; demand: number }[] {
  if (candidates.length === 0) return [];
  const best = Math.min(...candidates.map((candidate) => candidate.demand));
  const limit = Math.max(LOW_DEMAND_BAND, best * LOW_DEMAND_SLACK);
  return candidates.filter((candidate) => candidate.demand <= limit);
}

/** Low / mid / high thirds of the 1–49 board, for spectrum-aware banker picks. */
export const SPECTRUM_THIRDS = [
  { min: 1, max: 16 },
  { min: 17, max: 32 },
  { min: 33, max: 49 },
] as const;

export function spectrumThird(ball: number): number {
  if (ball <= 16) return 0;
  if (ball <= 32) return 1;
  return 2;
}

export function decadeOf(ball: number): number {
  return Math.floor((ball - 1) / 10);
}

/**
 * Sample `count` balls from a weighted pool, seeding one ball from each
 * spectrum third that still has candidates, then filling with weights that
 * down-rank already-heavy decades and thirds. Stays inside the caller's pool
 * (usually a low-demand shortlist); does not change win odds.
 */
export function sampleSpreadBankers(
  pool: readonly { id: number; weight: number }[],
  count: number,
  rng: () => number,
): number[] {
  const remaining = pool.map((item) => ({ ...item }));
  const selected: number[] = [];

  const takeWeighted = (candidates: { id: number; weight: number }[]) => {
    if (candidates.length === 0) return;
    const [picked] = sampleWeightedWithoutReplacement(candidates, 1, rng);
    const index = remaining.findIndex((item) => item.id === picked);
    if (index >= 0) remaining.splice(index, 1);
    selected.push(picked);
  };

  // Shuffle third order so seeding is not always low→mid→high.
  const thirdOrder = [0, 1, 2];
  for (let index = thirdOrder.length - 1; index > 0; index--) {
    const swap = Math.floor(rng() * (index + 1));
    [thirdOrder[index], thirdOrder[swap]] = [thirdOrder[swap], thirdOrder[index]];
  }
  for (const third of thirdOrder) {
    if (selected.length >= count) break;
    const { min, max } = SPECTRUM_THIRDS[third];
    const candidates = remaining.filter((item) => item.id >= min && item.id <= max);
    takeWeighted(candidates);
  }

  while (selected.length < count && remaining.length > 0) {
    const decadeCounts = new Map<number, number>();
    const thirdCounts = [0, 0, 0];
    for (const ball of selected) {
      decadeCounts.set(decadeOf(ball), (decadeCounts.get(decadeOf(ball)) ?? 0) + 1);
      thirdCounts[spectrumThird(ball)]++;
    }
    const reweighted = remaining.map((item) => {
      const decadeLoad = decadeCounts.get(decadeOf(item.id)) ?? 0;
      const thirdLoad = thirdCounts[spectrumThird(item.id)];
      // Prefer emptier thirds/decades; keep demand weight as the base.
      const spread = 1 / (1 + 2 * decadeLoad + 1.5 * thirdLoad);
      return { id: item.id, weight: Math.max(item.weight, 1e-12) * spread };
    });
    takeWeighted(reweighted);
  }

  return selected;
}

/**
 * Ball order for low-crowd lines under a fitted crowd model (least crowded
 * first). The first `greedyPositions` balls are picked one at a time to keep
 * the group chosen so far as uncrowded as possible, so pair effects
 * (consecutive numbers, shared last digits) count; the rest follow each ball's
 * own demand. Ties prefer higher balls. Crowd demand never changes win odds.
 */
export function lowCrowdOrder(model: CrowdModel, greedyPositions = 15): number[] {
  const balls = Array.from({ length: BALL_COUNT }, (_, index) => index + 1);
  const single = new Map(balls.map((ball) => [ball, relativeDemand(model, [ball])]));
  const byOwnDemand = [...balls].sort((left, right) => single.get(left)! - single.get(right)! || right - left);
  const chosen: number[] = [];
  const remaining = new Set(byOwnDemand);
  while (chosen.length < Math.min(greedyPositions, BALL_COUNT)) {
    let best = -1;
    let bestDemand = Infinity;
    for (const ball of byOwnDemand) {
      if (!remaining.has(ball)) continue;
      const demand = relativeDemand(model, [...chosen, ball]);
      if (demand < bestDemand - 1e-12) {
        best = ball;
        bestDemand = demand;
      }
    }
    chosen.push(best);
    remaining.delete(best);
  }
  return [...chosen, ...byOwnDemand.filter((ball) => remaining.has(ball))];
}

// --- Ball assignment for fixed ticket structures ---------------------------------

const STRIDE = BALL_COUNT + 1;
/** Band width for whole portfolios. A portfolio averages many lines, so near-ties are plentiful in a tighter band than the jackpot's. */
const QUIET_SLACK = 1.03;
const BAND_WALK_STEPS = 400;
/** How strongly the walk leans to the quiet end of the band (0 = uniform over the band). */
const BAND_TILT = 6;

interface DemandFactors {
  base: number;
  single: Float64Array;
  pair: Float64Array;
  /** 1 / pair, so removing a ball is also a multiplication. */
  inversePair: Float64Array;
}

const demandFactors = new WeakMap<CrowdModel, DemandFactors>();

/**
 * Demand of any line as a product: base × one factor per ball × one factor per
 * pair of balls. Exact, because every crowd feature counts single balls or
 * pairs, and much faster than rescoring whole lines while balls are swapped.
 */
function factorsOf(model: CrowdModel): DemandFactors {
  const cached = demandFactors.get(model);
  if (cached) return cached;
  const base = relativeDemand(model, []);
  const single = new Float64Array(STRIDE);
  const pair = new Float64Array(STRIDE * STRIDE).fill(1);
  for (let ball = 1; ball <= BALL_COUNT; ball++) single[ball] = relativeDemand(model, [ball]) / base;
  for (let low = 1; low <= BALL_COUNT; low++) {
    for (let high = low + 1; high <= BALL_COUNT; high++) {
      const factor = relativeDemand(model, [low, high]) / (base * single[low] * single[high]);
      pair[low * STRIDE + high] = factor;
      pair[high * STRIDE + low] = factor;
    }
  }
  const factors = { base, single, pair, inversePair: pair.map((factor) => 1 / factor) };
  demandFactors.set(model, factors);
  return factors;
}

/**
 * Puts balls on a fixed ticket structure so its whole lines are quiet.
 * `lines` lists every line as six slots (1–49); the result maps slot → ball
 * and always uses each ball once. It only relabels balls, so every hit
 * probability of the structure is unchanged.
 *
 * Pairwise swaps first find a low mean line demand. A seeded walk then swaps
 * balls at random while the mean stays inside the low-demand band
 * (≤ max(LOW_DEMAND_BAND, best × QUIET_SLACK)), leaning to the quiet end.
 * Different seeds therefore give different lines of similar demand. No ball is
 * excluded.
 *
 * `spreadGroups` lists slot groups (one per ticket) that should each hold a
 * ball from the low, mid and high thirds of the board, so tickets do not
 * collapse into one high-number block. Swaps never undo that spread. It is
 * best effort when many tickets reuse all 49 balls.
 */
export function sampleQuietAssignment(
  lines: readonly (readonly number[])[],
  model: CrowdModel,
  seed: number,
  spreadGroups: readonly (readonly number[])[] = [],
): number[] {
  const { base, single, pair, inversePair } = factorsOf(model);
  const slots = Array.from({ length: BALL_COUNT }, (_, index) => index + 1);
  const members = Uint8Array.from(lines.flat()); // LINE_SIZE slots per line
  const linesAt: number[][] = Array.from({ length: STRIDE }, () => []);
  lines.forEach((line, index) => line.forEach((slot) => linesAt[slot].push(index)));

  // Start with the quietest balls on the slots that appear in most lines.
  const ballAt = new Uint8Array(STRIDE);
  const quietest = [...slots].sort((left, right) => single[left] - single[right] || right - left);
  [...slots].sort((left, right) => linesAt[right].length - linesAt[left].length || left - right)
    .forEach((slot, rank) => { ballAt[slot] = quietest[rank]; });

  const groupsAt: number[][] = Array.from({ length: STRIDE }, () => []);
  spreadGroups.forEach((group, index) => group.forEach((slot) => groupsAt[slot].push(index)));
  const thirdsIn = spreadGroups.map((group) => {
    const counts = [0, 0, 0];
    for (const slot of group) counts[spectrumThird(ballAt[slot])]++;
    return counts;
  });
  /** Moves a slot's ball from one third to another and returns the change in missing thirds. */
  const moveThird = (slot: number, from: number, to: number): number => {
    let change = 0;
    for (const group of groupsAt[slot]) {
      if (--thirdsIn[group][from] === 0) change++;
      if (thirdsIn[group][to]++ === 0) change--;
    }
    return change;
  };

  const demand = Float64Array.from(lines, (line) => {
    let product = base;
    line.forEach((slot, index) => {
      product *= single[ballAt[slot]];
      for (let next = index + 1; next < line.length; next++) product *= pair[ballAt[slot] * STRIDE + ballAt[line[next]]];
    });
    return product;
  });
  let total = demand.reduce((sum, value) => sum + value, 0);

  const touched = new Uint16Array(2 * lines.length);
  const updated = new Float64Array(2 * lines.length);
  let touchedCount = 0;
  /** Re-prices the lines on `slot` as if it held the ball of `other`. Lines with both slots do not change. */
  const reprice = (slot: number, other: number): number => {
    const from = ballAt[slot] * STRIDE;
    const to = ballAt[other] * STRIDE;
    // The loop below also visits `slot` itself, whose pair entry must cancel.
    const singleChange = single[ballAt[other]] / (single[ballAt[slot]] * pair[to + ballAt[slot]]);
    const affected = linesAt[slot];
    let change = 0;
    for (let position = 0; position < affected.length; position++) {
      const index = affected[position];
      const end = (index + 1) * LINE_SIZE;
      let value = demand[index] * singleChange;
      let member = end - LINE_SIZE;
      for (; member < end && members[member] !== other; member++) {
        const ball = ballAt[members[member]];
        value *= pair[to + ball] * inversePair[from + ball];
      }
      if (member < end) continue;
      change += value - demand[index];
      touched[touchedCount] = index;
      updated[touchedCount++] = value;
    }
    return change;
  };
  /** Swaps two slots' balls when that fills a missing third, or keeps the spread and `accept` allows the demand change. */
  const trySwap = (left: number, right: number, accept: (change: number) => boolean): boolean => {
    if (left === right) return false;
    touchedCount = 0;
    const change = reprice(left, right) + reprice(right, left);
    const leftThird = spectrumThird(ballAt[left]);
    const rightThird = spectrumThird(ballAt[right]);
    let missing = 0;
    if (leftThird !== rightThird) missing = moveThird(left, leftThird, rightThird) + moveThird(right, rightThird, leftThird);
    if (missing > 0 || (missing === 0 && (!touchedCount || !accept(change)))) {
      if (leftThird !== rightThird) {
        moveThird(left, rightThird, leftThird);
        moveThird(right, leftThird, rightThird);
      }
      return false;
    }
    for (let index = 0; index < touchedCount; index++) demand[touched[index]] = updated[index];
    [ballAt[left], ballAt[right]] = [ballAt[right], ballAt[left]];
    total += change;
    return true;
  };

  // One pass over all pairs gets within a few percent of a full descent. A
  // second pass recovers demand given up while the first one fixed the spread.
  // Large portfolios use most balls anyway, so they skip it to stay fast.
  const improves = (change: number) => change < 0;
  for (let pass = 0; pass < (spreadGroups.length && lines.length <= 40 ? 2 : 1); pass++) {
    for (let left = 1; left <= BALL_COUNT; left++) {
      for (let right = left + 1; right <= BALL_COUNT; right++) trySwap(left, right, improves);
    }
  }

  const best = total;
  const limit = Math.max(LOW_DEMAND_BAND * lines.length, best * QUIET_SLACK);
  const rng = mulberry32(seed);
  const used = slots.filter((slot) => linesAt[slot].length);
  const staysQuiet = (change: number) =>
    total + change <= limit && (change <= 0 || rng() < Math.exp((-BAND_TILT * change) / (limit - best)));
  for (let step = 0; step < BAND_WALK_STEPS; step++) {
    trySwap(used[Math.floor(rng() * used.length)], slots[Math.floor(rng() * BALL_COUNT)], staysQuiet);
  }
  return Array.from(ballAt);
}
