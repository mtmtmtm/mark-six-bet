import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prizeTierForMatches, type SixNumbers } from "../rules";
import type { Draw } from "../types";
import { runBacktest } from "../pnl/backtest";
import { DEFAULT_PRIZE_TABLE, evaluatePortfolio, mulberry32 } from "./probability";
import { PRIOR_CROWD_MODEL, relativeDemand, scoreLine } from "./crowd";
import { STRATEGY_IDS, buildPortfolio, jackpotTickets, optimalBreakevenShape } from "./strategies";
import { emptyTierCounts, scoreTicket, ticketCost, ticketError, ticketLines } from "./tickets";
import type { Ticket } from "./types";

const range = (start: number, length: number) => Array.from({ length }, (_, index) => start + index);
const single = (start: number, stake = 10): Ticket => ({ kind: "single", bankers: [], legs: range(start, 6), lineStakeHkd: stake });
const multiple = (start: number, size: number, stake = 5): Ticket => ({ kind: "multiple", bankers: [], legs: range(start, size), lineStakeHkd: stake });
const fiveTwo = (start: number): Ticket => ({ kind: "banker", bankers: range(start, 5), legs: range(start + 5, 2), lineStakeHkd: 5 });
const near = (actual: number, expected: number, tolerance = 5e-5) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const flatCounts = new Array(50).fill(0);

describe("probabilities match the strategy notes", () => {
  it("any-prize table for HK$70", () => {
    near(evaluatePortfolio([multiple(1, 7, 10)], DEFAULT_PRIZE_TABLE, 70).anyPrize, 0.0310, 5e-4);
    near(evaluatePortfolio([multiple(1, 7), multiple(8, 7)], DEFAULT_PRIZE_TABLE, 70).anyPrize, 0.0618, 5e-4);
    near(evaluatePortfolio(range(0, 7).map((i) => single(1 + 6 * i)), DEFAULT_PRIZE_TABLE, 70).anyPrize, 0.1299, 5e-4);
    const best = evaluatePortfolio(range(0, 7).map((i) => fiveTwo(1 + 7 * i)), DEFAULT_PRIZE_TABLE, 70);
    near(best.anyPrize, 0.1866, 5e-4);
    near(best.firstPrize, 14 / 13_983_816, 1e-12);
  });

  it("breakeven ceiling of 4 disjoint singles", () => {
    near(evaluatePortfolio(range(0, 4).map((i) => single(1 + 6 * i)), DEFAULT_PRIZE_TABLE, 40).breakeven, 0.0744, 5e-4);
  });

  it("Monte Carlo agrees with exact enumeration", () => {
    const tickets = range(0, 7).map((i) => fiveTwo(1 + 7 * i));
    const exact = evaluatePortfolio(tickets, DEFAULT_PRIZE_TABLE, 70);
    const simulated = evaluatePortfolio(tickets, DEFAULT_PRIZE_TABLE, 70, { forceMonteCarlo: true, samples: 50_000 });
    const standardError = Math.sqrt((exact.anyPrize * (1 - exact.anyPrize)) / 50_000);
    assert.equal(simulated.method, "monte-carlo");
    assert.ok(Math.abs(simulated.anyPrize - exact.anyPrize) < 4 * standardError);
  });
});

describe("ticket scoring", () => {
  it("combinatorial tier counts equal line-by-line scoring", () => {
    const random = mulberry32(7);
    const shapes: [number, number][] = [[0, 6], [0, 7], [0, 9], [5, 2], [5, 6], [4, 5], [2, 7], [1, 8]];
    for (let trial = 0; trial < 400; trial++) {
      const balls = range(1, 49).sort(() => random() - 0.5);
      const [bankerCount, legCount] = shapes[trial % shapes.length];
      const ticket: Ticket = {
        kind: bankerCount ? "banker" : legCount === 6 ? "single" : "multiple",
        bankers: balls.slice(0, bankerCount),
        legs: balls.slice(bankerCount, bankerCount + legCount),
        lineStakeHkd: legCount === 6 && !bankerCount ? 10 : 5,
      };
      // Bias draws toward the ticket so higher tiers are exercised.
      const pool = [...ticket.bankers, ...ticket.legs, ...balls.slice(bankerCount + legCount)];
      const pickFrom = random() < 0.7 ? pool.slice(0, Math.max(9, bankerCount + legCount)) : pool;
      const drawn = [...pickFrom].sort(() => random() - 0.5).slice(0, 7);
      const main = new Set(drawn.slice(0, 6));
      const extra = drawn[6];

      const expected = emptyTierCounts();
      for (const line of ticketLines(ticket)) {
        const tier = prizeTierForMatches(line.filter((ball) => main.has(ball)).length, line.includes(extra));
        if (tier) expected[tier]++;
      }
      assert.deepEqual(scoreTicket(ticket, main, extra), expected);
    }
  });
});

describe("strategy portfolios", () => {
  it("are legal, within budget, and never repeat a line", () => {
    for (const budget of [10, 15, 20, 30, 40, 55, 70, 100, 230, 400, 1000]) {
      for (const id of STRATEGY_IDS) {
        const tickets = buildPortfolio(id, budget, flatCounts);
        assert.ok(tickets.length > 0, `${id} at ${budget}`);
        for (const ticket of tickets) assert.equal(ticketError(ticket), null, `${id} at ${budget}`);
        const stake = tickets.reduce((sum, ticket) => sum + ticketCost(ticket), 0);
        assert.ok(stake <= budget, `${id} at ${budget} spends ${stake}`);
        const lines = tickets.flatMap(ticketLines).map((line) => line.join(","));
        assert.equal(new Set(lines).size, lines.length, `${id} at ${budget} repeats a line`);
        if (id === "jackpot") assert.equal(lines.length, Math.floor(budget / 5));
      }
    }
  });

  it("any-prize covers all 49 balls with 7 disjoint tickets at HK$70", () => {
    const tickets = buildPortfolio("anyPrize", 70, flatCounts);
    const balls = tickets.flatMap((ticket) => [...ticket.bankers, ...ticket.legs]);
    assert.equal(tickets.length, 7);
    assert.equal(new Set(balls).size, 49);
  });

  it("breakeven follows the budget tiers", () => {
    const describe = (budget: number) => {
      const shape = optimalBreakevenShape(budget);
      return `${shape.ticketCount}x${shape.kind}:${shape.bankerCount}/${shape.selections}@${shape.lineStakeHkd}`;
    };
    assert.equal(describe(10), "1xbanker:5/7@5");
    assert.equal(describe(20), "2xbanker:5/7@5");
    assert.equal(describe(30), "3xsingle:0/6@10");
    assert.equal(describe(40), "4xsingle:0/6@10");
    assert.equal(describe(70), "2xmultiple:0/7@5");
    assert.equal(describe(400), "4xsingle:0/6@100");
    near(optimalBreakevenShape(10).probability, 0.0268, 5e-4);
    near(optimalBreakevenShape(20).probability, 0.0536, 5e-4);
    near(optimalBreakevenShape(30).probability, 0.0558, 5e-4);
  });

  it("jackpot leans away from birthday numbers without banning them", () => {
    // Soft preference: a quiet ball ≤ 31 may be sampled, but lines stay below average demand.
    for (const seed of [1, 2, 3, 42]) {
      const tickets = buildPortfolio("jackpot", 70, flatCounts, PRIOR_CROWD_MODEL, seed);
      const lines = tickets.flatMap(ticketLines);
      const mean = lines.reduce((sum, line) => sum + relativeDemand(PRIOR_CROWD_MODEL, line), 0) / lines.length;
      assert.ok(mean < 1, `seed ${seed} mean demand ${mean}`);
      assert.ok(scoreLine(PRIOR_CROWD_MODEL, lines[0]).crowdScore < 0.5);
    }
  });

  it("jackpot is reproducible by seed and passes the seed through buildPortfolio", () => {
    assert.deepEqual(buildPortfolio("jackpot", 70, flatCounts, PRIOR_CROWD_MODEL, 5), jackpotTickets(70, PRIOR_CROWD_MODEL, 5));
    assert.deepEqual(buildPortfolio("jackpot", 230, flatCounts, PRIOR_CROWD_MODEL, 9), buildPortfolio("jackpot", 230, flatCounts, PRIOR_CROWD_MODEL, 9));
  });
});

describe("backtest", () => {
  const draw = (id: string, date: string, numbers: number[], special: number): Draw => ({
    id,
    drawNo: id,
    drawDate: date,
    numbers: numbers as unknown as SixNumbers,
    specialNumber: special,
    turnoverHkd: null,
    isSnowball: false,
    snowballCode: null,
    snowballName: null,
    prizes: [1, 2, 3, 4, 5, 6, 7].map((tier) => ({ tier: tier as 1, unitPrizeHkd: tier <= 3 ? 0 : null, winningUnits: 0 })),
  });

  it("stakes every draw, accumulates equity, and only uses past draws", () => {
    const draws = [
      draw("2026-001", "2026-01-01", [1, 2, 3, 4, 5, 6], 7),
      draw("2026-002", "2026-01-03", [10, 20, 30, 40, 41, 42], 43),
      draw("2026-003", "2026-01-05", [11, 21, 31, 44, 45, 46], 47),
    ];
    const result = runBacktest(draws, { budgetHkd: 40, window: 100, from: "2026-01-03" });
    assert.equal(result.drawCount, 2);
    for (const strategy of result.strategies) {
      assert.equal(strategy.equityCurve.length, 2);
      const last = strategy.equityCurve.at(-1)!;
      assert.equal(last.equity, strategy.summary.netPnl);
      assert.equal(strategy.summary.totalStake, strategy.equityCurve.reduce((sum, point) => sum + point.stake, 0));
    }
  });
});
