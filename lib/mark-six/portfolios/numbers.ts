import { BALL_COUNT } from "../rules";
import { hotToCold } from "../analysis/frequency";
import { relativeDemand, type CrowdModel } from "./crowd";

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
