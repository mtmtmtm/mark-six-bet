import { isIsoDate } from "@/lib/mark-six/dates";
import { portfolioParams } from "@/lib/mark-six/portfolios/params";
import { runBacktest, type BacktestResult } from "@/lib/mark-six/pnl/backtest";
import { getSnapshot } from "@/lib/mark-six/store";
import type { MarkSixSnapshot } from "@/lib/mark-six/types";

const MAX_CACHED_RESULTS = 20;
/** A backtest takes seconds and only changes with the snapshot, so keep recent ones. */
const cache = new WeakMap<MarkSixSnapshot, Map<string, BacktestResult>>();

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = portfolioParams(params);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  const from = params.get("from");
  const to = params.get("to");
  if ((from !== null && !isIsoDate(from)) || (to !== null && !isIsoDate(to)) || (from && to && from > to)) {
    return Response.json({ error: "Use valid YYYY-MM-DD dates with from on or before to." }, { status: 400 });
  }
  const snapshot = await getSnapshot();
  let results = cache.get(snapshot);
  if (!results) cache.set(snapshot, (results = new Map()));
  const key = [parsed.budgetHkd, parsed.window, from, to].join("|");
  let result = results.get(key);
  if (!result) {
    result = runBacktest(snapshot.draws, { budgetHkd: parsed.budgetHkd, window: parsed.window, from, to });
    if (results.size >= MAX_CACHED_RESULTS) results.clear();
    results.set(key, result);
  }
  return Response.json({ ...result, lastScrapeAt: snapshot.meta.lastScrapeAt });
}
