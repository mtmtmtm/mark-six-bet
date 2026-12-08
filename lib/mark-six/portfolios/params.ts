import { integerParam } from "../query";
import { DEFAULT_BUDGET_HKD, MAX_BUDGET_HKD, MIN_BUDGET_HKD } from "./strategies";

export const DEFAULT_WINDOW = 100;

/** Parses `budget` (HKD, 10–1000, default 20) and `window` (1–10000, default 100). */
export function portfolioParams(params: URLSearchParams): { budgetHkd: number; window: number } | { error: string } {
  const budgetHkd = integerParam(params.get("budget"), DEFAULT_BUDGET_HKD, MIN_BUDGET_HKD, MAX_BUDGET_HKD);
  const window = integerParam(params.get("window"), DEFAULT_WINDOW, 1, 10000);
  if (budgetHkd === null || window === null) {
    return { error: `Use an integer budget of ${MIN_BUDGET_HKD}–${MAX_BUDGET_HKD} HKD and window 1–10000.` };
  }
  return { budgetHkd, window };
}
