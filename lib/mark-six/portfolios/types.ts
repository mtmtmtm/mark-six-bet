import type { EntryKind, PrizeTier } from "../rules";

export type StrategyId = "jackpot" | "anyPrize" | "breakeven";

/**
 * One bet slip entry. Lines are every combination of all `bankers` plus
 * `6 - bankers.length` of the `legs`.
 * - single: no bankers, exactly 6 legs, one line.
 * - multiple: no bankers, 7+ legs, C(legs, 6) lines.
 * - banker: 1–5 bankers, bankers + legs ≥ 7, C(legs, 6 - bankers) lines.
 * `lineStakeHkd` is 5 (partial unit, half dividend; not allowed on singles)
 * or a multiple of 10 (whole units). It is the stake on every line.
 */
export interface Ticket {
  kind: EntryKind;
  bankers: number[];
  legs: number[];
  lineStakeHkd: number;
}

/** Winning-line counts indexed by prize tier 1–7 (index 0 unused). */
export type TierCounts = number[];

/** Full-unit (HK$10) dividend per tier, indexed 1–7 (index 0 unused). */
export type PrizeTable = number[];

export type TierRecord = Record<PrizeTier, number>;

export interface PortfolioProbabilities {
  /** P(at least one line wins the 1st prize). */
  firstPrize: number;
  /** P(at least one line wins any prize, tiers 1–7). */
  anyPrize: number;
  /** P(total payout ≥ the budget). */
  breakeven: number;
  /** Payout threshold used for `breakeven`, in HKD. */
  breakevenTargetHkd: number;
  method: "exact" | "monte-carlo";
  samples: number | null;
}
