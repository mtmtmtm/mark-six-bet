import { getSnapshot } from "@/lib/mark-six/store";

export async function GET() {
  try {
    const snapshot = await getSnapshot();
    return Response.json({
      status: "ok",
      drawCount: snapshot.draws.length,
      latestDrawDate: snapshot.draws[0]?.drawDate ?? null,
      lastScrapeAt: snapshot.meta.lastScrapeAt,
    });
  } catch {
    return Response.json({ status: "unavailable", error: "The Mark Six data snapshot could not be loaded." }, { status: 503 });
  }
}
