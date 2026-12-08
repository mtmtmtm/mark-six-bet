import { FULL_UNIT_HKD } from "../rules";
import type { Draw } from "../types";
import { chronological } from "../analysis/frequency";
import { TOTAL_LINES } from "./combinatorics";
import { lineTierProbabilities } from "./probability";

/**
 * Crowd ("sharing") model for Mark Six lines.
 *
 * Every 6/49 line is equally likely to be drawn. The crowd model says nothing
 * about win probability. It estimates how many *other* players hold the same
 * numbers, which sets how a parimutuel 1st–3rd prize is split.
 *
 * Evidence: in each past draw the winning units of a fixed-prize tier, divided
 * by the units that would win if every line were bought equally often
 * (turnover / HK$10 × P(tier per line)), measures how popular the winning
 * numbers' sub-combinations were. Tier 7 (3 of the 6 main numbers) and tier 5
 * (4 of 6) depend only on the main numbers and have large counts, so the
 * training target is the mean of their log ratios. Tiers 4 and 6 also involve
 * the extra number and are left out.
 *
 * Features are simple, human-pattern counts: birthday numbers (≤ 31), month
 * numbers (≤ 12), consecutive pairs, numbers ending in 8, pairs sharing a last
 * digit (a column proxy on a ten-wide grid), and the ball sum. Recent
 * "hot" frequency is deliberately not a feature: it has not been shown to move
 * dividends.
 *
 * A ridge regression on standardized features is fitted only on draws before
 * the target date (walk-forward safe). Five-number sub-combinations (tier 3)
 * spread more than three- and four-number ones, so the fitted score is
 * stretched by the slope of the tier-3 log ratio on the score before being
 * applied to whole lines. Relative demand is normalized so the average drawn
 * (uniformly random) line is 1.
 */

export const CROWD_FEATURES = ["birthday", "month", "consecutivePairs", "endsInEight", "sameLastDigitPairs", "sum"] as const;
export type CrowdFeature = (typeof CROWD_FEATURES)[number];
export type CrowdFeatures = Record<CrowdFeature, number>;

/** Feature counts for any set of balls (a six-number line, or a partial group). */
export function crowdFeatures(balls: readonly number[]): CrowdFeatures {
  const set = new Set(balls);
  let consecutivePairs = 0;
  let sameLastDigitPairs = 0;
  for (const ball of balls) if (set.has(ball + 1)) consecutivePairs++;
  for (let i = 0; i < balls.length; i++) {
    for (let j = i + 1; j < balls.length; j++) if (balls[i] % 10 === balls[j] % 10) sameLastDigitPairs++;
  }
  return {
    birthday: balls.filter((ball) => ball <= 31).length,
    month: balls.filter((ball) => ball <= 12).length,
    consecutivePairs,
    endsInEight: balls.filter((ball) => ball % 10 === 8).length,
    sameLastDigitPairs,
    sum: balls.reduce((total, ball) => total + ball, 0),
  };
}

export interface CrowdModel {
  /** Log-ratio change per unit of each raw feature (before the line scale). */
  coefficients: CrowdFeatures;
  intercept: number;
  /** Stretch from 3/4-number evidence to whole lines (slope of tier-3 on the score), clamped to [1, 3]. */
  lineScale: number;
  /** Mean fitted score over the training draws (the average random line). */
  meanScore: number;
  /** Divides exp(lineScale × (score − meanScore)) so the average training line has demand 1. */
  normalizer: number;
  trainedDraws: number;
  trainedFrom: string | null;
  trainedThrough: string | null;
  source: "fitted" | "prior";
}

export interface CrowdScore {
  /** log2 of relative demand: 0 = average line, −1 = half as crowded, +1 = twice. */
  crowdScore: number;
  /** Expected co-holders relative to an average line (1 = average). */
  relativeDemand: number;
  sharingDiscountNote: string;
  features: CrowdFeatures;
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * Fallback when there is too little history to fit (fewer than
 * MIN_TRAINING_DRAWS). Signs follow the dividend evidence; magnitudes are a
 * rough match to fits on 2022–2026 data.
 */
export const PRIOR_CROWD_MODEL: CrowdModel = {
  coefficients: { birthday: 0.03, month: 0.04, consecutivePairs: 0.02, endsInEight: 0.02, sameLastDigitPairs: 0.01, sum: -0.002 },
  intercept: 0.15,
  lineScale: 1.5,
  meanScore: 0,
  normalizer: 1,
  trainedDraws: 0,
  trainedFrom: null,
  trainedThrough: null,
  source: "prior",
};

export const MIN_TRAINING_DRAWS = 30;
const RIDGE_ALPHA = 1;

function rawScore(model: CrowdModel, features: CrowdFeatures): number {
  let score = model.intercept;
  for (const name of CROWD_FEATURES) score += model.coefficients[name] * features[name];
  return score;
}

/** Relative demand of a ball set: 1 = an average line. Partial groups are scored on their own counts. */
export function relativeDemand(model: CrowdModel, balls: readonly number[]): number {
  return Math.exp(model.lineScale * (rawScore(model, crowdFeatures(balls)) - model.meanScore)) / model.normalizer;
}

export function sharingDiscountNote(demand: number): string {
  const percent = Math.round(Math.abs(1 - demand) * 100);
  const odds = "Win odds are unchanged.";
  if (percent < 5) return `About as crowded as an average line. ${odds}`;
  return demand < 1
    ? `About ${percent}% fewer expected co-winners than an average line, so a 1st–3rd prize would be split less. ${odds}`
    : `About ${percent}% more expected co-winners than an average line, so a 1st–3rd prize would be split more. ${odds}`;
}

export function scoreLine(model: CrowdModel, balls: readonly number[]): CrowdScore {
  const demand = relativeDemand(model, balls);
  return {
    crowdScore: round(Math.log2(demand), 3),
    relativeDemand: round(demand, 3),
    sharingDiscountNote: sharingDiscountNote(demand),
    features: crowdFeatures(balls),
  };
}

// --- Training data -------------------------------------------------------------

export interface CrowdObservation {
  drawId: string;
  drawDate: string;
  numbers: readonly number[];
  features: CrowdFeatures;
  /** Mean log ratio of tier-5 and tier-7 winning units to the uniform expectation. */
  target: number;
  /** Tier-3 log ratio, or null when unavailable. */
  tier3: number | null;
  /** Total units sold (turnover / HK$10). */
  units: number;
  /** Tier-1 winning units, or null when unavailable. */
  tier1Units: number | null;
}

const tierProbabilities = lineTierProbabilities();

function logRatio(draw: Draw, tier: number, units: number): number | null {
  const prize = draw.prizes.find((item) => item.tier === tier);
  const winning = prize?.winningUnits;
  if (winning === null || winning === undefined || winning <= 0) return null;
  return Math.log(winning / (units * tierProbabilities[tier]));
}

export function crowdObservation(draw: Draw): CrowdObservation | null {
  if (!draw.turnoverHkd || draw.turnoverHkd <= 0) return null;
  const units = draw.turnoverHkd / FULL_UNIT_HKD;
  const tier5 = logRatio(draw, 5, units);
  const tier7 = logRatio(draw, 7, units);
  if (tier5 === null || tier7 === null) return null;
  const tier1 = draw.prizes.find((item) => item.tier === 1)?.winningUnits;
  return {
    drawId: draw.id,
    drawDate: draw.drawDate,
    numbers: draw.numbers,
    features: crowdFeatures(draw.numbers),
    target: (tier5 + tier7) / 2,
    tier3: logRatio(draw, 3, units),
    units,
    tier1Units: tier1 === null || tier1 === undefined ? null : tier1,
  };
}

/** Chronological training rows. */
export function crowdObservations(draws: readonly Draw[]): CrowdObservation[] {
  return chronological(draws).map(crowdObservation).filter((row): row is CrowdObservation => row !== null);
}

// --- Fitting -------------------------------------------------------------------

function solve(matrix: number[][], vector: number[]): number[] {
  const size = vector.length;
  const a = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    [a[column], a[pivot]] = [a[pivot], a[column]];
    for (let row = 0; row < size; row++) {
      if (row === column || a[column][column] === 0) continue;
      const factor = a[row][column] / a[column][column];
      for (let k = column; k <= size; k++) a[row][k] -= factor * a[column][k];
    }
  }
  return a.map((row, index) => (row[index] ? row[size] / row[index] : 0));
}

const mean = (values: readonly number[]) => values.reduce((total, value) => total + value, 0) / values.length;

/** Fits the model on the given rows (callers pass only past rows). */
export function fitCrowdModelFromRows(rows: readonly CrowdObservation[]): CrowdModel {
  if (rows.length < MIN_TRAINING_DRAWS) return PRIOR_CROWD_MODEL;
  const columns = CROWD_FEATURES.map((name) => rows.map((row) => row.features[name]));
  const means = columns.map(mean);
  const sds = columns.map((column, index) => Math.sqrt(mean(column.map((value) => (value - means[index]) ** 2))) || 1);
  const z = rows.map((_, r) => columns.map((column, j) => (column[r] - means[j]) / sds[j]));
  const targetMean = mean(rows.map((row) => row.target));
  const y = rows.map((row) => row.target - targetMean);
  const p = CROWD_FEATURES.length;
  const xtx = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => z.reduce((sum, row) => sum + row[i] * row[j], 0) + (i === j ? RIDGE_ALPHA : 0)));
  const xty = Array.from({ length: p }, (_, i) => z.reduce((sum, row, r) => sum + row[i] * y[r], 0));
  const weights = solve(xtx, xty);

  const coefficients = Object.fromEntries(CROWD_FEATURES.map((name, j) => [name, weights[j] / sds[j]])) as CrowdFeatures;
  const intercept = targetMean - CROWD_FEATURES.reduce((sum, name, j) => sum + coefficients[name] * means[j], 0);
  const partial: CrowdModel = {
    coefficients,
    intercept,
    lineScale: 1,
    meanScore: 0,
    normalizer: 1,
    trainedDraws: rows.length,
    trainedFrom: rows[0].drawDate,
    trainedThrough: rows.at(-1)!.drawDate,
    source: "fitted",
  };
  const scores = rows.map((row) => rawScore(partial, row.features));
  const meanScore = mean(scores);

  // Stretch to whole lines with the slope of the tier-3 (5-number) log ratio on the score.
  const tier3Rows = rows.map((row, index) => ({ x: scores[index] - meanScore, y: row.tier3 })).filter((row) => row.y !== null);
  let lineScale = 1;
  if (tier3Rows.length >= MIN_TRAINING_DRAWS) {
    const yMean = mean(tier3Rows.map((row) => row.y!));
    const xMean = mean(tier3Rows.map((row) => row.x));
    const sxy = tier3Rows.reduce((sum, row) => sum + (row.x - xMean) * (row.y! - yMean), 0);
    const sxx = tier3Rows.reduce((sum, row) => sum + (row.x - xMean) ** 2, 0);
    if (sxx > 0) lineScale = Math.min(3, Math.max(1, sxy / sxx));
  }
  const normalizer = mean(scores.map((score) => Math.exp(lineScale * (score - meanScore))));
  return { ...partial, lineScale, meanScore, normalizer };
}

/** Fits on draws strictly before `beforeDate` (all draws when omitted). */
export function fitCrowdModel(draws: readonly Draw[], beforeDate?: string | null): CrowdModel {
  const rows = crowdObservations(draws).filter((row) => !beforeDate || row.drawDate < beforeDate);
  return fitCrowdModelFromRows(rows);
}

// --- Walk-forward validation ----------------------------------------------------

export interface CrowdValidation {
  /** Draws scored out of sample (each with a model fitted only on earlier draws). */
  draws: number;
  /** Out-of-sample R² for the tier-5/7 target, against the running training mean. */
  r2Target: number;
  /** Out-of-sample R² for the tier-3 log ratio using the line-scaled score. */
  r2Tier3: number;
  /** Tier-1 winning units: observed total vs. expected if every line were equally popular vs. with crowd demand. */
  tier1: { observedUnits: number; expectedUniform: number; expectedWithCrowd: number; drawsWithWinnersInTopDemandQuartile: number; drawsWithWinnersInBottomDemandQuartile: number };
}

/**
 * Refits before every draw from `minTraining` onwards and scores that draw out
 * of sample. Uses no future data at any step.
 */
export function validateCrowdModel(draws: readonly Draw[], minTraining = 100): CrowdValidation {
  const rows = crowdObservations(draws);
  let sseTarget = 0;
  let sstTarget = 0;
  let sse3 = 0;
  let sst3 = 0;
  let observedUnits = 0;
  let expectedUniform = 0;
  let expectedWithCrowd = 0;
  const tier1: { demand: number; won: boolean }[] = [];
  let scored = 0;
  for (let index = minTraining; index < rows.length; index++) {
    const history = rows.slice(0, index);
    const model = fitCrowdModelFromRows(history);
    const row = rows[index];
    const score = rawScore(model, row.features);
    const targetMean = mean(history.map((item) => item.target));
    sseTarget += (row.target - score) ** 2;
    sstTarget += (row.target - targetMean) ** 2;
    if (row.tier3 !== null) {
      const tier3History = history.filter((item) => item.tier3 !== null).map((item) => item.tier3!);
      const tier3Mean = mean(tier3History);
      sse3 += (row.tier3 - (tier3Mean + model.lineScale * (score - model.meanScore))) ** 2;
      sst3 += (row.tier3 - tier3Mean) ** 2;
    }
    if (row.tier1Units !== null) {
      const demand = relativeDemand(model, row.numbers);
      observedUnits += row.tier1Units;
      expectedUniform += row.units / TOTAL_LINES;
      expectedWithCrowd += (row.units * demand) / TOTAL_LINES;
      tier1.push({ demand, won: row.tier1Units > 0 });
    }
    scored++;
  }
  const sorted = [...tier1].sort((left, right) => left.demand - right.demand);
  const quartile = Math.floor(sorted.length / 4);
  return {
    draws: scored,
    r2Target: sstTarget ? round(1 - sseTarget / sstTarget, 3) : 0,
    r2Tier3: sst3 ? round(1 - sse3 / sst3, 3) : 0,
    tier1: {
      observedUnits: round(observedUnits, 1),
      expectedUniform: round(expectedUniform, 1),
      expectedWithCrowd: round(expectedWithCrowd, 1),
      drawsWithWinnersInTopDemandQuartile: sorted.slice(-quartile).filter((item) => item.won).length,
      drawsWithWinnersInBottomDemandQuartile: sorted.slice(0, quartile).filter((item) => item.won).length,
    },
  };
}

// --- Jackpot sharing -----------------------------------------------------------

/**
 * Expected fraction of a parimutuel fund paid to `ownUnits` (0.5 for a HK$5
 * line, 1 for HK$10) on a winning line. The unit dividend is the fund divided
 * by the winning units, but never by fewer than one unit (a lone HK$5 winner
 * gets half the fund, as in draw 26/102), so the payout is
 * fund × u / max(1, u + N). Other winning units N are modelled as Poisson(λ)
 * whole units, an approximation since co-winners can also hold half units.
 */
export function expectedFundShare(ownUnits: number, lambda: number): number {
  const share = (others: number) => ownUnits / Math.max(1, ownUnits + others);
  if (lambda <= 0) return share(0);
  let probability = Math.exp(-lambda);
  let total = 0;
  let cumulative = 0;
  for (let others = 0; others < 10_000; others++) {
    total += probability * share(others);
    cumulative += probability;
    if (1 - cumulative < 1e-12 && others > lambda) break;
    probability *= lambda / (others + 1);
  }
  return total;
}

/** Expected other winning units on a line: units sold × relative demand ÷ C(49,6). */
export function expectedOtherUnits(expectedUnitsSold: number, demand: number): number {
  return (expectedUnitsSold * demand) / TOTAL_LINES;
}
