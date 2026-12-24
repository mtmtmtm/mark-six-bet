import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import Database from "libsql";
import type { Draw, ScheduledDraw } from "../lib/mark-six/types";
import {
  estimateCutoffMs,
  hasPublishedEstimate,
  isBeforeEstimateCutoff,
  openDatabase,
  type SnapshotFile,
} from "./database";

const SOURCE = "https://info.cld.hkjc.com/graphql/base/";

function makeDraw(overrides: Partial<Draw> = {}): Draw {
  return {
    id: "2026-135",
    drawNo: "26/135",
    drawDate: "2026-12-22",
    numbers: [2, 19, 25, 29, 33, 42],
    specialNumber: 15,
    turnoverHkd: 50_170_113,
    prizes: [
      { tier: 1, unitPrizeHkd: 6_582_660, winningUnits: 1.5 },
      { tier: 2, unitPrizeHkd: 559_420, winningUnits: 3.5 },
      { tier: 3, unitPrizeHkd: 75_670, winningUnits: 69 },
      { tier: 4, unitPrizeHkd: 9_600, winningUnits: 193 },
      { tier: 5, unitPrizeHkd: 640, winningUnits: 3_429.4 },
      { tier: 6, unitPrizeHkd: 320, winningUnits: 4_778.4 },
      { tier: 7, unitPrizeHkd: 40, winningUnits: 72_094.2 },
    ],
    isSnowball: false,
    snowballCode: null,
    snowballName: null,
    ...overrides,
  };
}

function makeScheduledDraw(overrides: Partial<ScheduledDraw> = {}): ScheduledDraw {
  return {
    id: "2026-136",
    drawNo: "26/136",
    drawDate: "2026-12-24",
    drawAt: "2026-12-24T21:30:00+08:00",
    drawTimeSource: "usual-time",
    salesCloseAt: "2026-12-24T21:15:00+08:00",
    estimatedFirstPrizeHkd: 8_000_000,
    jackpotHkd: 0,
    isSnowball: false,
    snowballCode: null,
    snowballName: null,
    ...overrides,
  };
}

function withTempDir(run: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "mark-six-db-test-"));
  try {
    run(dir);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    } catch {
      // On Windows, libsql may hold the SQLite file handle until native GC/exit.
    }
  }
}

function readSnapshot(path: string): SnapshotFile {
  return JSON.parse(readFileSync(path, "utf8")) as SnapshotFile;
}

describe("pre-draw estimate cutoff helpers", () => {
  it("uses salesCloseAt when present and falls back to drawAt when missing", () => {
    const withClose = makeScheduledDraw();
    assert.equal(estimateCutoffMs(withClose), Date.parse("2026-12-24T21:15:00+08:00"));
    assert.equal(isBeforeEstimateCutoff(withClose, "2026-12-24T13:14:59.999Z"), true);
    assert.equal(isBeforeEstimateCutoff(withClose, "2026-12-24T13:15:00.000Z"), false);
    assert.equal(isBeforeEstimateCutoff(withClose, "2026-12-24T13:20:00.000Z"), false);

    const withoutClose = makeScheduledDraw({ salesCloseAt: null });
    assert.equal(estimateCutoffMs(withoutClose), Date.parse("2026-12-24T21:30:00+08:00"));
    assert.equal(isBeforeEstimateCutoff(withoutClose, "2026-12-24T13:29:59.000Z"), true);
    assert.equal(isBeforeEstimateCutoff(withoutClose, "2026-12-24T13:30:00.000Z"), false);
  });

  it("recognizes published first-prize or jackpot figures and ignores empty placeholders", () => {
    assert.equal(hasPublishedEstimate({ estimatedFirstPrizeHkd: 8_000_000, jackpotHkd: 0 }), true);
    assert.equal(hasPublishedEstimate({ estimatedFirstPrizeHkd: null, jackpotHkd: 50_000_000 }), true);
    assert.equal(hasPublishedEstimate({ estimatedFirstPrizeHkd: null, jackpotHkd: 0 }), false);
    assert.equal(hasPublishedEstimate({ estimatedFirstPrizeHkd: null, jackpotHkd: null }), false);
  });
});

describe("pre-draw estimate archiving and settlement", () => {
  it("keeps the last pre-close estimate, attaches it when settled, and omits the key for older draws", () => {
    withTempDir((dir) => {
      const dbPath = join(dir, "mark-six.sqlite");
      const snapshotPath = join(dir, "mark-six.json");
      const oldDraw = makeDraw();
      const db = openDatabase({ dbPath, snapshotPath });
      try {
        // First pre-close sync (10:23 HKT = 02:23Z)
        const firstScrape = "2026-12-24T02:23:00.000Z";
        assert.equal(db.saveIfCurrent({
          meta: { lastScrapeAt: firstScrape, source: SOURCE },
          draws: [oldDraw],
          schedule: [makeScheduledDraw({ estimatedFirstPrizeHkd: 8_000_000, jackpotHkd: 0 })],
        }, null), true);

        // Later pre-close sync (20:19 HKT = 12:19Z) with updated estimate should win
        const secondScrape = "2026-12-24T12:19:00.000Z";
        assert.equal(db.saveIfCurrent({
          meta: { lastScrapeAt: secondScrape, source: SOURCE },
          draws: [oldDraw],
          schedule: [makeScheduledDraw({ estimatedFirstPrizeHkd: 12_000_000, jackpotHkd: 4_000_000 })],
        }, firstScrape), true);

        // Late sync after sales closed (21:20 HKT = 13:20Z) must NOT overwrite the archived estimate
        const lateScrape = "2026-12-24T13:20:00.000Z";
        assert.equal(db.saveIfCurrent({
          meta: { lastScrapeAt: lateScrape, source: SOURCE },
          draws: [oldDraw],
          schedule: [makeScheduledDraw({ estimatedFirstPrizeHkd: 15_000_000, jackpotHkd: 6_000_000 })],
        }, secondScrape), true);

        // Draw 2026-136 settles (22:47 HKT = 14:47Z)
        const settledDraw = makeDraw({ id: "2026-136", drawNo: "26/136", drawDate: "2026-12-24" });
        const settleScrape = "2026-12-24T14:47:00.000Z";
        assert.equal(db.saveIfCurrent({
          meta: { lastScrapeAt: settleScrape, source: SOURCE },
          draws: [settledDraw],
          schedule: [],
        }, lateScrape), true);

        db.exportSnapshot();
      } finally {
        db.close();
      }

      const exported = readSnapshot(snapshotPath);
      const settled = exported.draws.find((draw) => draw.id === "2026-136");
      const older = exported.draws.find((draw) => draw.id === "2026-135");
      assert.ok(settled);
      assert.ok(older);
      assert.deepEqual(settled.preDrawEstimate, {
        estimatedFirstPrizeHkd: 12_000_000,
        jackpotHkd: 4_000_000,
        capturedAt: "2026-12-24T12:19:00.000Z",
      });
      assert.equal(Object.prototype.hasOwnProperty.call(older, "preDrawEstimate"), false);
      assert.equal(exported.pendingPreDrawEstimates, undefined);
    });
  });

  it("rejects post-close captures when no pre-close estimate was ever captured", () => {
    withTempDir((dir) => {
      const dbPath = join(dir, "mark-six.sqlite");
      const snapshotPath = join(dir, "mark-six.json");
      const db = openDatabase({ dbPath, snapshotPath });
      try {
        // Captured exactly at salesCloseAt (21:15 HKT = 13:15Z) — not before sales closed
        const atClose = "2026-12-24T13:15:00.000Z";
        db.saveIfCurrent({
          meta: { lastScrapeAt: atClose, source: SOURCE },
          draws: [],
          schedule: [makeScheduledDraw({ estimatedFirstPrizeHkd: 8_000_000, jackpotHkd: 0 })],
        }, null);

        // Missing salesCloseAt captured after drawAt (21:35 HKT = 13:35Z)
        const afterDraw = "2026-12-24T13:35:00.000Z";
        db.saveIfCurrent({
          meta: { lastScrapeAt: afterDraw, source: SOURCE },
          draws: [],
          schedule: [makeScheduledDraw({ id: "2026-137", drawNo: "26/137", salesCloseAt: null })],
        }, atClose);

        // Both settle
        db.saveIfCurrent({
          meta: { lastScrapeAt: "2026-12-24T14:47:00.000Z", source: SOURCE },
          draws: [
            makeDraw({ id: "2026-136", drawNo: "26/136", drawDate: "2026-12-24" }),
            makeDraw({ id: "2026-137", drawNo: "26/137", drawDate: "2026-12-24" }),
          ],
          schedule: [],
        }, afterDraw);

        db.exportSnapshot();
      } finally {
        db.close();
      }

      const exported = readSnapshot(snapshotPath);
      for (const draw of exported.draws) {
        assert.equal(Object.prototype.hasOwnProperty.call(draw, "preDrawEstimate"), false);
      }
      assert.equal(exported.pendingPreDrawEstimates, undefined);
    });
  });

  it("falls back to drawAt when salesCloseAt is null", () => {
    withTempDir((dir) => {
      const dbPath = join(dir, "mark-six.sqlite");
      const snapshotPath = join(dir, "mark-six.json");
      const db = openDatabase({ dbPath, snapshotPath });
      try {
        // 21:20 HKT is after typical 21:15 close, but salesCloseAt is missing so drawAt (21:30 HKT) applies
        const beforeDraw = "2026-12-24T13:20:00.000Z";
        db.saveIfCurrent({
          meta: { lastScrapeAt: beforeDraw, source: SOURCE },
          draws: [],
          schedule: [makeScheduledDraw({ salesCloseAt: null, estimatedFirstPrizeHkd: 9_000_000, jackpotHkd: 1_000_000 })],
        }, null);

        db.saveIfCurrent({
          meta: { lastScrapeAt: "2026-12-24T14:47:00.000Z", source: SOURCE },
          draws: [makeDraw({ id: "2026-136", drawNo: "26/136", drawDate: "2026-12-24" })],
          schedule: [],
        }, beforeDraw);

        db.exportSnapshot();
      } finally {
        db.close();
      }

      const exported = readSnapshot(snapshotPath);
      assert.deepEqual(exported.draws[0]?.preDrawEstimate, {
        estimatedFirstPrizeHkd: 9_000_000,
        jackpotHkd: 1_000_000,
        capturedAt: "2026-12-24T13:20:00.000Z",
      });
    });
  });
});

describe("JSON -> fresh SQLite -> JSON round trips", () => {
  it("preserves an estimate when the draw is still in schedule in committed JSON and already settled on the next fresh sync", () => {
    withTempDir((dir) => {
      const snapshotPath = join(dir, "mark-six.json");
      // Simulates the current committed JSON format (no pendingPreDrawEstimates key yet)
      const committedJson: SnapshotFile = {
        meta: { lastScrapeAt: "2026-12-23T07:59:12.301Z", source: SOURCE },
        draws: [makeDraw()],
        schedule: [makeScheduledDraw({ estimatedFirstPrizeHkd: 8_000_000, jackpotHkd: 0 })],
      };
      writeFileSync(snapshotPath, `${JSON.stringify(committedJson, null, 2)}\n`);

      // Fresh SQLite file (as in CI)
      const freshDbPath = join(dir, "fresh-1.sqlite");
      const db = openDatabase({ dbPath: freshDbPath, snapshotPath });
      try {
        const previous = db.lastScrapeAt();
        assert.equal(previous, "2026-12-23T07:59:12.301Z");
        // Next sync arrives after 2026-136 has already settled
        db.saveIfCurrent({
          meta: { lastScrapeAt: "2026-12-24T14:47:00.000Z", source: SOURCE },
          draws: [makeDraw({ id: "2026-136", drawNo: "26/136", drawDate: "2026-12-24" })],
          schedule: [makeScheduledDraw({
            id: "2026-137",
            drawNo: "26/137",
            drawDate: "2026-12-26",
            drawAt: "2026-12-26T21:30:00+08:00",
            salesCloseAt: "2026-12-26T21:15:00+08:00",
            estimatedFirstPrizeHkd: 14_000_000,
            jackpotHkd: 8_000_000,
          })],
        }, previous);
        db.exportSnapshot();
      } finally {
        db.close();
      }

      // Second fresh SQLite round trip confirms Draw.preDrawEstimate survives JSON -> SQLite -> JSON
      const freshDbPath2 = join(dir, "fresh-2.sqlite");
      const db2 = openDatabase({ dbPath: freshDbPath2, snapshotPath });
      try {
        db2.exportSnapshot();
      } finally {
        db2.close();
      }

      const finalSnapshot = readSnapshot(snapshotPath);
      const settled136 = finalSnapshot.draws.find((draw) => draw.id === "2026-136");
      const old135 = finalSnapshot.draws.find((draw) => draw.id === "2026-135");
      assert.deepEqual(settled136?.preDrawEstimate, {
        estimatedFirstPrizeHkd: 8_000_000,
        jackpotHkd: 0,
        capturedAt: "2026-12-23T07:59:12.301Z",
      });
      assert.equal(Object.prototype.hasOwnProperty.call(old135, "preDrawEstimate"), false);
      assert.deepEqual(finalSnapshot.pendingPreDrawEstimates, {
        "2026-137": {
          estimatedFirstPrizeHkd: 14_000_000,
          jackpotHkd: 8_000_000,
          capturedAt: "2026-12-24T14:47:00.000Z",
        },
      });
    });
  });

  it("survives an intermediate post-close or post-draw sync on fresh SQLite before results publish", () => {
    withTempDir((dir) => {
      const snapshotPath = join(dir, "mark-six.json");

      // Sync 1 (20:19 HKT, before 21:15 sales close)
      const db1 = openDatabase({ dbPath: join(dir, "ci-1.sqlite"), snapshotPath });
      try {
        db1.saveIfCurrent({
          meta: { lastScrapeAt: "2026-12-24T12:19:00.000Z", source: SOURCE },
          draws: [makeDraw()],
          schedule: [makeScheduledDraw({ estimatedFirstPrizeHkd: 18_000_000, jackpotHkd: 10_000_000 })],
        }, null);
        db1.exportSnapshot();
      } finally {
        db1.close();
      }

      // Sync 2 (21:35 HKT, after drawAt so schedule is empty, before results are posted)
      const db2 = openDatabase({ dbPath: join(dir, "ci-2.sqlite"), snapshotPath });
      try {
        db2.saveIfCurrent({
          meta: { lastScrapeAt: "2026-12-24T13:35:00.000Z", source: SOURCE },
          draws: [],
          schedule: [],
        }, db2.lastScrapeAt());
        db2.exportSnapshot();
      } finally {
        db2.close();
      }

      // Sync 3 (22:47 HKT, fresh SQLite, draw 2026-136 has settled)
      const db3 = openDatabase({ dbPath: join(dir, "ci-3.sqlite"), snapshotPath });
      try {
        db3.saveIfCurrent({
          meta: { lastScrapeAt: "2026-12-24T14:47:00.000Z", source: SOURCE },
          draws: [makeDraw({ id: "2026-136", drawNo: "26/136", drawDate: "2026-12-24" })],
          schedule: [],
        }, db3.lastScrapeAt());
        db3.exportSnapshot();
      } finally {
        db3.close();
      }

      const finalSnapshot = readSnapshot(snapshotPath);
      const settled136 = finalSnapshot.draws.find((draw) => draw.id === "2026-136");
      assert.deepEqual(settled136?.preDrawEstimate, {
        estimatedFirstPrizeHkd: 18_000_000,
        jackpotHkd: 10_000_000,
        capturedAt: "2026-12-24T12:19:00.000Z",
      });
      assert.equal(finalSnapshot.pendingPreDrawEstimates, undefined);
    });
  });
});

describe("existing local SQLite migration", () => {
  it("migrates a legacy SQLite database without losing rows and backfills valid scheduled estimates", () => {
    withTempDir((dir) => {
      const dbPath = join(dir, "mark-six.sqlite");
      const snapshotPath = join(dir, "mark-six.json");
      const legacyDraw = makeDraw();
      const legacyScheduled = makeScheduledDraw({ estimatedFirstPrizeHkd: 25_000_000, jackpotHkd: 18_000_000 });

      // Build a legacy SQLite file with the original 3-table schema (no pre_draw_estimates)
      const legacyDb = new Database(dbPath);
      legacyDb.exec(`
        CREATE TABLE draws (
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
        CREATE TABLE schedule (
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
        CREATE TABLE meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        ) STRICT;
      `);
      legacyDb.prepare("INSERT INTO draws VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        legacyDraw.id,
        legacyDraw.drawNo,
        legacyDraw.drawDate,
        JSON.stringify(legacyDraw.numbers),
        legacyDraw.specialNumber,
        legacyDraw.turnoverHkd,
        JSON.stringify(legacyDraw.prizes),
        0,
        null,
        null,
      );
      legacyDb.prepare("INSERT INTO schedule VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        legacyScheduled.id,
        legacyScheduled.drawNo,
        legacyScheduled.drawDate,
        legacyScheduled.drawAt,
        legacyScheduled.drawTimeSource,
        legacyScheduled.salesCloseAt,
        legacyScheduled.estimatedFirstPrizeHkd,
        legacyScheduled.jackpotHkd,
        0,
        null,
        null,
      );
      legacyDb.prepare("INSERT INTO meta VALUES (?, ?)").run("source", SOURCE);
      legacyDb.prepare("INSERT INTO meta VALUES (?, ?)").run("last_scrape_at", "2026-12-24T10:00:00.000Z");
      legacyDb.close();

      // Open with the upgraded database module and settle 2026-136
      const migrated = openDatabase({ dbPath, snapshotPath });
      try {
        assert.equal(migrated.latestDrawDate(), "2026-12-22");
        assert.equal(migrated.lastScrapeAt(), "2026-12-24T10:00:00.000Z");

        migrated.saveIfCurrent({
          meta: { lastScrapeAt: "2026-12-24T14:47:00.000Z", source: SOURCE },
          draws: [makeDraw({ id: "2026-136", drawNo: "26/136", drawDate: "2026-12-24" })],
          schedule: [],
        }, "2026-12-24T10:00:00.000Z");

        migrated.exportSnapshot();
      } finally {
        migrated.close();
      }

      const exported = readSnapshot(snapshotPath);
      assert.equal(exported.draws.length, 2);
      const preserved = exported.draws.find((draw) => draw.id === "2026-135");
      const settled = exported.draws.find((draw) => draw.id === "2026-136");
      assert.ok(preserved);
      assert.equal(Object.prototype.hasOwnProperty.call(preserved, "preDrawEstimate"), false);
      assert.deepEqual(settled?.preDrawEstimate, {
        estimatedFirstPrizeHkd: 25_000_000,
        jackpotHkd: 18_000_000,
        capturedAt: "2026-12-24T10:00:00.000Z",
      });
    });
  });

  it("does not backfill late schedule entries during legacy SQLite migration", () => {
    withTempDir((dir) => {
      const dbPath = join(dir, "mark-six.sqlite");
      const snapshotPath = join(dir, "mark-six.json");
      const legacyScheduled = makeScheduledDraw({ estimatedFirstPrizeHkd: 25_000_000, jackpotHkd: 18_000_000 });

      const legacyDb = new Database(dbPath);
      legacyDb.exec(`
        CREATE TABLE draws (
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
        CREATE TABLE schedule (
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
        CREATE TABLE meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        ) STRICT;
      `);
      legacyDb.prepare("INSERT INTO schedule VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        legacyScheduled.id,
        legacyScheduled.drawNo,
        legacyScheduled.drawDate,
        legacyScheduled.drawAt,
        legacyScheduled.drawTimeSource,
        legacyScheduled.salesCloseAt,
        legacyScheduled.estimatedFirstPrizeHkd,
        legacyScheduled.jackpotHkd,
        0,
        null,
        null,
      );
      legacyDb.prepare("INSERT INTO meta VALUES (?, ?)").run("source", SOURCE);
      // 21:20 HKT = 13:20Z, after 21:15 HKT sales close
      legacyDb.prepare("INSERT INTO meta VALUES (?, ?)").run("last_scrape_at", "2026-12-24T13:20:00.000Z");
      legacyDb.close();

      const migrated = openDatabase({ dbPath, snapshotPath });
      try {
        migrated.saveIfCurrent({
          meta: { lastScrapeAt: "2026-12-24T14:47:00.000Z", source: SOURCE },
          draws: [makeDraw({ id: "2026-136", drawNo: "26/136", drawDate: "2026-12-24" })],
          schedule: [],
        }, "2026-12-24T13:20:00.000Z");
        migrated.exportSnapshot();
      } finally {
        migrated.close();
      }

      const exported = readSnapshot(snapshotPath);
      assert.equal(Object.prototype.hasOwnProperty.call(exported.draws[0], "preDrawEstimate"), false);
    });
  });

  it("preserves existing historical draw lines byte-for-byte when round-tripping a copy of data/mark-six.json", () => {
    withTempDir((dir) => {
      const committedPath = join(process.cwd(), "data", "mark-six.json");
      const tempSnapshotPath = join(dir, "mark-six.json");
      const originalRaw = readFileSync(committedPath, "utf8");
      writeFileSync(tempSnapshotPath, originalRaw);

      const db = openDatabase({ dbPath: join(dir, "mark-six.sqlite"), snapshotPath: tempSnapshotPath });
      try {
        db.exportSnapshot();
      } finally {
        db.close();
      }

      const original = JSON.parse(originalRaw) as SnapshotFile;
      const roundTripped = readSnapshot(tempSnapshotPath);
      assert.equal(roundTripped.draws.length, original.draws.length);
      for (let i = 0; i < original.draws.length; i++) {
        assert.equal(JSON.stringify(roundTripped.draws[i]), JSON.stringify(original.draws[i]));
        assert.equal(Object.prototype.hasOwnProperty.call(roundTripped.draws[i], "preDrawEstimate"), false);
      }
      assert.deepEqual(roundTripped.schedule, original.schedule);
    });
  });
});
