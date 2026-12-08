import { chronological } from "../analysis/frequency";
import { TOTAL_LINES } from "../portfolios/combinatorics";
import { DEFAULT_PRIZE_TABLE, estimatePrizeTable, lineTierProbabilities } from "../portfolios/probability";
import { FULL_UNIT_HKD, PRIZE_TIERS } from "../rules";
import type { Draw, ScheduledDraw } from "../types";

type DrawSignal = Pick<ScheduledDraw, "isSnowball" | "estimatedFirstPrizeHkd" | "jackpotHkd">;
type FundBasis = "published-estimate" | "published-jackpot-floor" | "historical-proxy" | "minimum-fund";
type TurnoverBasis = "comparable-funds" | "comparable-rollovers" | "unavailable";

export interface DrawGate {
  action: "skip" | "small" | "play";
  score: number;
  expectedReturnRatio: number;
  centsBackPer100: number;
  rationale: string[];
  inputs: DrawSignal & {
    rolloverDepth: number;
    firstPrizeFundHkd: number;
    fundBasis: FundBasis;
    forecastTurnoverHkd: number | null;
    turnoverBasis: TurnoverBasis;
    turnoverSampleCount: number;
    expectedWinningUnits: number | null;
    firstPrizeShareFactor: number | null;
    expectedFirstPrizeUnitDividendHkd: number;
    fixedPrizeReturnRatio: number;
  };
}

interface Observation {
  isSnowball: boolean;
  rolloverDepth: number;
  firstPrizeFundHkd: number | null;
  turnoverHkd: number | null;
}

const MIN_COMPARABLE_DRAWS = 5;
const FUND_COMPARABLE_DRAWS = 12;
const MIN_FIRST_PRIZE_FUND_HKD = DEFAULT_PRIZE_TABLE[1];
const SMALL_SCORE = 60;
const PLAY_SCORE = 75;
const tierProbabilities = lineTierProbabilities();
const fixedPrizeReturnRatio = PRIZE_TIERS.reduce(
  (total, { tier, fixedUnitPrizeHkd }) => total + tierProbabilities[tier] * (fixedUnitPrizeHkd ?? 0) / FULL_UNIT_HKD,
  0,
);

const positive = (value: number | null): value is number => value !== null && Number.isFinite(value) && value > 0;
const hkd = (value: number) => `HK$${Math.round(value).toLocaleString("en-US")}`;

function median(values: number[]): number | null {
  values.sort((left, right) => left - right);
  const middle = Math.floor(values.length / 2);
  if (!values.length) return null;
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function comparableDepth<T extends Observation>(observations: readonly T[], rolloverDepth: number): T[] {
  const distance = (item: T) => Math.abs(item.rolloverDepth - rolloverDepth);
  const ranked = [...observations].sort((left, right) => distance(left) - distance(right));
  const cutoff = ranked[MIN_COMPARABLE_DRAWS - 1];
  return cutoff ? ranked.filter((item) => distance(item) <= distance(cutoff)) : ranked;
}

/** E[1 / (1 + X)] for competing full-unit equivalents X ~ Poisson(lambda). */
export function poissonShareFactor(lambda: number): number {
  return lambda === 0 ? 1 : -Math.expm1(-lambda) / lambda;
}

/** Record settled draws oldest first, after evaluating them in a backtest. */
export class DrawGateModel {
  private readonly draws: Draw[] = [];
  private readonly observations: Observation[] = [];
  private rolloverDepth = 0;

  record(draw: Draw) {
    const first = draw.prizes.find(({ tier }) => tier === 1);
    // The published full-unit dividend still represents a full unit when the total winning stake is fractional.
    const firstPrizeFundHkd = first && positive(first.winningUnits) && positive(first.unitPrizeHkd)
      ? first.unitPrizeHkd * Math.max(1, first.winningUnits)
      : null;
    this.observations.push({
      isSnowball: draw.isSnowball,
      rolloverDepth: this.rolloverDepth,
      firstPrizeFundHkd,
      turnoverHkd: draw.turnoverHkd,
    });
    this.draws.push(draw);
    this.rolloverDepth = first?.winningUnits === 0 ? this.rolloverDepth + 1 : 0;
  }

  private estimateFund(signal: DrawSignal): { amount: number; basis: FundBasis } {
    if (positive(signal.estimatedFirstPrizeHkd)) {
      return { amount: signal.estimatedFirstPrizeHkd, basis: "published-estimate" };
    }
    const comparable = comparableDepth(
      this.observations.filter((item) => item.isSnowball === signal.isSnowball && positive(item.firstPrizeFundHkd)),
      this.rolloverDepth,
    );
    const proxy = median(comparable.map((item) => item.firstPrizeFundHkd).filter(positive));
    const modeledFund = Math.max(proxy ?? 0, MIN_FIRST_PRIZE_FUND_HKD);
    if (positive(signal.jackpotHkd) && signal.jackpotHkd > modeledFund) {
      return { amount: signal.jackpotHkd, basis: "published-jackpot-floor" };
    }
    return proxy === null
      ? { amount: modeledFund, basis: "minimum-fund" }
      : { amount: modeledFund, basis: "historical-proxy" };
  }

  private forecastTurnover(isSnowball: boolean, fundHkd: number): { amount: number | null; basis: TurnoverBasis; samples: number } {
    const known = this.observations.filter((item) => positive(item.turnoverHkd));
    const matching = known.filter((item) => item.isSnowball === isSnowball);
    const withFund = matching.filter((item): item is Observation & { firstPrizeFundHkd: number } => positive(item.firstPrizeFundHkd));
    if (withFund.length >= MIN_COMPARABLE_DRAWS) {
      const distance = (item: (typeof withFund)[number]) => Math.abs(Math.log(item.firstPrizeFundHkd / fundHkd));
      const comparable = withFund.sort((left, right) => distance(left) - distance(right) ||
        Math.abs(left.rolloverDepth - this.rolloverDepth) - Math.abs(right.rolloverDepth - this.rolloverDepth))
        .slice(0, FUND_COMPARABLE_DRAWS);
      return { amount: median(comparable.map((item) => item.turnoverHkd).filter(positive)), basis: "comparable-funds", samples: comparable.length };
    }

    const comparable = comparableDepth(matching.length ? matching : known, this.rolloverDepth);
    const amount = median(comparable.map((item) => item.turnoverHkd).filter(positive));
    return { amount, basis: amount === null ? "unavailable" : "comparable-rollovers", samples: comparable.length };
  }

  evaluate(signal: DrawSignal): DrawGate {
    const fund = this.estimateFund(signal);
    const turnover = this.forecastTurnover(signal.isSnowball, fund.amount);
    const lambda = turnover.amount === null ? null : turnover.amount / FULL_UNIT_HKD / TOTAL_LINES;
    const shareFactor = lambda === null ? null : poissonShareFactor(lambda);
    const firstDividend = (shareFactor ?? 0) * fund.amount;
    const prizes = estimatePrizeTable(this.draws);
    const variableReturnRatio = (tierProbabilities[1] * firstDividend +
      tierProbabilities[2] * prizes[2] + tierProbabilities[3] * prizes[3]) / FULL_UNIT_HKD;
    const expectedReturnRatio = Math.round((fixedPrizeReturnRatio + variableReturnRatio) * 10_000) / 10_000;
    const centsBackPer100 = Math.round(expectedReturnRatio * 10_000) / 100;
    const score = Math.min(100, centsBackPer100);
    const action = shareFactor === null || score < SMALL_SCORE ? "skip" : score < PLAY_SCORE ? "small" : "play";
    const rationale = [
      `${signal.isSnowball ? "Snowball" : "Regular"} draw after ${this.rolloverDepth} consecutive first-division misses.`,
      `First-division fund ${hkd(fund.amount)} (${fund.basis.replaceAll("-", " ")}).`,
      lambda === null || turnover.amount === null
        ? "Turnover history is unavailable. The estimate includes tiers 2–7 and the gate skips this draw."
        : `Forecast sales of ${hkd(turnover.amount)} imply ${lambda.toFixed(2)} competing first-division units on average under uniform entry. Expected share-adjusted full-unit dividend is ${hkd(firstDividend)}.`,
      action === "skip"
        ? "Skip when the modeled return is below HK$60 per HK$100 staked or when sales history is unavailable."
        : `${action === "small" ? "Small" : "Play"} indicates a higher modeled return. The actual payout can still be zero.`,
    ];

    return {
      action, score, expectedReturnRatio, centsBackPer100, rationale,
      inputs: {
        ...signal,
        rolloverDepth: this.rolloverDepth,
        firstPrizeFundHkd: fund.amount,
        fundBasis: fund.basis,
        forecastTurnoverHkd: turnover.amount,
        turnoverBasis: turnover.basis,
        turnoverSampleCount: turnover.samples,
        expectedWinningUnits: lambda,
        firstPrizeShareFactor: shareFactor,
        expectedFirstPrizeUnitDividendHkd: firstDividend,
        fixedPrizeReturnRatio,
      },
    };
  }
}

export function evaluateScheduledDrawGate(draw: ScheduledDraw, history: readonly Draw[]): DrawGate {
  const model = new DrawGateModel();
  for (const past of chronological(history)) {
    if (past.drawDate < draw.drawDate || (past.drawDate === draw.drawDate && past.id < draw.id)) model.record(past);
  }
  const { isSnowball, estimatedFirstPrizeHkd, jackpotHkd } = draw;
  return model.evaluate({ isSnowball, estimatedFirstPrizeHkd, jackpotHkd });
}
