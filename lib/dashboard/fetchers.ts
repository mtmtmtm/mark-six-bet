import { parseBacktest, parseRecommend } from "@/lib/dashboard/parse";
import type { LoadState, NormalizedBacktest, NormalizedRecommend } from "@/lib/dashboard/types";

/**
 * Portfolio routes from the math engine.
 *
 * GET /api/portfolios/recommend?budget=20
 *   { upcomingDraw: { gate?: { action: "skip"|"play", rationale[] } },
 *     strategies: [{ id, label, budgetHkd, stakeHkd, recommendedStakeHkd?, ticketPlan[],
 *     combinations, numbers, estimatedProbabilities, expectedReturnRatio, expectedPayoutHkd,
 *     rationale[], crowdScore?, relativeDemand? }] }
 *
 * GET /api/portfolios/backtest?budget=20
 *   { strategies: [{ id, equityCurve, summary: { totalStake, totalPayout, netPnl, winWays },
 *     gateFiltered?: { equityCurve, summary, skippedDraws, expected? } }],
 *     drawGate?: { strategies: [{ id, alwaysPlay, gateFiltered }] } }
 */
async function fetchJson(
  path: string,
  signal: AbortSignal,
): Promise<{ ok: true; body: unknown } | { ok: false; code: number | "network" | "shape" } | null> {
  try {
    const response = await fetch(path, { signal, cache: "no-store" });
    if (!response.ok) return { ok: false, code: response.status };
    try {
      return { ok: true, body: await response.json() };
    } catch {
      return { ok: false, code: "shape" };
    }
  } catch {
    if (signal.aborted) return null;
    return { ok: false, code: "network" };
  }
}

function toLoad<T>(result: { ok: true; body: unknown } | { ok: false; code: number | "network" | "shape" }, parse: (value: unknown) => T | null): LoadState<T> {
  if (!result.ok) return { status: "error", code: result.code };
  const data = parse(result.body);
  if (data === null) return { status: "error", code: "shape" };
  return { status: "ready", data };
}

export async function loadPortfolios(
  budget: number,
  signal: AbortSignal,
): Promise<{ recommend: LoadState<NormalizedRecommend>; backtest: LoadState<NormalizedBacktest[]> } | null> {
  const [recommendRaw, backtestRaw] = await Promise.all([
    fetchJson(`/api/portfolios/recommend?budget=${budget}`, signal),
    fetchJson(`/api/portfolios/backtest?budget=${budget}`, signal),
  ]);
  if (signal.aborted || recommendRaw === null || backtestRaw === null) return null;
  return {
    recommend: toLoad(recommendRaw, parseRecommend),
    backtest: toLoad(backtestRaw, parseBacktest),
  };
}
