import { isIsoDate } from "@/lib/mark-six/dates";
import { portfolioParams } from "@/lib/mark-six/portfolios/params";
import { runBacktest } from "@/lib/mark-six/pnl/backtest";
import { getSnapshot } from "@/lib/mark-six/store";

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
  const result = runBacktest(snapshot.draws, { budgetHkd: parsed.budgetHkd, window: parsed.window, from, to });
  return Response.json({ ...result, lastScrapeAt: snapshot.meta.lastScrapeAt });
}
