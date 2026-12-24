// Prints a backtest summary and next-draw tickets: npm run backtest -- [budget] [from] [to]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runBacktest, type GateBacktestSummary } from "../lib/mark-six/pnl/backtest";
import { recommend } from "../lib/mark-six/portfolios/recommend";
import { DEFAULT_BUDGET_HKD } from "../lib/mark-six/portfolios/strategies";
import type { MarkSixSnapshot } from "../lib/mark-six/types";

const [budgetArg, from, to] = process.argv.slice(2);
const budgetHkd = Number(budgetArg ?? DEFAULT_BUDGET_HKD);
const snapshot: MarkSixSnapshot = JSON.parse(readFileSync(join(process.cwd(), "data", "mark-six.json"), "utf8"));
const pct = (value: number) => `${(value * 100).toFixed(2)}%`;
const hkd = (value: number | null) => (value === null ? "n/a" : `${value < 0 ? "-" : ""}HK$${Math.abs(Math.round(value)).toLocaleString("en-US")}`);
const perHundred = (value: number | null) => (value === null ? "n/a" : `HK$${value.toFixed(2)} back per HK$100`);

function printPath(label: string, path: GateBacktestSummary) {
  console.log(`  ${label}: ${path.drawsPlayed} played, ${path.skippedDraws} skipped, stake ${hkd(path.totalStake)}`);
  console.log(`    expected: ${perHundred(path.expected.centsBack)}, loss ${hkd(path.expected.lossPerYearHkd)} a year`);
  console.log(`    realized: ${perHundred(path.centsBack)}, net ${hkd(path.netPnl)}, roi ${path.roi === null ? "n/a" : pct(path.roi)} (mostly luck)`);
}

const started = performance.now();
const result = runBacktest(snapshot.draws, { budgetHkd, window: 100, from, to });
console.log(`Backtest HK$${budgetHkd}/draw over ${result.drawCount} draws (${Math.round(performance.now() - started)} ms)`);
console.log("Expected figures price an average line before each draw, using earlier draws only.");
for (const [index, strategy] of result.strategies.entries()) {
  const { summary } = strategy;
  const { alwaysPlay, gateFiltered } = result.drawGate.strategies[index];
  console.log(`\n${strategy.id}: ${strategy.label}`);
  printPath("Every draw", alwaysPlay);
  printPath("Gate-filtered", gateFiltered);
  console.log("  Realized detail, every draw:");
  console.log(`    any prize ${pct(summary.hitRateAny)} (model ${pct(summary.expected.hitRateAny)})  breakeven ${pct(summary.hitRateBreakeven)} (model ${pct(summary.expected.hitRateBreakeven)})`);
  console.log(`    jackpots ${summary.jackpotHits}  unpriced ${summary.unpricedHits}  max drawdown ${hkd(summary.maxDrawdown)}  winning lines by tier ${JSON.stringify(summary.winWays.tierCounts)}`);
}

const next = recommend(snapshot, budgetHkd, 100);
const gate = next.upcomingDraw?.gate;
console.log(`\nPlans for ${next.upcomingDraw?.drawNo ?? "the next draw"}${gate ? ` (draw gate: ${gate.action})` : ""}:`);
for (const strategy of next.strategies) {
  const tickets = strategy.ticketPlan.map((ticket) =>
    `${ticket.label} [${ticket.bankers.length ? `${ticket.bankers.join(" ")} | ` : ""}${ticket.legs.join(" ")}] @HK$${ticket.lineStakeHkd}`,
  );
  console.log(`  ${strategy.id}, recommended stake ${hkd(strategy.recommendedStakeHkd)}: ${tickets.join("; ")}`);
}
