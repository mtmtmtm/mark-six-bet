import { HONG_KONG_TIME_ZONE } from "@/lib/mark-six/dates";
import { getSnapshot, getUpcomingDraws } from "@/lib/mark-six/store";

export const dynamic = "force-dynamic";

const formatDrawTime = new Intl.DateTimeFormat("en-HK", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: HONG_KONG_TIME_ZONE,
});

export default async function Home() {
  const snapshot = await getSnapshot();
  const nextDraw = getUpcomingDraws(snapshot)[0];

  return (
    <main className="mx-auto max-w-2xl space-y-4 px-6 py-12">
      <h1 className="text-3xl font-semibold">Hong Kong Mark Six</h1>
      <p>{snapshot.draws.length.toLocaleString("en-HK")} historical draws</p>
      {nextDraw ? (
        <p>
          Next draw {nextDraw.drawNo} on{" "}
          <time dateTime={nextDraw.drawAt}>{formatDrawTime.format(new Date(nextDraw.drawAt))}</time> HKT
          {nextDraw.drawTimeSource === "usual-time" ? " (usual time)" : ""}
        </p>
      ) : (
        <p>No upcoming draw in the latest data snapshot.</p>
      )}
    </main>
  );
}
