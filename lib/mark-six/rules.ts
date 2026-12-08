// HKJC Mark Six Lotteries Rules, sections 3.1–3.10, and Types of Entry.
// Six main numbers and one extra number are drawn without replacement from 1–49.
export const BALL_COUNT = 49;
export const LINE_SIZE = 6;
export const FULL_UNIT_HKD = 10;
export const PARTIAL_UNIT_HKD = 5;

export type SixNumbers = readonly [number, number, number, number, number, number];
export type PrizeTier = 1 | 2 | 3 | 4 | 5 | 6 | 7;

// Divisions 1–3 share prize funds. Divisions 4–7 have standard full-unit prizes.
export const PRIZE_TIERS = [
  { tier: 1, mainMatches: 6, extraMatch: false, fixedUnitPrizeHkd: null },
  { tier: 2, mainMatches: 5, extraMatch: true, fixedUnitPrizeHkd: null },
  { tier: 3, mainMatches: 5, extraMatch: false, fixedUnitPrizeHkd: null },
  { tier: 4, mainMatches: 4, extraMatch: true, fixedUnitPrizeHkd: 9600 },
  { tier: 5, mainMatches: 4, extraMatch: false, fixedUnitPrizeHkd: 640 },
  { tier: 6, mainMatches: 3, extraMatch: true, fixedUnitPrizeHkd: 320 },
  { tier: 7, mainMatches: 3, extraMatch: false, fixedUnitPrizeHkd: 40 },
] as const;

// A single entry buys one line at full-unit stake. A multiple entry permutes
// seven or more selections into six-number lines. A banker entry also selects
// at least seven numbers and fixes 1–5 of them in every line, with the other
// slots filled by combinations of the legs.
// Multiple and banker entries permit HK$5 per line for half the unit dividend.
export type EntryKind = "single" | "multiple" | "banker";
export type UnitStakeHkd = typeof FULL_UNIT_HKD | typeof PARTIAL_UNIT_HKD;

export function isBall(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= BALL_COUNT;
}

export function isSixNumbers(values: readonly number[]): values is SixNumbers {
  return values.length === LINE_SIZE && values.every(isBall) && new Set(values).size === LINE_SIZE;
}

export function prizeTierForMatches(mainMatches: number, extraMatch: boolean): PrizeTier | null {
  return PRIZE_TIERS.find((rule) => rule.mainMatches === mainMatches && rule.extraMatch === extraMatch)?.tier
    ?? null;
}

export function allowedUnitStakes(kind: EntryKind): readonly UnitStakeHkd[] {
  return kind === "single" ? [FULL_UNIT_HKD] : [FULL_UNIT_HKD, PARTIAL_UNIT_HKD];
}
