import { BALL_COUNT, LINE_SIZE } from "../rules";

// Pascal's triangle up to 49. Every value fits exactly in a double (C(49,24) < 2^53).
const pascal: number[][] = [];
for (let n = 0; n <= BALL_COUNT; n++) {
  pascal[n] = [];
  for (let k = 0; k <= n; k++) {
    pascal[n][k] = k === 0 || k === n ? 1 : pascal[n - 1][k - 1] + pascal[n - 1][k];
  }
}

/** Binomial coefficient C(n, k); zero outside 0 ≤ k ≤ n. */
export function choose(n: number, k: number): number {
  if (k < 0 || n < 0 || k > n) return 0;
  if (n <= BALL_COUNT) return pascal[n][k];
  let result = 1;
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i;
  return Math.round(result);
}

/** Number of distinct six-number lines in a 6/49 draw: 13,983,816. */
export const TOTAL_LINES = choose(BALL_COUNT, LINE_SIZE);

/** Balls left after the six main numbers, from which the extra number is drawn: 43. */
export const NON_MAIN_BALLS = BALL_COUNT - LINE_SIZE;

/** All k-subsets of `items` in lexicographic order of positions. */
export function combinations<T>(items: readonly T[], k: number): T[][] {
  const result: T[][] = [];
  const current: T[] = [];
  const walk = (start: number) => {
    if (current.length === k) {
      result.push([...current]);
      return;
    }
    for (let index = start; index <= items.length - (k - current.length); index++) {
      current.push(items[index]);
      walk(index + 1);
      current.pop();
    }
  };
  walk(0);
  return result;
}
