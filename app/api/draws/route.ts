import { isIsoDate } from "@/lib/mark-six/dates";
import { integerParam } from "@/lib/mark-six/query";
import { getSnapshot } from "@/lib/mark-six/store";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  const snowball = params.get("snowball");
  const limit = integerParam(params.get("limit"), 50, 1, 250);
  const offset = integerParam(params.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);

  if ((from !== null && !isIsoDate(from)) || (to !== null && !isIsoDate(to)) || (from && to && from > to)) {
    return Response.json({ error: "Use valid YYYY-MM-DD dates with from on or before to." }, { status: 400 });
  }
  if (limit === null || offset === null || (snowball !== null && snowball !== "true" && snowball !== "false")) {
    return Response.json({ error: "Use limit 1–250, a non-negative offset, and snowball true or false." }, { status: 400 });
  }

  const snapshot = await getSnapshot();
  const matching = snapshot.draws.filter((draw) =>
    (!from || draw.drawDate >= from)
    && (!to || draw.drawDate <= to)
    && (snowball === null || draw.isSnowball === (snowball === "true")),
  );
  const draws = matching.slice(offset, offset + limit).map((draw) => ({
    id: draw.id,
    drawNo: draw.drawNo,
    drawDate: draw.drawDate,
    numbers: draw.numbers,
    specialNumber: draw.specialNumber,
    turnoverHkd: draw.turnoverHkd,
    isSnowball: draw.isSnowball,
    snowballCode: draw.snowballCode,
    snowballName: draw.snowballName,
  }));

  return Response.json({ draws, total: matching.length, limit, offset, lastScrapeAt: snapshot.meta.lastScrapeAt });
}
