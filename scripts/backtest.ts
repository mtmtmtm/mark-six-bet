// Prints a backtest summary and next-draw tickets: npm run backtest -- [budget] [from] [to]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runBacktest } from "../lib/mark-six/pnl/backtest";
import { recommend } from "../lib/mark-six/portfolios/recommend";
import { DEFAULT_BUDGET_HKD } from "../lib/mark-six/portfolios/strategies";
import type { MarkSixSnapshot } from "../lib/mark-six/types";

const [budgetArg, from, to] = process.argv.slice(2);
const budgetHkd = Number(budgetArg ?? DEFAULT_BUDGET_HKD);
const snapshot: MarkSixSnapshot = JSON.parse(readFileSync(join(process.cwd(), "data", "mark-six.json"), "utf8"));
const pct = (value: number) => `${(value * 100).toFixed(2)}%`;

const started = performance.now();
const result = runBacktest(snapshot.draws, { budgetHkd, window: 100, from, to });
console.log(`Backtest HK$${budgetHkd}/draw over ${result.drawCount} draws (${Math.round(performance.now() - started)} ms)`);
for (const strategy of result.strategies) {
  const { summary } = strategy;
  console.log(`\n${strategy.id}: ${strategy.label}`);
  console.log(`  stake ${summary.totalStake}  payout ${summary.totalPayout}  net ${summary.netPnl}  roi ${summary.roi}  max drawdown ${summary.maxDrawdown}`);
  console.log(`  any prize ${pct(summary.hitRateAny)} (model ${pct(summary.expected.hitRateAny)})  breakeven ${pct(summary.hitRateBreakeven)} (model ${pct(summary.expected.hitRateBreakeven)})`);
  console.log(`  jackpots ${summary.jackpotHits}  unpriced ${summary.unpricedHits}  winning lines by tier ${JSON.stringify(summary.winWays.tierCounts)}`);
}

const next = recommend(snapshot, budgetHkd, 100);
console.log(`\nRecommendations for ${next.upcomingDraw?.drawNo ?? "the next draw"}:`);
for (const strategy of next.strategies) {
  const tickets = strategy.ticketPlan.map((ticket) =>
    `${ticket.label} [${ticket.bankers.length ? `${ticket.bankers.join(" ")} | ` : ""}${ticket.legs.join(" ")}] @HK$${ticket.lineStakeHkd}`,
  );
  console.log(`  ${strategy.id}: ${tickets.join("; ")}`);
}
