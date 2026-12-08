import { getSnapshot, getUpcomingDraws } from "@/lib/mark-six/store";

export async function GET() {
  const snapshot = await getSnapshot();
  const nextDraw = getUpcomingDraws(snapshot)[0] ?? null;
  const amountHkd = nextDraw?.estimatedFirstPrizeHkd ?? null;
  return Response.json({
    drawId: nextDraw?.id ?? null,
    drawNo: nextDraw?.drawNo ?? null,
    drawAt: nextDraw?.drawAt ?? null,
    amountHkd,
    jackpotHkd: nextDraw?.jackpotHkd ?? null,
    currency: "HKD",
    basis: amountHkd === null ? "unavailable" : "hkjc-published",
    lastScrapeAt: snapshot.meta.lastScrapeAt,
  });
}
