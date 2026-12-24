import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import type { PreDrawEstimate } from "../lib/mark-six/types";
import type { SnapshotFile } from "./database";

export const DEFAULT_MAX_AGE_HOURS = 20;

export interface SnapshotCommitDecision {
  shouldCommit: boolean;
  reasons: string[];
  ageHours: number | null;
}

export interface SnapshotDiffOptions {
  maxAgeHours?: number;
  nowMs?: number;
}

function normalizePendingEstimates(
  pending: Record<string, PreDrawEstimate> | undefined,
): Record<string, { estimatedFirstPrizeHkd: number | null; jackpotHkd: number | null }> {
  const normalized: Record<string, { estimatedFirstPrizeHkd: number | null; jackpotHkd: number | null }> = {};
  if (!pending) return normalized;
  for (const drawId of Object.keys(pending).sort()) {
    const entry = pending[drawId];
    normalized[drawId] = {
      estimatedFirstPrizeHkd: entry.estimatedFirstPrizeHkd,
      jackpotHkd: entry.jackpotHkd,
    };
  }
  return normalized;
}

export function shouldCommitSnapshot(
  previous: SnapshotFile | null,
  current: SnapshotFile,
  options: SnapshotDiffOptions = {},
): SnapshotCommitDecision {
  const maxAgeHours = options.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS;
  const currentScrapeMs = Date.parse(current.meta.lastScrapeAt);
  const referenceMs = options.nowMs ?? (Number.isFinite(currentScrapeMs) ? currentScrapeMs : Date.now());

  if (!previous) {
    return { shouldCommit: true, reasons: ["no previous committed snapshot"], ageHours: null };
  }

  const reasons: string[] = [];
  if (previous.meta.source !== current.meta.source) {
    reasons.push("source changed");
  }
  if (!isDeepStrictEqual(previous.draws, current.draws)) {
    reasons.push("draws changed");
  }
  if (!isDeepStrictEqual(previous.schedule, current.schedule)) {
    reasons.push("schedule changed");
  }
  if (!isDeepStrictEqual(
    normalizePendingEstimates(previous.pendingPreDrawEstimates),
    normalizePendingEstimates(current.pendingPreDrawEstimates),
  )) {
    reasons.push("archived estimates changed");
  }

  const previousScrapeMs = Date.parse(previous.meta.lastScrapeAt);
  let ageHours: number | null = null;
  if (!Number.isFinite(previousScrapeMs)) {
    reasons.push("previous lastScrapeAt is invalid");
  } else {
    ageHours = (referenceMs - previousScrapeMs) / (60 * 60 * 1000);
    if (ageHours >= maxAgeHours) {
      reasons.push(`committed snapshot is ${ageHours.toFixed(1)}h old (>= ${maxAgeHours}h)`);
    }
  }

  return {
    shouldCommit: reasons.length > 0,
    reasons,
    ageHours,
  };
}

function readGitSnapshot(gitRef: string, repoRelativePath: string): SnapshotFile | null {
  try {
    const normalizedPath = repoRelativePath.replaceAll("\\", "/");
    const content = execFileSync("git", ["show", `${gitRef}:${normalizedPath}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(content) as SnapshotFile;
  } catch (error: unknown) {
    const stderr = (error as { stderr?: string }).stderr ?? "";
    if (/exists on disk, but not in|does not exist in|Invalid object name/i.test(stderr)) {
      return null;
    }
    throw error;
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      "git-base": { type: "string" },
      previous: { type: "string" },
      current: { type: "string", default: "data/mark-six.json" },
      "max-age-hours": { type: "string" },
      "github-output": { type: "boolean" },
      "exit-code": { type: "boolean" },
      help: { type: "boolean" },
    },
  });

  if (values.help) {
    console.log(
      "Usage: tsx scripts/snapshot-diff.ts [--git-base HEAD | --previous path] [--current data/mark-six.json] [--max-age-hours 20] [--github-output] [--exit-code]",
    );
    return;
  }

  const currentPath = values.current;
  const current = JSON.parse(readFileSync(currentPath, "utf8")) as SnapshotFile;
  let previous: SnapshotFile | null;
  if (values.previous) {
    previous = JSON.parse(readFileSync(values.previous, "utf8")) as SnapshotFile;
  } else {
    previous = readGitSnapshot(values["git-base"] ?? "HEAD", currentPath);
  }

  const maxAgeHours = values["max-age-hours"] !== undefined ? Number(values["max-age-hours"]) : DEFAULT_MAX_AGE_HOURS;
  if (!Number.isFinite(maxAgeHours) || maxAgeHours <= 0) {
    throw new Error("--max-age-hours must be a positive number");
  }

  const decision = shouldCommitSnapshot(previous, current, { maxAgeHours });
  const summary = decision.shouldCommit
    ? decision.reasons.join("; ")
    : `unchanged (age ${decision.ageHours === null ? "unknown" : `${decision.ageHours.toFixed(1)}h`} < ${maxAgeHours}h)`;

  console.log(`Snapshot decision: ${decision.shouldCommit ? "commit" : "skip"} (${summary}).`);

  if (values["github-output"]) {
    const outputFile = process.env.GITHUB_OUTPUT;
    if (!outputFile) throw new Error("GITHUB_OUTPUT environment variable is not set");
    appendFileSync(outputFile, `should_commit=${decision.shouldCommit}\nreason=${summary.replaceAll(/[\r\n]+/g, " ")}\n`);
  }

  if (values["exit-code"] && !decision.shouldCommit) {
    process.exitCode = 3;
  }
}

const isEntrypoint = process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isEntrypoint) {
  try {
    main();
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
