import { GET as getHotCold } from "@/app/api/stats/hot-cold/route";
import { GET as getPrize } from "@/app/api/prize-estimate/route";
import { GET as getSchedule } from "@/app/api/schedule/route";
import { parseHotCold, parsePrize, parseSchedule } from "@/lib/dashboard/parse";
import type { PublicDesk } from "@/lib/dashboard/types";

async function readRoute(load: () => Promise<Response> | Response): Promise<unknown | null> {
  try {
    const response = await load();
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// Same JSON as the public routes, assembled in process so the page does not
// call back into itself during render.
export async function loadPublicDesk(): Promise<PublicDesk> {
  const [scheduleJson, prizeJson, hotJson] = await Promise.all([
    readRoute(() => getSchedule()),
    readRoute(() => getPrize()),
    readRoute(() => getHotCold(new Request("http://internal/api/stats/hot-cold"))),
  ]);
  const schedule = scheduleJson ? parseSchedule(scheduleJson) : null;
  const prize = prizeJson ? parsePrize(prizeJson) : null;
  const hotCold = hotJson ? parseHotCold(hotJson) : null;
  const missing = [
    schedule ? null : "the draw schedule",
    prize ? null : "the prize estimate",
    hotCold ? null : "number frequency history",
  ].filter((item): item is string => item !== null);
  return {
    schedule,
    prize,
    hotCold,
    notice: missing.length > 0 ? `Could not read ${missing.join(", ")}.` : null,
  };
}
