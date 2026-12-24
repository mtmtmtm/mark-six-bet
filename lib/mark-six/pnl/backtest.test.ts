import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { chronological } from "../analysis/frequency";
import type { Draw, MarkSixSnapshot } from "../types";
import { runBacktest, type GateBacktestSummary } from "./backtest";

const snapshot: MarkSixSnapshot = JSON.parse(readFileSync(join(process.cwd(), "data", "mark-six.json"), "utf8"));
const draws = chronological(snapshot.draws).slice(0, 160);
const from = draws[130].drawDate;
const to = draws[149].drawDate;
const options = { budgetHkd: 40, window: 100, from, to };
const near = (actual: number | null, expected: number, tolerance = 0.011) =>
  assert.ok(actual !== null && Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

describe("backtest expected return", () => {
  const result = runBacktest(draws, options);

  it("sums stake × the gate's pre-draw ratio over played draws and annualises the loss", () => {
    const { decisions, strategies } = result.drawGate;
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    const years = (days * decisions.length) / (decisions.length - 1) / 365.25;
    const check = (path: GateBacktestSummary, played: (index: number) => boolean) => {
      const expected = decisions.reduce((sum, decision, index) => sum + (played(index) ? 40 * decision.expectedReturnRatio : 0), 0);
      near(path.expected.payoutHkd, expected);
      near(path.expected.lossPerYearHkd, (path.totalStake - expected) / years);
      if (path.totalStake) near(path.expected.centsBack, (100 * expected) / path.totalStake);
      else assert.equal(path.expected.centsBack, null);
    };
    for (const { alwaysPlay, gateFiltered } of strategies) {
      check(alwaysPlay, () => true);
      check(gateFiltered, (index) => decisions[index].action !== "skip");
    }
  });

  it("uses nothing from the draw itself or later draws", () => {
    // Change every result from the last draw of the window onwards, including the dividends.
    const tampered = draws.map((draw, index): Draw => (index < 149 ? draw : {
      ...draw,
      turnoverHkd: 900_000_000,
      prizes: draw.prizes.map((prize) => ({ ...prize, unitPrizeHkd: 77_000_000, winningUnits: 5 })),
    }));
    const after = runBacktest(tampered, options);
    assert.deepEqual(after.drawGate.decisions, result.drawGate.decisions);
    after.strategies.forEach((strategy, index) => {
      assert.deepEqual(strategy.summary.expected, result.strategies[index].summary.expected);
      assert.deepEqual(strategy.gateFiltered.expected, result.strategies[index].gateFiltered.expected);
    });
  });

  it("gives the gate the archived pre-draw estimate when there is one", () => {
    const archived = draws.map((draw, index): Draw => (index !== 140 ? draw : {
      ...draw,
      preDrawEstimate: { estimatedFirstPrizeHkd: 200_000_000, jackpotHkd: 150_000_000, capturedAt: `${draw.drawDate}T10:00:00Z` },
    }));
    const { decisions } = runBacktest(archived, options).drawGate;
    const before = result.drawGate.decisions;
    assert.deepEqual(decisions.slice(0, 10), before.slice(0, 10));
    assert.ok(decisions[10].expectedReturnRatio > before[10].expectedReturnRatio);
    assert.notEqual(decisions[10].action, "skip");
  });

  it("returns null where a figure cannot be computed", () => {
    const one = runBacktest(draws, { ...options, to: from }).drawGate.strategies[0].alwaysPlay;
    assert.equal(one.drawsPlayed, 1);
    assert.equal(one.expected.lossPerYearHkd, null);
    assert.ok(one.expected.centsBack! > 0);
    const none = runBacktest(draws, { ...options, from: "2099-01-01", to: null }).drawGate.strategies[0].alwaysPlay;
    assert.deepEqual(none.expected, { payoutHkd: null, centsBack: null, lossPerYearHkd: null });
  });

  it("no longer mentions the removed small action", () => {
    assert.doesNotMatch(JSON.stringify([result.assumptions, result.drawGate.assumptions]), /\bsmall\b/i);
  });
});
