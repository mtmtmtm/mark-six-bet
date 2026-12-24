import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { Draw, ScheduledDraw } from "../lib/mark-six/types";
import type { SnapshotFile } from "./database";
import { shouldCommitSnapshot } from "./snapshot-diff";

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

function makeSnapshot(overrides: Partial<SnapshotFile> = {}): SnapshotFile {
  return {
    meta: { lastScrapeAt: "2026-12-24T02:23:00.000Z", source: SOURCE },
    draws: [makeDraw()],
    schedule: [makeScheduledDraw()],
    pendingPreDrawEstimates: {
      "2026-136": {
        estimatedFirstPrizeHkd: 8_000_000,
        jackpotHkd: 0,
        capturedAt: "2026-12-24T02:23:00.000Z",
      },
    },
    ...overrides,
  };
}

describe("snapshot change detection", () => {
  it("skips committing when only lastScrapeAt and pending capturedAt changed within 20 hours", () => {
    const previous = makeSnapshot();
    const current = makeSnapshot({
      meta: { lastScrapeAt: "2026-12-24T10:43:00.000Z", source: SOURCE },
      pendingPreDrawEstimates: {
        "2026-136": {
          estimatedFirstPrizeHkd: 8_000_000,
          jackpotHkd: 0,
          capturedAt: "2026-12-24T10:43:00.000Z",
        },
      },
    });

    const decision = shouldCommitSnapshot(previous, current);
    assert.equal(decision.shouldCommit, false);
    assert.deepEqual(decision.reasons, []);
  });

  it("commits when the committed lastScrapeAt reaches the 20-hour freshness threshold", () => {
    const previous = makeSnapshot({
      meta: { lastScrapeAt: "2026-12-24T00:00:00.000Z", source: SOURCE },
    });
    const justUnder = makeSnapshot({
      meta: { lastScrapeAt: "2026-12-24T19:59:59.000Z", source: SOURCE },
    });
    const atThreshold = makeSnapshot({
      meta: { lastScrapeAt: "2026-12-24T20:00:00.000Z", source: SOURCE },
    });

    assert.equal(shouldCommitSnapshot(previous, justUnder).shouldCommit, false);
    const stale = shouldCommitSnapshot(previous, atThreshold);
    assert.equal(stale.shouldCommit, true);
    assert.ok(stale.reasons.some((reason) => reason.includes(">= 20h")));
  });

  it("commits when draws, schedule, or archived estimates change", () => {
    const previous = makeSnapshot();

    const withNewDraw = makeSnapshot({
      meta: { lastScrapeAt: "2026-12-24T04:00:00.000Z", source: SOURCE },
      draws: [
        makeDraw({
          id: "2026-136",
          drawNo: "26/136",
          drawDate: "2026-12-24",
          preDrawEstimate: {
            estimatedFirstPrizeHkd: 8_000_000,
            jackpotHkd: 0,
            capturedAt: "2026-12-24T02:23:00.000Z",
          },
        }),
        makeDraw(),
      ],
    });
    const drawDecision = shouldCommitSnapshot(previous, withNewDraw);
    assert.equal(drawDecision.shouldCommit, true);
    assert.ok(drawDecision.reasons.includes("draws changed"));

    const withUpdatedSchedule = makeSnapshot({
      meta: { lastScrapeAt: "2026-12-24T04:00:00.000Z", source: SOURCE },
      schedule: [makeScheduledDraw({ estimatedFirstPrizeHkd: 12_000_000 })],
    });
    const scheduleDecision = shouldCommitSnapshot(previous, withUpdatedSchedule);
    assert.equal(scheduleDecision.shouldCommit, true);
    assert.ok(scheduleDecision.reasons.includes("schedule changed"));

    const withUpdatedEstimateOnly = makeSnapshot({
      meta: { lastScrapeAt: "2026-12-24T04:00:00.000Z", source: SOURCE },
      pendingPreDrawEstimates: {
        "2026-136": {
          estimatedFirstPrizeHkd: 12_000_000,
          jackpotHkd: 0,
          capturedAt: "2026-12-24T04:00:00.000Z",
        },
      },
    });
    const estimateDecision = shouldCommitSnapshot(previous, withUpdatedEstimateOnly);
    assert.equal(estimateDecision.shouldCommit, true);
    assert.ok(estimateDecision.reasons.includes("archived estimates changed"));
  });

  it("commits when there is no previous committed snapshot or previous lastScrapeAt is invalid", () => {
    const current = makeSnapshot();
    assert.equal(shouldCommitSnapshot(null, current).shouldCommit, true);

    const invalidPrevious = makeSnapshot({
      meta: { lastScrapeAt: "not-a-timestamp", source: SOURCE },
    });
    const decision = shouldCommitSnapshot(invalidPrevious, current);
    assert.equal(decision.shouldCommit, true);
    assert.ok(decision.reasons.includes("previous lastScrapeAt is invalid"));
  });

  it("writes should_commit to GITHUB_OUTPUT via the CLI entrypoint", () => {
    const dir = mkdtempSync(join(tmpdir(), "mark-six-diff-cli-"));
    try {
      const prevPath = join(dir, "prev.json");
      const currPath = join(dir, "curr.json");
      const ghOutput = join(dir, "gh-output.txt");
      writeFileSync(prevPath, JSON.stringify(makeSnapshot()));
      writeFileSync(currPath, JSON.stringify(makeSnapshot({
        meta: { lastScrapeAt: "2026-12-24T06:00:00.000Z", source: SOURCE },
      })));
      writeFileSync(ghOutput, "");

      const tsxCli = join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
      execFileSync(
        process.execPath,
        [tsxCli, "scripts/snapshot-diff.ts", "--previous", prevPath, "--current", currPath, "--github-output"],
        {
          env: { ...process.env, GITHUB_OUTPUT: ghOutput },
          encoding: "utf8",
        },
      );
      const output = readFileSync(ghOutput, "utf8");
      assert.match(output, /^should_commit=false$/m);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
