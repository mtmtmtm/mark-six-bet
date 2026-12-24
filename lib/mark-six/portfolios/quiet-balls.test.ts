import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { chronological, hotToCold, mainFrequencies } from "../analysis/frequency";
import type { MarkSixSnapshot } from "../types";
import { PRIOR_CROWD_MODEL, fitCrowdModel, relativeDemand } from "./crowd";
import { createRng, sampleQuietAssignment, spectrumThird } from "./numbers";
import { DEFAULT_PRIZE_TABLE, evaluatePortfolio } from "./probability";
import { recommend } from "./recommend";
import { buildPortfolio, optimalBreakevenShape, strategyProbabilities } from "./strategies";
import { ticketLines } from "./tickets";
import type { Ticket } from "./types";

const snapshot: MarkSixSnapshot = JSON.parse(readFileSync(join(process.cwd(), "data", "mark-six.json"), "utf8"));
const ordered = chronological(snapshot.draws);
const model = fitCrowdModel(ordered);
const counts = mainFrequencies(ordered.slice(-100));
const seeds = [1, 2, 3, 7, 42, 2026];
const COVERAGE = ["anyPrize", "breakeven"] as const;

const meanDemand = (tickets: readonly Ticket[]) => {
  const demands = tickets.flatMap(ticketLines).map((line) => relativeDemand(model, line));
  return demands.reduce((sum, demand) => sum + demand, 0) / demands.length;
};

// Frozen copy of the ball choice this replaced: hot/cold order on the same structures.
function hotColdTickets(id: (typeof COVERAGE)[number], budgetHkd: number): Ticket[] {
  const ranking = hotToCold(counts);
  const rank = new Map(ranking.map((ball, index) => [ball, index]));
  const byRank = (group: number[]) => [...group].sort((left, right) => rank.get(left)! - rank.get(right)!);
  if (id === "breakeven") {
    const { kind, bankerCount, selections, ticketCount, lineStakeHkd } = optimalBreakevenShape(budgetHkd);
    const alternating = ranking.map((_, index) => (index % 2 ? ranking[48 - (index - 1) / 2] : ranking[index / 2]));
    return Array.from({ length: ticketCount }, (_, index) => {
      const group = byRank(Array.from({ length: selections }, (_, position) => alternating[position * ticketCount + index]));
      return { kind, bankers: group.slice(0, bankerCount), legs: group.slice(bankerCount), lineStakeHkd };
    });
  }
  return Array.from({ length: Math.min(Math.floor(budgetHkd / 10), 168) }, (_, index) => {
    const parallelClass = Math.floor((index % 56) / 7);
    const offset = (index % 56) % 7;
    const group = byRank(Array.from({ length: 7 }, (_, x) =>
      parallelClass === 0 ? ranking[x * 7 + offset] : ranking[(((parallelClass - 1) * x + offset) % 7) * 7 + x],
    ));
    const legStart = 5 - 2 * Math.floor(index / 56);
    const legs = group.slice(legStart, legStart + 2);
    return { kind: "banker", bankers: group.filter((ball) => !legs.includes(ball)), legs, lineStakeHkd: 5 };
  });
}

/**
 * For each of the 49 balls, which tickets hold it and in which role. Two
 * portfolios with the same multiset of roles (and stakes) are the same up to
 * renaming balls, and renaming balls cannot change a hit probability.
 */
function structureOf(tickets: readonly Ticket[]) {
  const roles = Array.from({ length: 49 }, (_, index) =>
    tickets.map((ticket) => (ticket.bankers.includes(index + 1) ? "B" : ticket.legs.includes(index + 1) ? "L" : "-")).join(""),
  );
  return { roles: roles.sort(), stakes: tickets.map(({ kind, lineStakeHkd }) => `${kind}@${lineStakeHkd}`) };
}

describe("quiet balls leave the odds alone", () => {
  for (const id of COVERAGE) {
    it(`${id} is the old hot/cold portfolio with the balls renamed`, () => {
      for (const budget of [10, 15, 20, 30, 40, 55, 70, 80, 100, 230, 400, 570, 1000]) {
        const before = structureOf(hotColdTickets(id, budget));
        for (const seed of seeds) {
          assert.deepEqual(structureOf(buildPortfolio(id, budget, model, seed)), before, `${id} at ${budget}/${seed}`);
        }
      }
    });
  }

  it("gives exactly the same probabilities where enumeration is exact", () => {
    for (const id of COVERAGE) {
      for (const budget of [10, 20, 30, 40, 70]) {
        const before = evaluatePortfolio(hotColdTickets(id, budget), DEFAULT_PRIZE_TABLE, budget);
        const after = evaluatePortfolio(buildPortfolio(id, budget, model, 5), DEFAULT_PRIZE_TABLE, budget);
        assert.equal(before.method, "exact");
        assert.deepEqual(after, before, `${id} at ${budget}`);
      }
    }
  });

  it("reports simulated odds that do not depend on which balls were drawn", () => {
    const prizes = (first: number) => [0, first, ...DEFAULT_PRIZE_TABLE.slice(2)];
    const one = strategyProbabilities("anyPrize", 100, buildPortfolio("anyPrize", 100, model, 1), prizes(8_000_000));
    const two = strategyProbabilities("anyPrize", 100, buildPortfolio("anyPrize", 100, model, 2), prizes(8_000_001));
    assert.equal(one.method, "monte-carlo");
    assert.deepEqual(two, one);
  });
});

describe("quiet balls lower crowd demand", () => {
  it("beats the hot/cold choice at every budget, by less when all 49 balls are used", () => {
    for (const id of COVERAGE) {
      for (const budget of [10, 20, 40, 70, 100, 230, 1000]) {
        const before = meanDemand(hotColdTickets(id, budget));
        for (const seed of seeds) {
          const after = meanDemand(buildPortfolio(id, budget, model, seed));
          assert.ok(after < before, `${id} at ${budget}/${seed}: ${after} vs ${before}`);
          // The low/mid/high spread can sit slightly above the 0.5 band.
          if (budget <= 20) assert.ok(after <= 0.52, `${id} at ${budget}/${seed}: ${after}`);
        }
      }
    }
    assert.ok(meanDemand(buildPortfolio("anyPrize", 70, model, 1)) > meanDemand(buildPortfolio("anyPrize", 20, model, 1)));
  });

  it("samples different lines per seed, reproducibly, without banning birthday numbers", () => {
    for (const id of COVERAGE) {
      const lines = Array.from({ length: 60 }, (_, seed) => buildPortfolio(id, 10, model, seed).flatMap(ticketLines));
      assert.deepEqual(buildPortfolio(id, 10, model, 9).flatMap(ticketLines), lines[9]);
      const distinct = new Set(lines.flat().map((line) => line.join(",")));
      assert.ok(distinct.size > 60, `${id} only gave ${distinct.size} distinct lines`);
      assert.ok(lines.flat(2).some((ball) => ball <= 31), `${id} never used a ball ≤ 31`);
    }
    assert.notDeepEqual(buildPortfolio("anyPrize", 20, model, 4), buildPortfolio("breakeven", 20, model, 4));
  });

  it("spreads every ticket's bankers across the low, mid and high thirds", () => {
    for (const id of COVERAGE) {
      for (const budget of [10, 20, 40, 70, 200]) {
        for (const seed of seeds) {
          for (const { bankers, legs } of buildPortfolio(id, budget, model, seed)) {
            const spread = bankers.length >= 3 ? bankers : [...bankers, ...legs];
            assert.equal(new Set(spread.map(spectrumThird)).size, 3, `${id} at ${budget}/${seed}: ${spread.join(" ")}`);
          }
        }
      }
    }
  });

  it("maps every slot to one ball and keeps exact whole-line demand inside the band", () => {
    const random = createRng(3);
    const lines = Array.from({ length: 12 }, () => {
      const pool = Array.from({ length: 49 }, (_, index) => index + 1);
      return Array.from({ length: 6 }, () => pool.splice(Math.floor(random() * pool.length), 1)[0]);
    });
    for (const crowd of [model, PRIOR_CROWD_MODEL]) {
      const demandOf = (ballAt: readonly number[]) =>
        lines.reduce((sum, line) => sum + relativeDemand(crowd, line.map((slot) => ballAt[slot])), 0) / lines.length;
      const identity = Array.from({ length: 50 }, (_, index) => index);
      for (const seed of seeds) {
        const ballAt = sampleQuietAssignment(lines, crowd, seed);
        assert.deepEqual([...ballAt].sort((left, right) => left - right), identity);
        assert.ok(demandOf(ballAt) < demandOf(identity));
      }
    }
  });
});

describe("recommended stake follows the draw gate", () => {
  const upcoming = (estimatedFirstPrizeHkd: number) => recommend({
    ...snapshot,
    schedule: [{
      id: "2099-001", drawNo: "99/001", drawDate: "2099-01-01", drawAt: "2099-01-01T21:30:00+08:00", drawTimeSource: "published",
      salesCloseAt: null, isSnowball: false, snowballCode: null, snowballName: null, estimatedFirstPrizeHkd, jackpotHkd: null,
    }],
  }, 40, 100, Date.parse("2098-12-31"));

  it("is zero on a skip but keeps the plan visible", () => {
    const response = upcoming(8_000_000);
    assert.equal(response.upcomingDraw?.gate?.action, "skip");
    for (const strategy of response.strategies) {
      assert.equal(strategy.recommendedStakeHkd, 0);
      assert.ok(strategy.stakeHkd > 0 && strategy.ticketPlan.length > 0);
      assert.match(strategy.rationale[0], /says skip/);
    }
  });

  it("is the full plan stake when the gate plays", () => {
    const response = upcoming(200_000_000);
    assert.notEqual(response.upcomingDraw?.gate?.action, "skip");
    for (const strategy of response.strategies) assert.equal(strategy.recommendedStakeHkd, strategy.stakeHkd);
  });
});
