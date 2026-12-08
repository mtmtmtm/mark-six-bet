import { HONG_KONG_TIME_ZONE } from "@/lib/mark-six/dates";
import { getSnapshot, getUpcomingDraws } from "@/lib/mark-six/store";

export async function GET() {
  const snapshot = await getSnapshot();
  return Response.json({
    schedule: getUpcomingDraws(snapshot),
    timeZone: HONG_KONG_TIME_ZONE,
    lastScrapeAt: snapshot.meta.lastScrapeAt,
  });
}
