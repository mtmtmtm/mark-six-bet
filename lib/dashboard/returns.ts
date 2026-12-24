import type { BacktestViewMode } from "@/lib/dashboard/format";
import type {
  DrawGate,
  GateSeries,
  MoneyStats,
  NormalizedBacktest,
  NormalizedStrategy,
  PathExpected,
  ReturnBand,
  TierHit,
} from "@/lib/dashboard/types";

const BANDS: readonly { id: ReturnBand["id"]; label: string; tiers: readonly number[] }[] = [
  { id: "seventh", label: "7th", tiers: [7] },
  { id: "mid", label: "4th–6th", tiers: [4, 5, 6] },
  { id: "top", label: "1st–3rd", tiers: [1, 2, 3] },
];

function tierIndex(label: string): number | null {
  const match = /^(\d+)/.exec(label.trim());
  if (!match) return null;
  const tier = Number(match[1]);
  return tier >= 1 && tier <= 7 ? tier : null;
}

/** Group prize divisions into 7th, 4th–6th, and 1st–3rd. Null when no tier labels match. */
export function returnBands(tiers: readonly TierHit[]): ReturnBand[] | null {
  const numbered = tiers.flatMap((tier) => {
    const index = tierIndex(tier.label);
    return index === null ? [] : [{ tier, index }];
  });
  if (numbered.length === 0) return null;
  const knowDraws = numbered.some((item) => item.tier.drawWins !== null);
  const knowPayout = numbered.some((item) => item.tier.payoutHkd !== null);
  return BANDS.map((band) => {
    const parts = numbered.filter((item) => band.tiers.includes(item.index));
    return {
      id: band.id,
      label: band.label,
      count: parts.reduce((sum, item) => sum + item.tier.count, 0),
      drawWins: knowDraws ? parts.reduce((sum, item) => sum + (item.tier.drawWins ?? 0), 0) : null,
      payoutHkd: knowPayout ? parts.reduce((sum, item) => sum + (item.tier.payoutHkd ?? 0), 0) : null,
    };
  });
}

export function returnGloss(ratio: number | null): string | null {
  if (ratio === null) return null;
  if (ratio < 1) return "Expected return below stake";
  if (ratio > 1) return "Expected return above stake, after estimated prize sharing";
  return "Expected return matches stake";
}

/** Stake the desk should show. Skip always recommends HK$0. */
export function recommendedStakeHkd(
  strategy: Pick<NormalizedStrategy, "recommendedStakeHkd" | "stakeHkd" | "budgetHkd">,
  gate: DrawGate | null,
): number | null {
  if (gate?.action === "skip") return 0;
  if (strategy.recommendedStakeHkd !== null) return strategy.recommendedStakeHkd;
  if (strategy.stakeHkd !== null) return strategy.stakeHkd;
  return strategy.budgetHkd;
}

function tierNumber(label: string): number | null {
  return tierIndex(label);
}

/** Honest note about how much past P&L depends on rare prizes. Counts come from the record. */
export function pastResultsLuckNote(tiers: readonly TierHit[], drawCount: number | null): string | null {
  if (drawCount === null || drawCount <= 0) return null;
  const draws = drawCount.toLocaleString("en-HK");
  if (tiers.length === 0) {
    return `Past results over ${draws} draws can swing on rare prizes.`;
  }
  const top = tiers.filter((tier) => {
    const index = tierNumber(tier.label);
    return index !== null && index <= 4;
  });
  const knowDraws = top.some((tier) => tier.drawWins !== null);
  const hits = knowDraws
    ? top.reduce((sum, tier) => sum + (tier.drawWins ?? 0), 0)
    : top.reduce((sum, tier) => sum + tier.count, 0);
  if (hits === 0) {
    return `No 4th prize or better in ${draws} draws, so past results are mostly luck.`;
  }
  const hitLabel = hits.toLocaleString("en-HK");
  const unit = knowDraws
    ? (hits === 1 ? "draw" : "draws")
    : (hits === 1 ? "winning line" : "winning lines");
  return `4th prize or better appeared in ${hitLabel} ${unit} across ${draws} draws. Past results still swing on rare prizes.`;
}

/** The unique below-stake plan with the highest expected return, when several can be compared. */
export function leastNegativeId(strategies: readonly NormalizedStrategy[]): string | null {
  const ranked = strategies.flatMap((strategy) => {
    const ratio = strategy.expectedReturn.ratio;
    return ratio !== null && ratio < 1 ? [{ id: strategy.id, ratio }] : [];
  });
  if (ranked.length < 2) return null;
  const best = ranked.reduce((left, right) => (right.ratio > left.ratio ? right : left));
  const tied = ranked.filter((item) => item.ratio === best.ratio);
  return tied.length === 1 ? best.id : null;
}

export function allBelowStake(strategies: readonly NormalizedStrategy[]): boolean {
  const ratios = strategies.flatMap((strategy) => (
    strategy.expectedReturn.ratio === null ? [] : [strategy.expectedReturn.ratio]
  ));
  return ratios.length > 0 && ratios.every((ratio) => ratio < 1);
}

export function hasGateSeries(strategy: NormalizedBacktest): boolean {
  const series = strategy.gateSeries;
  if (!series) return false;
  return series.points.length > 0
    || series.skippedDraws !== null
    || series.stats.roi !== null
    || series.stats.netPnlHkd !== null
    || series.expected !== null;
}

export function pathExpectedForView(
  strategy: NormalizedBacktest,
  viewMode: BacktestViewMode,
): PathExpected | null {
  if (viewMode === "gate" && strategy.gateSeries?.expected) return strategy.gateSeries.expected;
  return strategy.alwaysExpected;
}

/** Stats shown for the selected backtest view. Falls back to always-play if gate data is missing. */
export function displayStats(
  strategy: NormalizedBacktest,
  viewMode: BacktestViewMode,
): { stats: MoneyStats; gate: GateSeries | null; usingGate: boolean; expected: PathExpected | null } {
  const gate = strategy.gateSeries;
  if (viewMode === "gate" && gate && hasGateSeries(strategy)) {
    return { stats: gate.stats, gate, usingGate: true, expected: gate.expected ?? strategy.alwaysExpected };
  }
  return { stats: strategy.stats, gate, usingGate: false, expected: strategy.alwaysExpected };
}
