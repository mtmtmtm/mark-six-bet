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
        params: { budget, window: `draws used for hot/cold, 1–10000, default ${DEFAULT_WINDOW}` },
        description: "Concrete tickets for the upcoming draw for each strategy, with exact or simulated probabilities, expected payout, and rationale.",
        example: `/api/portfolios/recommend?budget=${DEFAULT_BUDGET_HKD}`,
      },
      {
        path: "/api/portfolios/backtest",
        params: {
          budget,
          from: "YYYY-MM-DD inclusive, default earliest draw",
          to: "YYYY-MM-DD inclusive, default latest draw",
          window: `preceding draws used to pick balls, 1–10000, default ${DEFAULT_WINDOW}`,
        },
        description: "Walk-forward simulation of each strategy over historical draws: equity curve, summary, and win-way timeline.",
        example: `/api/portfolios/backtest?budget=${DEFAULT_BUDGET_HKD}&from=2025-01-01`,
      },
    ],
    source: "hong_kong_mark_six_optimization_strategies.md",
  });
}
