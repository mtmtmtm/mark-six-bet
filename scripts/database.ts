import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "libsql";
import type { Draw, MarkSixSnapshot, PreDrawEstimate, ScheduledDraw } from "../lib/mark-six/types";

export interface SnapshotFile extends MarkSixSnapshot {
  /** Pre-draw estimates archived for draws that have not settled into `draws` yet. */
  pendingPreDrawEstimates?: Record<string, PreDrawEstimate>;
}

export interface DatabaseOptions {
  dbPath?: string;
  snapshotPath?: string;
}

export function estimateCutoffMs(draw: Pick<ScheduledDraw, "salesCloseAt" | "drawAt">): number | null {
  if (draw.salesCloseAt) {
    const closeMs = Date.parse(draw.salesCloseAt);
    if (Number.isFinite(closeMs)) return closeMs;
  }
  const drawMs = Date.parse(draw.drawAt);
  return Number.isFinite(drawMs) ? drawMs : null;
}

export function hasPublishedEstimate(estimate: {
  estimatedFirstPrizeHkd: number | null;
  jackpotHkd: number | null;
}): boolean {
  return (estimate.estimatedFirstPrizeHkd !== null && estimate.estimatedFirstPrizeHkd > 0) ||
    (estimate.jackpotHkd !== null && estimate.jackpotHkd > 0);
}

export function isBeforeEstimateCutoff(
  draw: Pick<ScheduledDraw, "salesCloseAt" | "drawAt">,
  capturedAt: string,
): boolean {
  const capturedMs = Date.parse(capturedAt);
  const cutoffMs = estimateCutoffMs(draw);
  return Number.isFinite(capturedMs) && cutoffMs !== null && capturedMs < cutoffMs;
}

export function openDatabase(options: DatabaseOptions = {}) {
  const dbPath = options.dbPath ?? join(process.cwd(), "data", "mark-six.sqlite");
  const snapshotPath = options.snapshotPath ?? join(process.cwd(), "data", "mark-six.json");
  const db = new Database(dbPath);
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

    CREATE TABLE IF NOT EXISTS pre_draw_estimates (
      draw_id TEXT PRIMARY KEY,
      estimated_first_prize_hkd REAL,
      jackpot_hkd REAL,
      captured_at TEXT NOT NULL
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
  const getSchedule = db.prepare(`
    SELECT id, draw_no AS drawNo, draw_date AS drawDate, draw_at AS drawAt,
      draw_time_source AS drawTimeSource, sales_close_at AS salesCloseAt,
      estimated_first_prize_hkd AS estimatedFirstPrizeHkd, jackpot_hkd AS jackpotHkd,
      is_snowball AS isSnowball, snowball_code AS snowballCode, snowball_name AS snowballName
    FROM schedule ORDER BY draw_at, id
  `);
  const getPreDrawEstimate = db.prepare("SELECT captured_at AS capturedAt FROM pre_draw_estimates WHERE draw_id = ?");
  const putPreDrawEstimate = db.prepare(`
    INSERT INTO pre_draw_estimates (draw_id, estimated_first_prize_hkd, jackpot_hkd, captured_at)
    VALUES (@drawId, @estimatedFirstPrizeHkd, @jackpotHkd, @capturedAt)
    ON CONFLICT (draw_id) DO UPDATE SET
      estimated_first_prize_hkd = excluded.estimated_first_prize_hkd,
      jackpot_hkd = excluded.jackpot_hkd,
      captured_at = excluded.captured_at
  `);

  function lastScrapeAt() {
    return (getMeta.get("last_scrape_at") as { value: string } | undefined)?.value ?? null;
  }

  function upsertPreDrawEstimate(drawId: string, estimate: PreDrawEstimate) {
    const capturedMs = Date.parse(estimate.capturedAt);
    if (!Number.isFinite(capturedMs) || !hasPublishedEstimate(estimate)) return;
    const existing = getPreDrawEstimate.get(drawId) as { capturedAt: string } | undefined;
    if (existing) {
      const existingMs = Date.parse(existing.capturedAt);
      if (Number.isFinite(existingMs) && capturedMs <= existingMs) return;
    }
    putPreDrawEstimate.run({
      drawId,
      estimatedFirstPrizeHkd: estimate.estimatedFirstPrizeHkd,
      jackpotHkd: estimate.jackpotHkd,
      capturedAt: estimate.capturedAt,
    });
  }

  function archiveScheduledEstimate(
    draw: Pick<ScheduledDraw, "id" | "drawAt" | "salesCloseAt" | "estimatedFirstPrizeHkd" | "jackpotHkd">,
    capturedAt: string,
  ) {
    if (!isBeforeEstimateCutoff(draw, capturedAt)) return;
    upsertPreDrawEstimate(draw.id, {
      estimatedFirstPrizeHkd: draw.estimatedFirstPrizeHkd,
      jackpotHkd: draw.jackpotHkd,
      capturedAt,
    });
  }

  function archiveEstimatesFromSnapshot(snapshot: SnapshotFile) {
    for (const draw of snapshot.draws) {
      if (draw.preDrawEstimate) upsertPreDrawEstimate(draw.id, draw.preDrawEstimate);
    }
    const scheduleById = new Map(snapshot.schedule.map((draw) => [draw.id, draw]));
    if (snapshot.pendingPreDrawEstimates) {
      for (const [drawId, estimate] of Object.entries(snapshot.pendingPreDrawEstimates)) {
        const scheduled = scheduleById.get(drawId);
        if (scheduled && !isBeforeEstimateCutoff(scheduled, estimate.capturedAt)) continue;
        upsertPreDrawEstimate(drawId, estimate);
      }
    }
    for (const draw of snapshot.schedule) {
      archiveScheduledEstimate(draw, snapshot.meta.lastScrapeAt);
    }
  }

  function save(snapshot: SnapshotFile) {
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
        id: draw.id,
        drawNo: draw.drawNo,
        drawDate: draw.drawDate,
        numbers: JSON.stringify(draw.numbers),
        specialNumber: draw.specialNumber,
        turnoverHkd: draw.turnoverHkd,
        prizes: JSON.stringify(prizes),
        isSnowball: Number(draw.isSnowball),
        snowballCode: draw.snowballCode,
        snowballName: draw.snowballName,
      });
    }
    clearSchedule.run();
    for (const draw of snapshot.schedule) putScheduledDraw.run({ ...draw, isSnowball: Number(draw.isSnowball) });
    archiveEstimatesFromSnapshot(snapshot);
    setMeta.run("source", snapshot.meta.source);
    setMeta.run("last_scrape_at", snapshot.meta.lastScrapeAt);
  }

  type ScheduleRow = Omit<ScheduledDraw, "isSnowball"> & { isSnowball: number };

  db.transaction(() => {
    // Migrate existing local SQLite databases without losing rows: backfill pre-close
    // estimates from any scheduled draws already stored in SQLite.
    const existingScrape = lastScrapeAt();
    if (existingScrape) {
      for (const row of getSchedule.all() as ScheduleRow[]) {
        archiveScheduledEstimate(row, existingScrape);
      }
    }

    if (existsSync(snapshotPath)) {
      const seed = JSON.parse(readFileSync(snapshotPath, "utf8")) as SnapshotFile;
      const current = lastScrapeAt();
      if (!current || Date.parse(seed.meta.lastScrapeAt) > Date.parse(current)) {
        save(seed);
      } else {
        archiveEstimatesFromSnapshot(seed);
      }
    }
  }).immediate();

  function saveIfCurrent(snapshot: SnapshotFile, previousScrapeAt: string | null) {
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
      type DrawRow = Omit<Draw, "numbers" | "prizes" | "isSnowball" | "preDrawEstimate"> & {
        numbers: string;
        prizes: string;
        isSnowball: number;
        preDrawEstimatedFirstPrizeHkd: number | null;
        preDrawJackpotHkd: number | null;
        preDrawCapturedAt: string | null;
      };
      const draws = (db.prepare(`
        SELECT d.id, d.draw_no AS drawNo, d.draw_date AS drawDate, d.numbers,
          d.special_number AS specialNumber, d.turnover_hkd AS turnoverHkd, d.prizes,
          d.is_snowball AS isSnowball, d.snowball_code AS snowballCode, d.snowball_name AS snowballName,
          e.estimated_first_prize_hkd AS preDrawEstimatedFirstPrizeHkd,
          e.jackpot_hkd AS preDrawJackpotHkd,
          e.captured_at AS preDrawCapturedAt
        FROM draws d
        LEFT JOIN pre_draw_estimates e ON e.draw_id = d.id
        ORDER BY d.draw_date DESC, d.id DESC
      `).all() as DrawRow[]).map(({
        preDrawEstimatedFirstPrizeHkd,
        preDrawJackpotHkd,
        preDrawCapturedAt,
        ...row
      }): Draw => {
        const draw: Draw = {
          ...row,
          isSnowball: Boolean(row.isSnowball),
          numbers: JSON.parse(row.numbers),
          prizes: JSON.parse(row.prizes),
        };
        if (preDrawCapturedAt !== null) {
          draw.preDrawEstimate = {
            estimatedFirstPrizeHkd: preDrawEstimatedFirstPrizeHkd,
            jackpotHkd: preDrawJackpotHkd,
            capturedAt: preDrawCapturedAt,
          };
        }
        return draw;
      });
      const schedule = (getSchedule.all() as ScheduleRow[]).map((row): ScheduledDraw => ({
        ...row,
        isSnowball: Boolean(row.isSnowball),
      }));
      type PendingRow = PreDrawEstimate & { drawId: string };
      const pendingRows = db.prepare(`
        SELECT e.draw_id AS drawId, e.estimated_first_prize_hkd AS estimatedFirstPrizeHkd,
          e.jackpot_hkd AS jackpotHkd, e.captured_at AS capturedAt
        FROM pre_draw_estimates e
        LEFT JOIN draws d ON d.id = e.draw_id
        WHERE d.id IS NULL
        ORDER BY e.draw_id
      `).all() as PendingRow[];
      const meta = { lastScrapeAt: lastScrape, source };
      const lines = [
        "{",
        `  "meta": ${JSON.stringify(meta)},`,
        '  "draws": [',
        draws.map((draw) => `    ${JSON.stringify(draw)}`).join(",\n"),
        "  ],",
        '  "schedule": [',
        schedule.map((draw) => `    ${JSON.stringify(draw)}`).join(",\n"),
        pendingRows.length ? "  ]," : "  ]",
      ];
      if (pendingRows.length) {
        lines.push('  "pendingPreDrawEstimates": {');
        lines.push(pendingRows.map(({ drawId, estimatedFirstPrizeHkd, jackpotHkd, capturedAt }) => (
          `    ${JSON.stringify(drawId)}: ${JSON.stringify({ estimatedFirstPrizeHkd, jackpotHkd, capturedAt })}`
        )).join(",\n"));
        lines.push("  }");
      }
      lines.push("}", "");
      const snapshot = lines.join("\n");
      const tempPath = `${snapshotPath}.${randomUUID()}.tmp`;
      try {
        writeFileSync(tempPath, snapshot);
        renameSync(tempPath, snapshotPath);
      } finally {
        rmSync(tempPath, { force: true });
      }
      const archivedDrawCount = draws.filter((draw) => draw.preDrawEstimate != null).length;
      return {
        drawCount: draws.length,
        scheduleCount: schedule.length,
        archivedEstimateCount: archivedDrawCount + pendingRows.length,
        lastScrapeAt: lastScrape,
      };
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
