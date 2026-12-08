import { portfolioParams } from "@/lib/mark-six/portfolios/params";
import { recommend } from "@/lib/mark-six/portfolios/recommend";
import { getSnapshot } from "@/lib/mark-six/store";

export async function GET(request: Request) {
  const parsed = portfolioParams(new URL(request.url).searchParams);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  const snapshot = await getSnapshot();
  return Response.json({ ...recommend(snapshot, parsed.budgetHkd, parsed.window), lastScrapeAt: snapshot.meta.lastScrapeAt });
}
