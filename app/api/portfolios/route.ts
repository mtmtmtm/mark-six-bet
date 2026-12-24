import { DEFAULT_WINDOW } from "@/lib/mark-six/portfolios/params";
import {
  DEFAULT_BUDGET_HKD,
  MAX_BUDGET_HKD,
  MIN_BUDGET_HKD,
  STRATEGIES,
  STRATEGY_IDS,
} from "@/lib/mark-six/portfolios/strategies";

export function GET() {
  const budget = `HKD ${MIN_BUDGET_HKD}–${MAX_BUDGET_HKD}, default ${DEFAULT_BUDGET_HKD}`;
  return Response.json({
    strategies: STRATEGY_IDS.map((id) => ({ id, ...STRATEGIES[id] })),
    endpoints: [
      {
        path: "/api/portfolios/recommend",
        params: { budget, window: `draws used for the hot/cold display, 1–10000, default ${DEFAULT_WINDOW}` },
        description: "Concrete tickets for the upcoming draw for each strategy, with exact or simulated probabilities, expected payout, and rationale. recommendedStakeHkd is 0 when the draw gate says skip.",
        example: `/api/portfolios/recommend?budget=${DEFAULT_BUDGET_HKD}`,
      },
      {
        path: "/api/portfolios/backtest",
        params: {
          budget,
          from: "YYYY-MM-DD inclusive, default earliest draw",
          to: "YYYY-MM-DD inclusive, default latest draw",
          window: `echoed back; no longer affects results, 1–10000, default ${DEFAULT_WINDOW}`,
        },
        description: "Walk-forward simulation of each strategy over historical draws: expected return and loss per year, equity curve, summary, win-way timeline, and draw-gate comparison.",
        example: `/api/portfolios/backtest?budget=${DEFAULT_BUDGET_HKD}&from=2025-01-01`,
      },
    ],
    source: "hong_kong_mark_six_optimization_strategies.md",
  });
}
