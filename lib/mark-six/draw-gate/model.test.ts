import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runBacktest } from "../pnl/backtest";
import { TOTAL_LINES } from "../portfolios/combinatorics";
import { recommend } from "../portfolios/recommend";
import type { Draw, ScheduledDraw } from "../types";
import { DrawGateModel, poissonShareFactor } from "./model";

const date = (index: number) => new Date(Date.UTC(2026, 0, index)).toISOString().slice(0, 10);
const id = (index: number) => `2026-${String(index).padStart(3, "0")}`;
const ordinary = { isSnowball: false, estimatedFirstPrizeHkd: null, jackpotHkd: null };
const snowball = { ...ordinary, isSnowball: true };

function draw(index: number, firstPrizeHkd = 8_000_000, overrides: Partial<Draw> = {}): Draw {
  return {
    id: id(index), drawNo: id(index), drawDate: date(index), numbers: [1, 2, 3, 4, 5, 6], specialNumber: 7,
    isSnowball: false, snowballCode: null, snowballName: null, turnoverHkd: 40_000_000,
    prizes: [{ tier: 1, unitPrizeHkd: firstPrizeHkd, winningUnits: firstPrizeHkd ? 1 : 0 }],
    ...overrides,
  };
}

function mixedHistory(): Draw[] {
  return Array.from({ length: 10 }, (_, offset) => offset < 5
    ? draw(offset + 1)
    : draw(offset + 1, 100_000_000, { isSnowball: true, turnoverHkd: 170_000_000 }));
}

describe("draw gate", () => {
  it("skips a typical regular draw and scores Snowball draws using their higher sales", () => {
    const model = new DrawGateModel();
    for (const past of mixedHistory()) model.record(past);
    const regular = model.evaluate({ ...ordinary, estimatedFirstPrizeHkd: 8_000_000 });
    const special = model.evaluate({ ...snowball, estimatedFirstPrizeHkd: 100_000_000 });

    assert.equal(regular.action, "skip");
    assert.equal(special.action, "small");
    assert.ok(special.score > regular.score);
    assert.equal(special.inputs.forecastTurnoverHkd, 170_000_000);
    assert.equal(special.inputs.expectedWinningUnits, 170_000_000 / 10 / TOTAL_LINES);
    assert.equal(regular.inputs.fixedPrizeReturnRatio, special.inputs.fixedPrizeReturnRatio);
    assert.ok(Math.abs(regular.inputs.fixedPrizeReturnRatio - 0.207) < 0.001);
  });

  it("forecasts higher sales for a larger published fund in the same draw class", () => {
    const model = new DrawGateModel();
    for (let i = 1; i <= 12; i++) model.record(draw(i));
    for (let i = 13; i <= 24; i++) model.record(draw(i, 60_000_000, { turnoverHkd: 100_000_000 }));
    const small = model.evaluate({ ...ordinary, estimatedFirstPrizeHkd: 8_000_000 });
    const large = model.evaluate({ ...ordinary, estimatedFirstPrizeHkd: 60_000_000 });
    assert.equal(small.inputs.forecastTurnoverHkd, 40_000_000);
    assert.equal(large.inputs.forecastTurnoverHkd, 100_000_000);
    assert.ok(large.inputs.firstPrizeShareFactor! < small.inputs.firstPrizeShareFactor!);
  });

  it("uses comparable pools for deep rollovers and only counts consecutive confirmed misses", () => {
    const model = new DrawGateModel();
    let index = 1;
    for (let cycle = 0; cycle < 5; cycle++) {
      model.record(draw(index++));
      for (let miss = 0; miss < 6; miss++) model.record(draw(index++, 0));
      model.record(draw(index++, 100_000_000));
    }
    const fresh = model.evaluate(ordinary);
    for (let miss = 0; miss < 6; miss++) model.record(draw(index++, 0));
    const deep = model.evaluate(ordinary);
    assert.equal(fresh.inputs.rolloverDepth, 0);
    assert.equal(fresh.action, "skip");
    assert.equal(deep.inputs.rolloverDepth, 6);
    assert.equal(deep.inputs.firstPrizeFundHkd, 100_000_000);
    assert.equal(deep.action, "play");
    model.record(draw(index, 0, { prizes: [{ tier: 1, unitPrizeHkd: null, winningUnits: null }] }));
    assert.equal(model.evaluate(ordinary).inputs.rolloverDepth, 0);
  });

  it("dampens the expected first-division dividend as competition grows", () => {
    assert.equal(poissonShareFactor(0), 1);
    assert.ok(Math.abs(poissonShareFactor(1e-12) - 1) < 1e-11);
    assert.ok(Math.abs(poissonShareFactor(1) - (1 - Math.exp(-1))) < 1e-15);
    assert.ok(poissonShareFactor(5) < poissonShareFactor(1));

    const model = new DrawGateModel();
    model.record(draw(1));
    const fund = 48_000_000;
    const gate = model.evaluate({ ...ordinary, estimatedFirstPrizeHkd: fund, jackpotHkd: 40_000_000 });
    assert.equal(gate.inputs.firstPrizeFundHkd, fund);
    assert.equal(gate.inputs.expectedFirstPrizeUnitDividendHkd, fund * poissonShareFactor(40_000_000 / 10 / TOTAL_LINES));
    assert.ok(gate.inputs.expectedFirstPrizeUnitDividendHkd < fund);
    const fallback = model.evaluate({ ...ordinary, jackpotHkd: 40_000_000 });
    assert.equal(fallback.inputs.firstPrizeFundHkd, 40_000_000);
    assert.equal(fallback.inputs.fundBasis, "published-jackpot-floor");
  });

  it("skips when historical sales are unavailable", () => {
    const gate = new DrawGateModel().evaluate({ ...snowball, estimatedFirstPrizeHkd: 100_000_000 });
    assert.equal(gate.action, "skip");
    assert.equal(gate.inputs.expectedWinningUnits, null);
    assert.equal(gate.inputs.expectedFirstPrizeUnitDividendHkd, 0);
  });

  it("attaches the share-adjusted draw gate to upcoming recommendations", () => {
    const scheduled: ScheduledDraw = {
      ...snowball, id: id(11), drawNo: id(11), drawDate: date(11), drawAt: `${date(11)}T21:30:00+08:00`,
      drawTimeSource: "published", salesCloseAt: null, estimatedFirstPrizeHkd: 100_000_000,
      snowballCode: null, snowballName: null,
    };
    const result = recommend({
      meta: { lastScrapeAt: date(10), source: "test" }, schedule: [scheduled], draws: mixedHistory().reverse(),
    }, 40, 100, Date.parse(date(10)));
    const gate = result.upcomingDraw?.gate;
    assert.ok(gate);
    assert.equal(gate.action, "small");
    assert.ok(gate.expectedReturnRatio > 0);
    assert.equal(result.prizeAssumptions.unitPrizeHkd[1], 100_000_000);
    assert.ok(result.prizeAssumptions.firstPrizeSharing);
    for (const strategy of result.strategies) {
      assert.ok(strategy.expectedReturnRatio <= strategy.expectedReturnRatioNoSharing);
    }
  });
});

describe("draw gate walk-forward backtest", () => {
  const history = mixedHistory();
  const regular = draw(11);
  const special = draw(12, 100_000_000, { isSnowball: true, turnoverHkd: 170_000_000 });
  const options = { budgetHkd: 40, window: 100, from: date(11), to: date(12), strategies: ["breakeven"] } as const;

  it("holds ticket selection and stake fixed while skipping low-score draws", () => {
    const result = runBacktest([special, regular, ...history], options);
    const { decisions, strategies: [comparison] } = result.drawGate;
    const { summary, equityCurve, gateFiltered } = result.strategies[0]!;
    assert.deepEqual(decisions.map(({ action }) => action), ["skip", "small"]);
    assert.equal(comparison.alwaysPlay.totalStake, summary.totalStake);
    assert.equal(comparison.alwaysPlay.netPnl, summary.netPnl);
    assert.equal(comparison.alwaysPlay.drawsPlayed, 2);
    const { stake, payout, pnl } = equityCurve[1]!;
    assert.equal(comparison.gateFiltered.totalStake, stake);
    assert.equal(comparison.gateFiltered.netPnl, pnl);
    assert.equal(comparison.gateFiltered.drawsPlayed, 1);
    assert.equal(comparison.gateFiltered.skippedDraws, 1);
    assert.equal(comparison.gateFiltered.centsBack, Number(((100 * payout) / stake).toFixed(2)));
    assert.equal(gateFiltered.equityCurve.length, 2);
    assert.equal(gateFiltered.equityCurve[0]!.stake, 0);
    assert.equal(gateFiltered.equityCurve[1]!.equity, pnl);
  });

  it("keeps a decision unchanged when the target outcome or later draws change", () => {
    const inputs = [...history, regular, special];
    const before = runBacktest(inputs, options).drawGate.decisions;
    const changed = draw(12, 1, { isSnowball: true, turnoverHkd: 1, numbers: [31, 32, 33, 34, 35, 36] });
    const after = runBacktest([...inputs.slice(0, -1), changed, draw(13, 999_000_000)], options).drawGate.decisions;
    assert.deepEqual(after, before);
  });

  it("reports zero stake and undefined rates when every draw is skipped", () => {
    const result = runBacktest([...history, regular], options);
    const gated = result.drawGate.strategies[0]!.gateFiltered;
    assert.equal(gated.totalStake, 0);
    assert.equal(gated.netPnl, 0);
    assert.equal(gated.roi, null);
    assert.equal(gated.drawsPlayed, 0);
    assert.equal(gated.centsBack, null);
    assert.ok(gated.skippedDraws >= 1);
  });
});
