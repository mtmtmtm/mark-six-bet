import type { BallGroup } from "@/lib/dashboard/types";

function formatBalls(balls: readonly number[]): string {
  return [...balls]
    .sort((a, b) => a - b)
    .map((ball) => String(ball).padStart(2, "0"))
    .join(" ");
}

/**
 * Plain-text ticket slip: one line per ticket line, numbers sorted and
 * zero-padded. A "Bankers" group followed by a "Legs" group is one banker
 * ticket and is written on a single line.
 */
export function slipLines(groups: readonly BallGroup[]): string[] {
  const lines: string[] = [];
  let lineNo = 0;
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    const next = groups[index + 1];
    lineNo += 1;
    if (group.label === "Bankers" && next?.label === "Legs") {
      lines.push(`Banker ${lineNo}: ${formatBalls(group.balls)} | Legs: ${formatBalls(next.balls)}`);
      index += 1;
      continue;
    }
    lines.push(`${group.label ?? `Line ${lineNo}`}: ${formatBalls(group.balls)}`);
  }
  return lines;
}

export function slipText(groups: readonly BallGroup[], heading?: string | null): string {
  const lines = slipLines(groups);
  return (heading ? [heading, ...lines] : lines).join("\n");
}
