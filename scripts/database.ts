import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "libsql";
import type { Draw, MarkSixSnapshot, ScheduledDraw } from "../lib/mark-six/types";

const snapshotPath = join(process.cwd(), "data", "mark-six.json");

export function openDatabase() {
  const db = new Database(join(process.cwd(), "data", "mark-six.sqlite"));
  db.pragma("busy_timeout = 5000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS draws (
      id TEXT PRIMARY KEY,
      draw_no TEXT NOT NULL UNIQUE,
      draw_date TEXT NOT NULL,
      numbers TEXT NOT NULL CHECK (json_array_length(numbers) = 6),
      special_number INTEGER NOT NULL CHECK (special_number BETWEEN 1 AND 49),
      turnover_hkd REAL,
      prizes TEXT NOT NULL CHECK (json_array_length(prizes) = 7),
      is_snowball INTEGER NOT NULL CHECK (is_snowball IN (0, 1)),
      snowball_code TEXT,
      snowball_name TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS draws_by_date ON draws (draw_date DESC, id DESC);

    CREATE TABLE IF NOT EXISTS schedule (
      id TEXT PRIMARY KEY,
      draw_no TEXT NOT NULL UNIQUE,
      draw_date TEXT NOT NULL,
      draw_at TEXT NOT NULL,
      draw_time_source TEXT NOT NULL CHECK (draw_time_source IN ('published', 'usual-time')),
      sales_close_at TEXT,
      estimated_first_prize_hkd REAL,
      jackpot_hkd REAL,
      is_snowball INTEGER NOT NULL CHECK (is_snowball IN (0, 1)),
      snowball_code TEXT,
      snowball_name TEXT
    ) STRICT;

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) STRICT;
  `);

  const getMeta = db.prepare("SELECT value FROM meta WHERE key = ?");
  const setMeta = db.prepare("INSERT INTO meta VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const getDate = db.prepare("SELECT draw_date FROM draws ORDER BY draw_date DESC LIMIT 1");
  const putDraw = db.prepare(`
    INSERT INTO draws VALUES (
      @id, @drawNo, @drawDate, @numbers, @specialNumber, @turnoverHkd,
      @prizes, @isSnowball, @snowballCode, @snowballName
    )
    ON CONFLICT (id) DO UPDATE SET
      draw_no = excluded.draw_no,
      draw_date = excluded.draw_date,
      numbers = excluded.numbers,
      special_number = excluded.special_number,
      turnover_hkd = coalesce(excluded.turnover_hkd, draws.turnover_hkd),
      prizes = excluded.prizes,
      is_snowball = excluded.is_snowball,
      snowball_code = excluded.snowball_code,
      snowball_name = excluded.snowball_name
  `);
  const putScheduledDraw = db.prepare(`
    INSERT INTO schedule VALUES (
      @id, @drawNo, @drawDate, @drawAt, @drawTimeSource, @salesCloseAt,
      @estimatedFirstPrizeHkd, @jackpotHkd, @isSnowball, @snowballCode, @snowballName
    )
  `);
  const getPrizes = db.prepare("SELECT prizes FROM draws WHERE id = ?");
  const clearSchedule = db.prepare("DELETE FROM schedule");

  function lastScrapeAt() {
    return (getMeta.get("last_scrape_at") as { value: string } | undefined)?.value ?? null;
  }

  function save(snapshot: MarkSixSnapshot) {
    for (const draw of snapshot.draws) {
      const existing = getPrizes.get(draw.id) as { prizes: string } | undefined;
      const previous = existing ? JSON.parse(existing.prizes) as Draw["prizes"] : [];
      const prizes = draw.prizes.map((prize) => {
        const older = previous.find(({ tier }) => tier === prize.tier);
        return {
          tier: prize.tier,
          unitPrizeHkd: prize.unitPrizeHkd ?? older?.unitPrizeHkd ?? null,
          winningUnits: prize.winningUnits ?? older?.winningUnits ?? null,
        };
      });
      putDraw.run({
        ...draw,
        isSnowball: Number(draw.isSnowball),
        numbers: JSON.stringify(draw.numbers),
        prizes: JSON.stringify(prizes),
      });
    }
    clearSchedule.run();
    for (const draw of snapshot.schedule) putScheduledDraw.run({ ...draw, isSnowball: Number(draw.isSnowball) });
    setMeta.run("source", snapshot.meta.source);
    setMeta.run("last_scrape_at", snapshot.meta.lastScrapeAt);
  }

  db.transaction(() => {
    if (existsSync(snapshotPath)) {
      const seed = JSON.parse(readFileSync(snapshotPath, "utf8")) as MarkSixSnapshot;
      const current = lastScrapeAt();
      if (!current || Date.parse(seed.meta.lastScrapeAt) > Date.parse(current)) save(seed);
    }
  }).immediate();

  function saveIfCurrent(snapshot: MarkSixSnapshot, previousScrapeAt: string | null) {
    return db.transaction(() => {
      if (lastScrapeAt() !== previousScrapeAt) return false;
      save(snapshot);
      return true;
    }).immediate();
  }

  function exportSnapshot() {
    // Serialize publishers so a concurrent sync cannot replace newer exported data.
    return db.transaction(() => {
      const lastScrape = lastScrapeAt();
      if (!lastScrape) throw new Error("No successful Mark Six scrape to export");
      const source = (getMeta.get("source") as { value: string }).value;
      type DrawRow = Omit<Draw, "numbers" | "prizes" | "isSnowball"> & {
        numbers: string;
        prizes: string;
        isSnowball: number;
      };
      const draws = (db.prepare(`
        SELECT id, draw_no AS drawNo, draw_date AS drawDate, numbers,
          special_number AS specialNumber, turnover_hkd AS turnoverHkd, prizes,
          is_snowball AS isSnowball, snowball_code AS snowballCode, snowball_name AS snowballName
        FROM draws ORDER BY draw_date DESC, id DESC
      `).all() as DrawRow[]).map((row): Draw => ({
        ...row,
        isSnowball: Boolean(row.isSnowball),
        numbers: JSON.parse(row.numbers),
        prizes: JSON.parse(row.prizes),
      }));
      type ScheduleRow = Omit<ScheduledDraw, "isSnowball"> & { isSnowball: number };
      const schedule = (db.prepare(`
        SELECT id, draw_no AS drawNo, draw_date AS drawDate, draw_at AS drawAt,
          draw_time_source AS drawTimeSource, sales_close_at AS salesCloseAt,
          estimated_first_prize_hkd AS estimatedFirstPrizeHkd, jackpot_hkd AS jackpotHkd,
          is_snowball AS isSnowball, snowball_code AS snowballCode, snowball_name AS snowballName
        FROM schedule ORDER BY draw_at, id
      `).all() as ScheduleRow[]).map((row): ScheduledDraw => ({ ...row, isSnowball: Boolean(row.isSnowball) }));
      const meta = { lastScrapeAt: lastScrape, source };
      const snapshot = [
        "{",
        `  "meta": ${JSON.stringify(meta)},`,
        '  "draws": [',
        draws.map((draw) => `    ${JSON.stringify(draw)}`).join(",\n"),
        "  ],",
        '  "schedule": [',
        schedule.map((draw) => `    ${JSON.stringify(draw)}`).join(",\n"),
        "  ]",
        "}",
        "",
      ].join("\n");
      const tempPath = `${snapshotPath}.${randomUUID()}.tmp`;
      try {
        writeFileSync(tempPath, snapshot);
        renameSync(tempPath, snapshotPath);
      } finally {
        rmSync(tempPath, { force: true });
      }
      return { drawCount: draws.length, scheduleCount: schedule.length, lastScrapeAt: lastScrape };
    }).immediate();
  }

  return {
    close: () => db.close(),
    lastScrapeAt,
    latestDrawDate: () => (getDate.get() as { draw_date: string } | undefined)?.draw_date ?? null,
    saveIfCurrent,
    exportSnapshot,
  };
}
