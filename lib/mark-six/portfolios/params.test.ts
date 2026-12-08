import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { portfolioParams } from "./params";
import { DEFAULT_BUDGET_HKD, MAX_BUDGET_HKD, MIN_BUDGET_HKD } from "./strategies";

function budgetOf(params: URLSearchParams): number {
  const parsed = portfolioParams(params);
  assert.equal("error" in parsed, false);
  if ("error" in parsed) return NaN;
  return parsed.budgetHkd;
}

describe("portfolioParams budget", () => {
  it("uses the shared default when budget is omitted", () => {
    const parsed = portfolioParams(new URLSearchParams());
    assert.equal("error" in parsed, false);
    if ("error" in parsed) return;
    assert.equal(parsed.budgetHkd, DEFAULT_BUDGET_HKD);
    assert.equal(parsed.budgetHkd, 20);
    assert.equal(parsed.window, 100);
  });

  it("accepts the default and the inclusive bounds", () => {
    assert.equal(MIN_BUDGET_HKD, 10);
    assert.equal(MAX_BUDGET_HKD, 1000);
    for (const budget of [MIN_BUDGET_HKD, DEFAULT_BUDGET_HKD, MAX_BUDGET_HKD]) {
      assert.equal(budgetOf(new URLSearchParams({ budget: String(budget) })), budget);
    }
  });

  it("rejects budgets outside 10–1000", () => {
    for (const budget of ["5", "9", "1001", "5000", "0", "20.5", "abc"]) {
      const parsed = portfolioParams(new URLSearchParams({ budget }));
      assert.equal("budgetHkd" in parsed, false);
      assert.equal("error" in parsed, true);
    }
  });
});
