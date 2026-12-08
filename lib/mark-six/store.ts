import { open } from "node:fs/promises";
import { join } from "node:path";
import type { MarkSixSnapshot, ScheduledDraw } from "./types";

const snapshotPath = join(process.cwd(), "data", "mark-six.json");
let cached: { version: string; snapshot: MarkSixSnapshot } | undefined;

export async function getSnapshot(): Promise<MarkSixSnapshot> {
  // The sync script replaces the file atomically. Stat and read the same opened file.
  const file = await open(snapshotPath, "r");
  try {
    const stats = await file.stat();
    const version = `${stats.ino}:${stats.size}:${stats.mtimeMs}`;
    if (cached?.version === version) return cached.snapshot;

    const snapshot: MarkSixSnapshot = JSON.parse(await file.readFile("utf8"));
    if (!snapshot.draws?.length || !Array.isArray(snapshot.schedule) || !snapshot.meta?.lastScrapeAt) {
      throw new Error("The Mark Six data snapshot is incomplete");
    }
    cached = { version, snapshot };
    return snapshot;
  } finally {
    await file.close();
  }
}

export function getUpcomingDraws(snapshot: MarkSixSnapshot, now = Date.now()): ScheduledDraw[] {
  return snapshot.schedule
    .filter((draw) => Date.parse(draw.drawAt) > now)
    .sort((left, right) => Date.parse(left.drawAt) - Date.parse(right.drawAt));
}
