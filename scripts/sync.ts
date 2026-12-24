import { parseArgs } from "node:util";
import { mkdirSync } from "node:fs";
import { addDays, hongKongDate, isIsoDate } from "../lib/mark-six/dates";
import type { Draw, ScheduledDraw } from "../lib/mark-six/types";
import { openDatabase } from "./database";
import { createHkjcClient, HKJC_URL, readResult, readScheduledDraw } from "./hkjc";

const SEED_FROM = "2022-01-01";
const EARLIEST_SUPPORTED_DATE = "2002-07-04"; // Start of the 6-from-49 era.
const CACHE_MS = 15 * 60 * 1000;
const OVERLAP_DAYS = 14;

async function sync() {
  const { values } = parseArgs({
    options: {
      from: { type: "string" },
      force: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log("Usage: npm run sync -- [--from YYYY-MM-DD] [--force]");
    return;
  }

  const startedAt = new Date();
  const today = hongKongDate(startedAt);
  const explicitFrom = values.from;
  if (explicitFrom !== undefined) {
    if (!isIsoDate(explicitFrom) || explicitFrom < EARLIEST_SUPPORTED_DATE || explicitFrom > today) {
      throw new Error(`--from must be a date from ${EARLIEST_SUPPORTED_DATE} to ${today}`);
    }
  }

  mkdirSync("data", { recursive: true });
  const db = openDatabase();
  try {
    const previousScrape = db.lastScrapeAt();
    if (!values.force && explicitFrom === undefined && previousScrape && startedAt.getTime() - Date.parse(previousScrape) < CACHE_MS) {
      console.log("Using the local cache.", db.exportSnapshot());
      return;
    }

    const latest = db.latestDrawDate();
    const from = explicitFrom ?? (latest ? addDays(latest, -OVERLAP_DAYS) : SEED_FROM);
    const source = createHkjcClient();
    const draws = new Map<string, Draw>();
    const schedule = new Map<string, ScheduledDraw>();

    for (let start = from; start <= today;) {
      const windowEnd = addDays(start, 83);
      const end = windowEnd < today ? windowEnd : today;
      const results = await source.results(start, end);
      console.log(`Fetched ${start} through ${end} (${results.length} rows).`);
      for (const row of results) {
        const draw = readResult(row);
        if (draw) draws.set(draw.id, draw);
      }
      start = addDays(end, 1);
    }
    const current = await source.schedule();
    const scrapedAt = new Date();
    if (!current.length) throw new Error("HKJC returned an empty current draw feed");
    for (const row of current) {
      const upcoming = readScheduledDraw(row);
      if (upcoming && Date.parse(upcoming.drawAt) > scrapedAt.getTime()) schedule.set(upcoming.id, upcoming);
      const draw = readResult(row);
      if (draw && !draws.has(draw.id)) draws.set(draw.id, draw);
    }
    if (!latest && !draws.size) throw new Error("HKJC returned no historical draws");

    const updated = db.saveIfCurrent({
      meta: { lastScrapeAt: scrapedAt.toISOString(), source: HKJC_URL },
      draws: [...draws.values()],
      schedule: [...schedule.values()].filter(({ id }) => !draws.has(id)),
    }, previousScrape);
    console.log(updated ? "Synced Mark Six." : "Another sync updated the database.", db.exportSnapshot());
  } finally {
    db.close();
  }
}

sync().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
