import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TOTAL_LINES } from "./combinatorics";
import { expectedFundShare, PRIOR_CROWD_MODEL } from "./crowd";
import { DEFAULT_PRIZE_TABLE, expectedPayout } from "./probability";
import { portfolioCrowd, pricingDemand, type FirstPrizeSharingAssumptions } from "./sharing";
import type { Ticket } from "./types";

const assumptions: FirstPrizeSharingAssumptions = {
  fundHkd: 100_000_000, fundSource: "published-estimate",
  expectedTurnoverHkd: 10 * TOTAL_LINES, turnoverBasis: "test", averageLineOtherUnits: 1,
};
const ticket: Ticket = { kind: "banker", bankers: [1, 2, 3, 4, 5], legs: [6, 7], lineStakeHkd: 5 };
function constantDemand(value: number) {
  const coefficients = { birthday: 0, month: 0, consecutivePairs: 0, endsInEight: 0, sameLastDigitPairs: 0, sum: 0 };
  return { ...PRIOR_CROWD_MODEL, coefficients, intercept: 0, normalizer: 1 / value };
}

describe("line sharing", () => {
  it("prices half units with less dilution per dollar, preserving the half-fund maximum", () => {
    const prices = [0, assumptions.fundHkd, 0, 0, 0, 0, 0, 0];
    const half = portfolioCrowd([ticket], constantDemand(1), prices, assumptions);
    const full = portfolioCrowd([{ ...ticket, lineStakeHkd: 10 }], constantDemand(1), prices, assumptions);
    assert.ok(Math.abs(half.expectedPayoutHkd - 2 * expectedFundShare(0.5, 1) * prices[1] / TOTAL_LINES) < 1e-10);
    assert.ok(half.expectedPayoutHkd * 2 > full.expectedPayoutHkd);
    assert.ok(half.sharing.expectedFundShare <= 0.5);
    assert.ok(half.expectedPayoutHkd < half.expectedPayoutNoSharingHkd);
  });

  it("shrinks low demand for all shared tiers and preserves the paid-pool baseline at demand 1", () => {
    assert.equal(pricingDemand(0.65), 0.65 ** 0.65);
    assert.equal(pricingDemand(1.2), 1.2);
    const noFirst = { ...assumptions, fundHkd: 0 };
    for (const tier of [2, 3, 4]) {
      const prizes = DEFAULT_PRIZE_TABLE.map((value, index) => index === tier ? value : 0);
      const score = (demand: number) => portfolioCrowd([ticket], constantDemand(demand), prizes, noFirst);
      const average = score(1).expectedPayoutHkd;
      const low = score(0.65);
      assert.ok(Math.abs(low.sharing.expectedOtherWinningUnits - pricingDemand(0.65)) < 0.0001);
      assert.ok(Math.abs(average - expectedPayout([ticket], prizes)) < 1e-10);
      if (tier === 4) assert.equal(low.expectedPayoutHkd, average);
      else {
        assert.ok(low.expectedPayoutHkd > average);
        assert.ok(score(1.2).expectedPayoutHkd < average);
      }
    }
  });
});
