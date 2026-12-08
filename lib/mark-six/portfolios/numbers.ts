import { BALL_COUNT } from "../rules";
import { hotToCold } from "../analysis/frequency";

/**
 * Heuristic popularity score for a ball among human players. It does not
 * change win probability (every ball is equally likely), only how many other
 * winners would share a parimutuel 1st–3rd prize. Signals: birthday numbers
 * 1–31 (and month numbers 1–12), the lucky digit 8, the unlucky digit 4, and
 * recently "hot" balls that many players chase.
 */
export function popularityScore(ball: number, hotSet: ReadonlySet<number>): number {
  let score = 0;
  if (ball <= 31) score += 2;
  if (ball <= 12) score += 1;
  if (ball % 10 === 8) score += 0.5;
  if (ball % 10 === 4) score -= 0.25;
  if (hotSet.has(ball)) score += 0.5;
  return score;
}

/** Least popular first. Ties prefer colder, then higher balls. */
export function unpopularOrder(counts: readonly number[]): number[] {
  const hotSet = new Set(hotToCold(counts).slice(0, 10));
  return Array.from({ length: BALL_COUNT }, (_, index) => index + 1).sort(
    (left, right) =>
      popularityScore(left, hotSet) - popularityScore(right, hotSet)
      || counts[left] - counts[right]
      || right - left,
  );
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
