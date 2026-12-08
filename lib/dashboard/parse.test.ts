import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBacktest, parseRecommend } from "./parse";
import { leastNegativeId, returnBands } from "./returns";
import { slipLines } from "./slip";

const point = (drawId: string, equity: number, pnl: number) => ({
  drawId,
  drawDate: "2024-01-02",
  stake: 70,
  payout: 70 + pnl,
  pnl,
  equity,
});

describe("profit literacy fields", () => {
  it("reads expected return from the current recommend shape and leaves gate empty", () => {
    const parsed = parseRecommend({
      upcomingDraw: { drawNo: "25/001" },
      strategies: [
        {
          id: "jackpot",
          label: "1st prize",
          budgetHkd: 70,
          stakeHkd: 70,
          expectedPayoutHkd: 32.5,
          expectedReturnRatio: 0.4643,
          estimatedProbabilities: { firstPrizeOneIn: 998844, anyPrizeOneIn: 40.2 },
          rationale: ["Balls are a popularity heuristic. This does not change the odds."],
          combinations: 14,
        },
        {
          id: "anyPrize",
          label: "Any prize",
          budgetHkd: 70,
          stakeHkd: 70,
          expectedPayoutHkd: 28,
          expectedReturnRatio: 0.4,
          estimatedProbabilities: { anyPrizeOneIn: 6.2 },
          combinations: 14,
        },
        {
          id: "breakeven",
          label: "Breakeven",
          stakeHkd: 40,
          expectedPayoutHkd: 22,
          estimatedProbabilities: { breakevenOneIn: 13.4 },
        },
      ],
    });
    assert.ok(parsed);
    assert.equal(parsed.gate, null);
    const jackpot = parsed.strategies.find((strategy) => strategy.id === "jackpot");
    assert.ok(jackpot);
    assert.equal(jackpot.expectedReturn.ratio, 0.4643);
    assert.equal(jackpot.expectedReturn.payoutHkd, 32.5);
    assert.equal(jackpot.expectedReturn.perHundredHkd, 46.4);
    assert.equal(jackpot.crowd, null);
    assert.equal(jackpot.probabilities[0]?.display, "1 in 998,844");
    const breakeven = parsed.strategies.find((strategy) => strategy.id === "breakeven");
    assert.ok(breakeven);
    assert.equal(breakeven.expectedReturn.ratio, 22 / 40);
    assert.equal(leastNegativeId(parsed.strategies), "breakeven");
  });

  it("accepts a draw gate, crowd scores, and cents-back without dropping the plan", () => {
    const parsed = parseRecommend({
      gate: { action: "skip", centsBack: 42, rationale: "Skip when poor." },
      strategies: [{
        id: "jackpot",
        label: "1st prize",
        crowdScore: 0.72,
        relativeDemand: 1.4,
        crowdNote: "Birthday numbers are heavy.",
        estimatedProbabilities: { firstPrizeOneIn: 100 },
      }],
    });
    assert.ok(parsed);
    assert.equal(parsed.gate?.action, "skip");
    assert.equal(parsed.gate?.perHundredHkd, 42);
    assert.equal(parsed.gate?.rationale, "Skip when poor.");
    assert.equal(parsed.strategies[0]?.crowd?.crowdScore, 0.72);
    assert.equal(parsed.strategies[0]?.crowd?.relativeDemand, 1.4);
    assert.equal(parsed.strategies[0]?.expectedReturn.ratio, null);
  });

  it("ignores an unrecognised gate and still returns strategies", () => {
    const parsed = parseRecommend({
      drawGate: { decision: "maybe" },
      strategies: [{ id: "anyPrize", label: "Any prize" }],
    });
    assert.ok(parsed);
    assert.equal(parsed.gate, null);
    assert.equal(parsed.strategies.length, 1);
    assert.equal(parsed.strategies[0]?.expectedReturn.perHundredHkd, null);
  });

  it("groups tier hits and reads a gate-filtered series when present", () => {
    const parsed = parseBacktest({
      strategies: [{
        id: "jackpot",
        label: "1st prize",
        equityCurve: [point("a", -70, -70), point("b", -40, 30)],
        summary: {
          draws: 2,
          totalStake: 140,
          totalPayout: 100,
          netPnl: -40,
          roi: -40 / 140,
          winWays: {
            tierCounts: { 1: 0, 2: 0, 3: 1, 4: 0, 5: 2, 6: 0, 7: 4 },
            drawsWithTier: { 1: 0, 2: 0, 3: 1, 4: 0, 5: 2, 6: 1, 7: 3 },
          },
          payoutByTier: { 1: 0, 2: 0, 3: 8000, 4: 0, 5: 1280, 6: 320, 7: 160 },
        },
        gateFiltered: {
          skippedDraws: 8,
          equityCurve: [point("b", -10, -10)],
          summary: { netPnl: -10, totalStake: 70, roi: -10 / 70, draws: 1 },
        },
      }, {
        id: "anyPrize",
        label: "Any prize",
        summary: { netPnl: -20, totalStake: 70, roi: -20 / 70 },
      }],
    });
    assert.ok(parsed);
    const jackpot = parsed.find((strategy) => strategy.id === "jackpot");
    assert.ok(jackpot);
    const bands = returnBands(jackpot.tiers);
    assert.ok(bands);
    assert.deepEqual(bands.map((band) => band.label), ["7th", "4th–6th", "1st–3rd"]);
    assert.equal(bands[0]?.drawWins, 3);
    assert.equal(bands[0]?.payoutHkd, 160);
    assert.equal(bands[1]?.drawWins, 3);
    assert.equal(bands[1]?.payoutHkd, 1600);
    assert.equal(bands[2]?.count, 1);
    assert.equal(bands[2]?.payoutHkd, 8000);
    assert.equal(jackpot.gateSeries?.skippedDraws, 8);
    assert.equal(jackpot.gateSeries?.points.length, 1);
    assert.equal(jackpot.gateSeries?.stats.netPnlHkd, -10);
    const anyPrize = parsed.find((strategy) => strategy.id === "anyPrize");
    assert.equal(anyPrize?.gateSeries, null);
    assert.equal(returnBands(anyPrize?.tiers ?? []), null);
  });

  it("reads cents per HK$100 when that is the only return field", () => {
    const parsed = parseRecommend({
      strategies: [{ id: "jackpot", label: "1st prize", centsPer100: 5400 }],
    });
    assert.equal(parsed?.strategies[0]?.expectedReturn.perHundredHkd, 54);
    assert.equal(parsed?.strategies[0]?.expectedReturn.ratio, 0.54);
  });
});

describe("ticket slip", () => {
  it("keeps every line in slipGroups and formats copy text one line per ticket", () => {
    const lines = Array.from({ length: 12 }, (_, i) => [49 - i, 1 + i, 10 + i, 20 + i, 30 + i, 40 - i]);
    const parsed = parseRecommend({ strategies: [{ id: "jackpot", label: "Jackpot", combinations: lines }] });
    const strategy = parsed?.strategies[0];
    assert.equal(strategy?.groups.length, 8);
    assert.equal(strategy?.slipGroups.length, 12);
    const text = slipLines(strategy?.slipGroups ?? []);
    assert.equal(text.length, 12);
    assert.equal(text[0], "Line 1: 01 10 20 30 40 49");
    assert.deepEqual(
      slipLines([{ label: "Bankers", balls: [7, 3] }, { label: "Legs", balls: [9, 1, 22] }]),
      ["Banker 1: 03 07 | Legs: 01 09 22"],
    );
  });
});
