import { BALL_COUNT } from "../rules";
import type { Draw } from "../types";

/** Main-number hit counts for balls 1–49 (index 0 unused) over the given draws. */
export function mainFrequencies(draws: readonly Draw[]): number[] {
  const counts = new Array<number>(BALL_COUNT + 1).fill(0);
  for (const draw of draws) for (const ball of draw.numbers) counts[ball]++;
  return counts;
}

/** Balls ordered hottest to coldest; ties go to the lower ball number. */
export function hotToCold(counts: readonly number[]): number[] {
  return Array.from({ length: BALL_COUNT }, (_, index) => index + 1)
    .sort((left, right) => counts[right] - counts[left] || left - right);
}

/** Draws in ascending date order, safe for walk-forward use. */
export function chronological(draws: readonly Draw[]): Draw[] {
  return [...draws].sort((left, right) => left.drawDate.localeCompare(right.drawDate) || left.id.localeCompare(right.id));
}
