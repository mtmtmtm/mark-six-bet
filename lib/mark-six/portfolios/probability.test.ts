import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Draw } from "../types";
import { DEFAULT_PRIZE_TABLE, estimatePrizeTable, lineTierProbabilities } from "./probability";

function draw(drawDate: string, turnoverHkd: number, units: number | null): Draw {
  return {
    id: drawDate, drawNo: drawDate, drawDate, turnoverHkd,
    numbers: [1, 2, 3, 4, 5, 6], specialNumber: 7, isSnowball: false, snowballCode: null, snowballName: null,
    prizes: [
      { tier: 2, unitPrizeHkd: units ? 1_000_000 : null, winningUnits: units },
      { tier: 3, unitPrizeHkd: 50_000, winningUnits: 100 },
    ],
  };
}

describe("effective second and third dividends", () => {
  const p = lineTierProbabilities();
  it("counts confirmed misses as zero paid and ignores missing results", () => {
    const draws = [
      draw("2024-05-18", 40_000_000, 0.5),
      draw("2024-05-21", 60_000_000, 0),
      draw("2024-05-23", 50_000_000, null),
    ];
    const table = estimatePrizeTable(draws);
    assert.ok(Math.abs(p[2] * table[2] / 10 - 500_000 / 100_000_000) < 1e-12);
    assert.ok(Math.abs(p[3] * table[3] / 10 - 15_000_000 / 150_000_000) < 1e-12);
    assert.equal(estimatePrizeTable([draws[1]])[2], 0);
    assert.deepEqual(estimatePrizeTable([]), DEFAULT_PRIZE_TABLE);
  });

  it("switches to the new pool rules after 12 usable draws from May 21 inclusive", () => {
    const old = draw("2024-05-20", 10_000_000, 3);
    const recent = Array.from({ length: 12 }, (_, i) =>
      draw(new Date(Date.UTC(2024, 4, 21 + i)).toISOString().slice(0, 10), 50_000_000, 1));
    const short = estimatePrizeTable([old, ...recent.slice(0, 11)]);
    const switched = estimatePrizeTable([old, ...recent]);
    assert.ok(short[2] > switched[2]);
    assert.ok(short[3] > switched[3]);
    assert.deepEqual(switched, estimatePrizeTable(recent));
    assert.deepEqual(switched.slice(4), DEFAULT_PRIZE_TABLE.slice(4));
  });
});
