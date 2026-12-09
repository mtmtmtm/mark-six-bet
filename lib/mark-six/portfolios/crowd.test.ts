import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { SixNumbers } from "../rules";
import type { Draw, MarkSixSnapshot } from "../types";
import {
  CROWD_FEATURES,
  PRIOR_CROWD_MODEL,
  crowdFeatures,
  expectedFundShare,
  fitCrowdModel,
  relativeDemand,
  scoreLine,
  validateCrowdModel,
} from "./crowd";
import { TOTAL_LINES } from "./combinatorics";
import { DEFAULT_PRIZE_TABLE, lineTierProbabilities, mulberry32 } from "./probability";
import { LOW_DEMAND_BAND, createRng, hashSeed, lowDemandBand, sampleSpreadBankers, spectrumThird, weightedSample } from "./numbers";
import { recommend } from "./recommend";
import { portfolioCrowd, type FirstPrizeSharingAssumptions } from "./sharing";
import { STRATEGY_IDS, buildPortfolio, jackpotTickets, strategyProbabilities } from "./strategies";
import { ticketLines } from "./tickets";

const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const flatCounts = new Array(50).fill(0);
const p = lineTierProbabilities();

/** Log demand used to generate synthetic dividends: month and birthday numbers crowded, high sums not. */
const trueLogDemand = (numbers: readonly number[]) => {
  const features = crowdFeatures(numbers);
  return 0.08 * features.month + 0.05 * features.birthday - 0.001 * (features.sum - 150);
};

function syntheticDraws(count: number, seed = 11): Draw[] {
  const random = mulberry32(seed);
  return Array.from({ length: count }, (_, index) => {
    const balls = Array.from({ length: 49 }, (_, ball) => ball + 1).sort(() => random() - 0.5);
    const numbers = balls.slice(0, 6).sort((left, right) => left - right) as unknown as SixNumbers;
    const units = 4_000_000;
    const y = trueLogDemand(numbers);
    const noise = () => (random() - 0.5) * 0.1;
    const date = new Date(Date.UTC(2023, 0, 1 + index * 3)).toISOString().slice(0, 10);
    const unitsFor = (tier: number, scale = 1) => units * p[tier] * Math.exp(scale * y + noise());
    return {
      id: `s-${index}`,
      drawNo: `${index}`,
      drawDate: date,
      numbers,
      specialNumber: balls[6],
      turnoverHkd: units * 10,
      isSnowball: false,
      snowballCode: null,
      snowballName: null,
      prizes: [
        { tier: 1, unitPrizeHkd: 0, winningUnits: 0 },
        { tier: 2, unitPrizeHkd: 1_000_000, winningUnits: 3 },
        { tier: 3, unitPrizeHkd: 60_000, winningUnits: unitsFor(3, 1.5) },
        { tier: 4, unitPrizeHkd: 9600, winningUnits: unitsFor(4) },
        { tier: 5, unitPrizeHkd: 640, winningUnits: unitsFor(5) },
        { tier: 6, unitPrizeHkd: 320, winningUnits: unitsFor(6) },
        { tier: 7, unitPrizeHkd: 40, winningUnits: unitsFor(7) },
      ],
    } satisfies Draw;
  });
}

describe("crowd features", () => {
  it("counts birthday, month, runs, 8s, shared last digits and sum", () => {
    assert.deepEqual(crowdFeatures([3, 8, 9, 18, 31, 44]), {
      birthday: 5,
      month: 3,
      consecutivePairs: 1,
      endsInEight: 2,
      sameLastDigitPairs: 1,
      sum: 113,
    });
  });
});

describe("crowd model fit", () => {
  const draws = syntheticDraws(300);

  it("recovers the generating weights and the tier-3 stretch", () => {
    const model = fitCrowdModel(draws);
    assert.equal(model.source, "fitted");
    near(model.coefficients.month, 0.08, 0.02);
    near(model.coefficients.birthday, 0.05, 0.02);
    near(model.coefficients.sum, -0.001, 0.0005);
    near(model.coefficients.endsInEight, 0, 0.02);
    near(model.lineScale, 1.5, 0.15);
  });

  it("normalizes relative demand to 1 for the average drawn line", () => {
    const model = fitCrowdModel(draws);
    const mean = draws.reduce((sum, draw) => sum + relativeDemand(model, draw.numbers), 0) / draws.length;
    near(mean, 1, 1e-9);
    assert.ok(scoreLine(model, [1, 2, 3, 4, 5, 6]).relativeDemand > 1.5);
    assert.ok(scoreLine(model, [38, 40, 42, 44, 47, 49]).relativeDemand < 0.7);
    assert.ok(scoreLine(model, [38, 40, 42, 44, 47, 49]).crowdScore < 0);
  });

  it("is walk-forward safe: draws on or after the cutoff are ignored", () => {
    const cutoff = draws[200].drawDate;
    const tampered = draws.map((draw, index) => (index >= 200
      ? { ...draw, prizes: draw.prizes.map((prize) => ({ ...prize, winningUnits: (prize.winningUnits ?? 0) * 50 })) }
      : draw));
    assert.deepEqual(fitCrowdModel(tampered, cutoff), fitCrowdModel(draws, cutoff));
    assert.equal(fitCrowdModel(draws, cutoff).trainedDraws, 200);
  });

  it("falls back to the prior with too little history", () => {
    assert.equal(fitCrowdModel(draws.slice(0, 10)), PRIOR_CROWD_MODEL);
  });

  it("validates out of sample", () => {
    const validation = validateCrowdModel(draws, 100);
    assert.equal(validation.draws, 200);
    assert.ok(validation.r2Target > 0.8, `r2Target ${validation.r2Target}`);
    assert.ok(validation.r2Tier3 > 0.8, `r2Tier3 ${validation.r2Tier3}`);
  });
});

describe("1st-prize sharing", () => {
  it("matches the closed form for one full unit and caps at the whole fund", () => {
    for (const lambda of [0.1, 0.35, 1.3]) near(expectedFundShare(1, lambda), (1 - Math.exp(-lambda)) / lambda, 1e-9);
    assert.equal(expectedFundShare(0.5, 0), 0.5); // a lone HK$5 winner gets half the fund
    assert.equal(expectedFundShare(1, 0), 1);
    assert.ok(expectedFundShare(25, 0.4) < 1 && expectedFundShare(25, 0.4) > 0.98);
    assert.ok(expectedFundShare(0.5, 0.15) > expectedFundShare(0.5, 0.35));
  });

  it("lowers expected payout but leaves win probabilities alone", () => {
    const model = fitCrowdModel(syntheticDraws(300));
    const assumptions: FirstPrizeSharingAssumptions = {
      fundHkd: 13_000_000,
      fundSource: "published-estimate",
      expectedTurnoverHkd: 50_000_000,
      turnoverBasis: "test",
      averageLineOtherUnits: 5_000_000 / TOTAL_LINES,
    };
    const prizes = [0, 13_000_000, ...DEFAULT_PRIZE_TABLE.slice(2)];
    for (const id of STRATEGY_IDS) {
      const tickets = buildPortfolio(id, 70, flatCounts, model);
      const result = portfolioCrowd(tickets, model, prizes, assumptions);
      assert.ok(result.expectedPayoutHkd <= result.expectedPayoutNoSharingHkd, id);
      assert.equal(result.perTicket.length, tickets.length);
      const lines = tickets.flatMap(ticketLines).length;
      assert.equal(strategyProbabilities(id, 70, tickets, prizes).firstPrize, lines / TOTAL_LINES);
    }
  });
});

describe("soft birthday feature", () => {
  it("stays in the crowd model as a soft (positive-weight) feature, not a hard rule", () => {
    assert.ok(CROWD_FEATURES.includes("birthday"));
    assert.ok(PRIOR_CROWD_MODEL.coefficients.birthday > 0);
  });
});

describe("seeded sampling helpers", () => {
  it("hash and RNG are deterministic and seed-sensitive", () => {
    assert.equal(hashSeed("draw-26/130"), hashSeed("draw-26/130"));
    assert.notEqual(hashSeed("a"), hashSeed("b"));
    const draw = (seed: number) => Array.from({ length: 5 }, createRng(seed));
    assert.deepEqual(draw(42), draw(42));
    assert.notDeepEqual(draw(42), draw(43));
    for (const value of draw(7)) assert.ok(value >= 0 && value < 1);
  });

  it("weighted sampling returns distinct items and favours heavy weights", () => {
    const random = createRng(1);
    let heavy = 0;
    for (let trial = 0; trial < 400; trial++) {
      const picked = weightedSample(["a", "b", "c"], [8, 1, 1], 2, random);
      assert.equal(new Set(picked).size, 2);
      if (picked[0] === "a") heavy++;
    }
    assert.ok(heavy > 260, `heavy first ${heavy}/400`);
  });

  it("the low-demand band keeps demand ≤ max(LOW_DEMAND_BAND, best × 1.15)", () => {
    assert.equal(LOW_DEMAND_BAND, 0.5);
    const tight = lowDemandBand([0.7, 0.8, 0.81, 1.2].map((demand, item) => ({ item, demand })));
    assert.deepEqual(tight.map((entry) => entry.item), [0, 1]);
    const floor = lowDemandBand([0.2, 0.45, 0.5, 0.51].map((demand, item) => ({ item, demand })));
    assert.deepEqual(floor.map((entry) => entry.item), [0, 1, 2]);
  });
});

describe("jackpot samples the low-demand band", () => {
  const model = fitCrowdModel(syntheticDraws(300));
  const linesOf = (id: (typeof STRATEGY_IDS)[number], budget: number, seed?: number) =>
    buildPortfolio(id, budget, flatCounts, model, seed).flatMap(ticketLines);
  const meanDemand = (lines: number[][]) => lines.reduce((sum, line) => sum + relativeDemand(model, line), 0) / lines.length;
  const seeds = [1, 2, 3, 7, 11, 42, 99, 2026];

  it("is reproducible: same model, budget and seed give identical lines", () => {
    for (const budget of [10, 70, 230]) {
      for (const seed of [1, 42]) {
        assert.deepEqual(jackpotTickets(budget, model, seed), jackpotTickets(budget, model, seed), `${budget}/${seed}`);
        assert.deepEqual(linesOf("jackpot", budget, seed), linesOf("jackpot", budget, seed));
      }
    }
    assert.deepEqual(jackpotTickets(70, model), jackpotTickets(70, model)); // unseeded is still stable
  });

  it("different seeds usually pick different banker sets at HK$70", () => {
    const pairs: [number, number][] = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12]];
    const bankers = (seed: number) => jackpotTickets(70, model, seed).map((ticket) => ticket.bankers.join(","));
    const differing = pairs.filter(([left, right]) => bankers(left).join("|") !== bankers(right).join("|")).length;
    assert.ok(differing >= pairs.length - 1, `only ${differing}/${pairs.length} seed pairs differ`);
  });

  it("keeps lines well below average demand and below any-prize", () => {
    for (const budget of [10, 70, 230]) {
      const anyPrize = meanDemand(linesOf("anyPrize", budget));
      for (const seed of seeds) {
        const jackpot = meanDemand(linesOf("jackpot", budget, seed));
        assert.ok(jackpot < 0.8, `jackpot demand ${jackpot} at ${budget}/${seed}`);
        assert.ok(jackpot < anyPrize, `jackpot ${jackpot} vs anyPrize ${anyPrize} at ${budget}/${seed}`);
        assert.ok(Math.log2(jackpot) < 0, "crowd score should be negative");
      }
    }
  });

  it("never repeats a line and spends the budget in HK$5 lines", () => {
    for (const budget of [10, 70, 230, 1000]) {
      for (const seed of seeds) {
        const lines = linesOf("jackpot", budget, seed).map((line) => line.join(","));
        assert.equal(new Set(lines).size, lines.length, `${budget}/${seed} repeats a line`);
        assert.equal(lines.length, Math.floor(budget / 5));
      }
    }
  });

  it("spreads bankers across low/mid/high thirds instead of one high block", () => {
    const thirdsHit = (bankers: number[]) => new Set(bankers.map(spectrumThird)).size;
    for (const seed of seeds) {
      const [ticket] = jackpotTickets(70, model, seed);
      assert.ok(thirdsHit(ticket.bankers) >= 2, `seed ${seed} bankers ${ticket.bankers.join(",")} only cover one third`);
    }
    // Helper: with equal weights in every third, five picks cover all three thirds.
    const flat = Array.from({ length: 49 }, (_, index) => ({ id: index + 1, weight: 1 }));
    const covered = new Set(sampleSpreadBankers(flat, 5, createRng(9)).map(spectrumThird));
    assert.equal(covered.size, 3);
  });
});

describe("recommend API crowd fields", () => {
  const snapshot: MarkSixSnapshot = JSON.parse(readFileSync(join(process.cwd(), "data", "mark-six.json"), "utf8"));
  const latest = snapshot.draws.reduce((max, draw) => (draw.drawDate > max ? draw.drawDate : max), "");
  const now = Date.parse(`${latest}T23:59:00+08:00`);

  it("reports crowd scores, sharing, and both expected-payout views", () => {
    const response = recommend(snapshot, 70, 100, now);
    assert.equal(response.crowdModel.source, "fitted");
    assert.ok(response.crowdModel.trainedThrough! <= latest);
    assert.ok(response.prizeAssumptions.firstPrizeSharing.fundHkd > 0);
    const jackpot = response.strategies.find((strategy) => strategy.id === "jackpot")!;
    assert.ok(jackpot.crowd.relativeDemand < 1);
    assert.ok(jackpot.crowd.crowdScore < 0);
    assert.match(jackpot.crowd.sharingDiscountNote, /odds are unchanged/i);
    assert.ok(jackpot.ticketPlan.every((ticket) => ticket.crowd && ticket.crowd.relativeDemand > 0));
    assert.ok(jackpot.rationale.some((note) => /Odds are unchanged/.test(note)));
    for (const strategy of response.strategies) {
      assert.ok(strategy.expectedPayoutHkd <= strategy.expectedPayoutNoSharingHkd, strategy.id);
      assert.ok(strategy.firstPrizeSharing.expectedFundShare > 0 && strategy.firstPrizeSharing.expectedFundShare <= 1);
    }
  });
});
