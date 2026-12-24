import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { crowdDemandWords, dataAgeNote } from "./format";
import { parseBacktest, parseRecommend } from "./parse";
import { leastNegativeId, pastResultsLuckNote, recommendedStakeHkd, returnBands, returnGloss } from "./returns";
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
    assert.equal(jackpot.gateSeries?.expected, null);
    assert.equal(jackpot.alwaysExpected, null);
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

describe("skip gate and expected path summaries", () => {
  it("reads upcomingDraw.gate, rationale[0], and recommendedStakeHkd", () => {
    const parsed = parseRecommend({
      upcomingDraw: {
        drawNo: "26/136",
        gate: {
          action: "skip",
          rationale: [
            "Skip this draw because the estimated 1st prize is below HK$80 million.",
            "Later detail should not replace the first sentence.",
          ],
        },
      },
      strategies: [{
        id: "jackpot",
        label: "1st prize",
        stakeHkd: 70,
        recommendedStakeHkd: 0,
        ticketPlan: [{ kind: "single", legs: [1, 2, 3, 4, 5, 6], costHkd: 10 }],
      }],
    });
    assert.ok(parsed);
    assert.equal(parsed.gate?.action, "skip");
    assert.equal(parsed.gate?.rationale, "Skip this draw because the estimated 1st prize is below HK$80 million.");
    assert.equal(parsed.strategies[0]?.stakeHkd, 70);
    assert.equal(parsed.strategies[0]?.recommendedStakeHkd, 0);
    assert.equal(parsed.strategies[0]?.stakes[0]?.stakeHkd, 10);
    assert.equal(recommendedStakeHkd(parsed.strategies[0]!, parsed.gate), 0);
  });

  it("treats a legacy small gate as skip and still works when new fields are missing", () => {
    const parsed = parseRecommend({
      gate: { action: "small", rationale: "Small stake only." },
      strategies: [{ id: "anyPrize", label: "Any prize", stakeHkd: 40 }],
    });
    assert.ok(parsed);
    assert.equal(parsed.gate?.action, "skip");
    assert.equal(parsed.strategies[0]?.recommendedStakeHkd, null);
    assert.equal(recommendedStakeHkd(parsed.strategies[0]!, parsed.gate), 0);
  });

  it("keeps a play gate and recommended stake when the payload includes them", () => {
    const parsed = parseRecommend({
      upcomingDraw: { gate: { action: "play", rationale: ["Play because the estimated 1st prize is at least HK$80 million."] } },
      strategies: [{ id: "breakeven", label: "Breakeven", stakeHkd: 40, recommendedStakeHkd: 40 }],
    });
    assert.equal(parsed?.gate?.action, "play");
    assert.equal(parsed?.strategies[0]?.recommendedStakeHkd, 40);
    assert.equal(recommendedStakeHkd(parsed!.strategies[0]!, parsed!.gate), 40);
  });

  it("reads expected objects on gateFiltered and drawGate paths, including nulls", () => {
    const parsed = parseBacktest({
      strategies: [{
        id: "jackpot",
        label: "1st prize",
        equityCurve: [point("a", -70, -70)],
        summary: {
          draws: 1,
          totalStake: 70,
          netPnl: -70,
          winWays: { tierCounts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 1 } },
          expected: { hitRateAny: 0.1, hitRateBreakeven: 0.05, payoutPerDraw: 30, method: "exact" },
        },
        gateFiltered: {
          skippedDraws: 4,
          equityCurve: [point("a", 0, 0)],
          summary: { netPnl: 0, totalStake: 0, draws: 0 },
          expected: { payoutHkd: 32.5, centsBack: 46.4, lossPerYearHkd: 2100 },
        },
      }],
      drawGate: {
        strategies: [{
          id: "jackpot",
          alwaysPlay: {
            expected: { payoutHkd: null, centsBack: null, lossPerYearHkd: null },
          },
          gateFiltered: {
            expected: { payoutHkd: 32.5, centsBack: 46.4, lossPerYearHkd: 2100 },
          },
        }],
      },
    });
    const jackpot = parsed?.[0];
    assert.ok(jackpot);
    assert.equal(jackpot.gateSeries?.expected?.payoutHkd, 32.5);
    assert.equal(jackpot.gateSeries?.expected?.perHundredHkd, 46.4);
    assert.equal(jackpot.gateSeries?.expected?.lossPerYearHkd, 2100);
    assert.equal(jackpot.alwaysExpected?.payoutHkd, null);
    assert.equal(jackpot.alwaysExpected?.centsBack, null);
    assert.equal(jackpot.alwaysExpected?.lossPerYearHkd, null);
    assert.equal(jackpot.alwaysExpected?.perHundredHkd, null);
  });

  it("fills always-play expected from drawGate when the strategy summary omitted it", () => {
    const parsed = parseBacktest({
      strategies: [{
        id: "anyPrize",
        label: "Any prize",
        summary: { netPnl: -20, totalStake: 70 },
      }],
      drawGate: {
        strategies: [{
          id: "anyPrize",
          alwaysPlay: { expected: { payoutHkd: 28, centsBack: 5400, lossPerYearHkd: 1800 } },
          gateFiltered: { skippedDraws: 2, expected: { payoutHkd: 20, centsBack: 50, lossPerYearHkd: 900 } },
        }],
      },
    });
    const anyPrize = parsed?.[0];
    assert.ok(anyPrize);
    assert.equal(anyPrize.alwaysExpected?.perHundredHkd, 54);
    assert.equal(anyPrize.alwaysExpected?.lossPerYearHkd, 1800);
    assert.equal(anyPrize.gateSeries?.expected?.perHundredHkd, 50);
    assert.equal(anyPrize.gateSeries?.skippedDraws, 2);
  });

  it("leaves expected null when path summaries omit it", () => {
    const parsed = parseBacktest({
      strategies: [{
        id: "breakeven",
        label: "Breakeven",
        summary: { netPnl: -10, totalStake: 40 },
        gateFiltered: { skippedDraws: 1, summary: { netPnl: -5, totalStake: 20 } },
      }],
    });
    assert.equal(parsed?.[0]?.alwaysExpected, null);
    assert.equal(parsed?.[0]?.gateSeries?.expected, null);
  });

  it("does not treat a realized centsBack total as the model expected object", () => {
    const parsed = parseBacktest({
      strategies: [{
        id: "jackpot",
        label: "1st prize",
        summary: { netPnl: -20, totalStake: 70 },
        gateFiltered: { skippedDraws: 3, centsBack: 41, summary: { netPnl: -8, totalStake: 40 } },
      }],
    });
    assert.equal(parsed?.[0]?.gateSeries?.expected, null);
    assert.equal(parsed?.[0]?.gateSeries?.stats.netPnlHkd, -8);
  });
});

describe("honest dashboard copy helpers", () => {
  it("does not call a share-adjusted ratio a before-sharing figure", () => {
    assert.equal(returnGloss(1.2), "Expected return above stake, after estimated prize sharing");
    assert.equal(returnGloss(0.5), "Expected return below stake");
  });

  it("describes crowd demand in plain words from relativeDemand or log2 score", () => {
    assert.equal(
      crowdDemandWords({ crowdScore: -0.62, relativeDemand: 0.65, note: null }),
      "About 35% fewer people hold these numbers than average.",
    );
    assert.equal(
      crowdDemandWords({ crowdScore: 0.4, relativeDemand: null, note: null }),
      "About 32% more people hold these numbers than average.",
    );
  });

  it("builds a luck note from tier counts and draw totals", () => {
    const none = pastResultsLuckNote(
      [
        { label: "1st prize", count: 0, drawWins: 0, rate: 0, payoutHkd: 0 },
        { label: "4th prize", count: 0, drawWins: 0, rate: 0, payoutHkd: 0 },
        { label: "7th prize", count: 4, drawWins: 3, rate: 0.03, payoutHkd: 160 },
      ],
      104,
    );
    assert.equal(none, "No 4th prize or better in 104 draws, so past results are mostly luck.");
  });

  it("flags scrape age over 24 hours or before today's draw day", () => {
    const now = Date.parse("2026-12-24T00:02:00+08:00");
    assert.equal(
      dataAgeNote("2026-12-23T07:59:12.301Z", "2026-12-24", now),
      "Draw data is from Wed, 23 Dec 2026, 3:59 pm HKT, before today's draw day.",
    );
    assert.match(
      dataAgeNote("2026-12-22T00:00:00+08:00", "2026-12-26", Date.parse("2026-12-24T08:00:00+08:00")) ?? "",
      /hours old/,
    );
    assert.equal(dataAgeNote("2026-12-24T07:00:00+08:00", "2026-12-26", Date.parse("2026-12-24T08:00:00+08:00")), null);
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
