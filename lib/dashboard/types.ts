import type { ScheduledDraw } from "@/lib/mark-six/types";

export type Tone = "jackpot" | "any" | "even" | "other";

export interface ScheduleResponse {
  schedule: ScheduledDraw[];
  timeZone: string;
  lastScrapeAt: string;
}

export interface PrizeView {
  drawId: string | null;
  drawNo: string | null;
  drawAt: string | null;
  amountHkd: number | null;
  jackpotHkd: number | null;
  currency: string;
  basis: string;
}

export interface NumberCount {
  number: number;
  count: number;
}

export interface HotColdView {
  window: number;
  drawCount: number;
  includeSpecial: boolean;
  hot: NumberCount[];
  cold: NumberCount[];
}

export interface PublicDesk {
  schedule: ScheduleResponse | null;
  prize: PrizeView | null;
  hotCold: HotColdView | null;
  notice: string | null;
}

export interface BallGroup {
  label: string | null;
  balls: number[];
}

export interface StakeSlice {
  label: string;
  stakeHkd: number;
}

export interface ProbabilityItem {
  label: string;
  display: string;
}

export interface NormalizedStrategy {
  id: string;
  label: string;
  tone: Tone;
  budgetHkd: number | null;
  rationale: string | null;
  planText: string | null;
  groups: BallGroup[];
  stakes: StakeSlice[];
  probabilities: ProbabilityItem[];
  combinationCount: number | null;
  hiddenGroupCount: number;
  /** Every ticket line, untruncated, for the slip expand/copy view. */
  slipGroups: BallGroup[];
  expectedReturn: ExpectedReturn;
  crowd: CrowdShare | null;
  /** Plan cost if the tickets were bought. Stays filled on skip. */
  stakeHkd: number | null;
  /** Stake the gate recommends. 0 on skip. Null when the payload omitted it. */
  recommendedStakeHkd: number | null;
}

export interface NormalizedRecommend {
  drawLabel: string | null;
  strategies: NormalizedStrategy[];
  gate: DrawGate | null;
}

export interface EquityPoint {
  drawId: string;
  drawDate: string;
  stake: number | null;
  payout: number | null;
  pnl: number | null;
  equity: number | null;
}

export interface TierHit {
  label: string;
  /** Winning lines (or hit units) in this division. */
  count: number;
  /** Draws with at least one win in this division. */
  drawWins: number | null;
  /** drawWins / drawCount, or null when unknown. */
  rate: number | null;
  /** Money attributed to this division, when the payload has it. */
  payoutHkd: number | null;
}

/** Stake fraction expected back. Missing fields stay null — the UI must not invent a return. */
export interface ExpectedReturn {
  /** Fraction of stake, e.g. 0.54 means HK$54 back per HK$100. */
  ratio: number | null;
  payoutHkd: number | null;
  /** HKD expected back per HK$100 staked. */
  perHundredHkd: number | null;
}

/** Jackpot sharing prior. Present only when the payload carries a score. Odds are unchanged. */
export interface CrowdShare {
  crowdScore: number | null;
  relativeDemand: number | null;
  note: string | null;
}

export type GateAction = "skip" | "play";

/** Next-draw stake gate. Absent when the math engine has not published one. */
export interface DrawGate {
  action: GateAction;
  /** HKD expected back per HK$100, when the payload includes a return figure. */
  perHundredHkd: number | null;
  rationale: string | null;
}

/**
 * Model expectation for one backtest path. Missing or unpublished figures stay null.
 * centsBack is HKD expected back per HK$100 after normalising the payload.
 */
export interface PathExpected {
  payoutHkd: number | null;
  centsBack: number | null;
  /** HKD expected back per HK$100 staked. */
  perHundredHkd: number | null;
  lossPerYearHkd: number | null;
}

export interface ReturnBand {
  id: "seventh" | "mid" | "top";
  label: string;
  /** Winning lines in the band. */
  count: number;
  /**
   * Sum of per-tier draw wins. A draw that hits two prizes in the band is counted twice.
   * Null when the payload has no draw-win counts.
   */
  drawWins: number | null;
  payoutHkd: number | null;
}

/** Backtest restricted to draws the gate would have played. */
export interface GateSeries {
  points: EquityPoint[];
  stats: MoneyStats;
  skippedDraws: number | null;
  expected: PathExpected | null;
}

export interface MoneyStats {
  netPnlHkd: number | null;
  totalStakeHkd: number | null;
  totalPayoutHkd: number | null;
  endingEquityHkd: number | null;
  /** netPnl / totalStake as a fraction (e.g. -0.72 = -72%). */
  roi: number | null;
  drawCount: number | null;
  source: "summary" | "curve";
}

export interface NormalizedBacktest {
  id: string;
  label: string;
  tone: Tone;
  points: EquityPoint[];
  stats: MoneyStats;
  tiers: TierHit[];
  payoutDraws: number;
  payoutKnown: boolean;
  /** Always-play model expectation. Null when the payload omitted it. */
  alwaysExpected: PathExpected | null;
  /** Null when this build has no gate-filtered curve or totals. */
  gateSeries: GateSeries | null;
}

export type LoadFailure = number | "network" | "shape";

export type LoadState<T> =
  | { status: "loading" }
  | { status: "error"; code: LoadFailure }
  | { status: "ready"; data: T };

export interface AlignedRow {
  drawId: string;
  drawDate: string;
  byId: Record<string, EquityPoint | undefined>;
}
