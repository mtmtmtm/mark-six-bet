import { BALL_COUNT } from "../rules";
import { hotToCold } from "../analysis/frequency";
import { relativeDemand, type CrowdModel } from "./crowd";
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

/** Alternates hottest and coldest remaining balls: hot1, cold1, hot2, cold2, … */
export function balancedOrder(counts: readonly number[]): number[] {
  const ranked = hotToCold(counts);
  const result: number[] = [];
  for (let low = 0, high = ranked.length - 1; low <= high; low++, high--) {
    result.push(ranked[low]);
    if (low !== high) result.push(ranked[high]);
  }
  return result;
}

/**
 * Deals an ordered list round-robin into groups of the given sizes, so each
 * group gets a similar spread of the ordering (e.g. hot through cold).
 */
export function dealIntoGroups(order: readonly number[], sizes: readonly number[]): number[][] {
  const groups = sizes.map(() => [] as number[]);
  let cursor = 0;
  let next = 0;
  const needed = sizes.reduce((sum, size) => sum + size, 0);
  if (needed > order.length) throw new Error("Not enough balls to fill the groups");
  while (cursor < needed) {
    const index = next % sizes.length;
    next++;
    if (groups[index].length >= sizes[index]) continue;
    groups[index].push(order[cursor++]);
  }
  return groups;
}

/** Sorts a group by the given ranking (earlier = preferred). */
export function byRank(group: readonly number[], ranking: readonly number[]): number[] {
  const position = new Map(ranking.map((ball, index) => [ball, index]));
  return [...group].sort((left, right) => position.get(left)! - position.get(right)!);
}
