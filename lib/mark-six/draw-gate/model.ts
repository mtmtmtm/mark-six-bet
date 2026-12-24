import { TOTAL_LINES } from "../portfolios/combinatorics";
import { expectedFundShare } from "../portfolios/crowd";
import { estimatePrizeTable, lineTierProbabilities } from "../portfolios/probability";
import { FULL_UNIT_HKD, PARTIAL_UNIT_HKD, PRIZE_TIERS } from "../rules";
import type { Draw, ScheduledDraw } from "../types";
import { DrawForecast, priorDraws, type DrawSignal, type FundBasis, type TurnoverBasis } from "./forecast";

export const PLAY_MIN_FIRST_PRIZE_HKD = 80_000_000;

export interface DrawGate {
  action: "skip" | "play";
  score: number;
  expectedReturnRatio: number;
  centsBackPer100: number;
  rationale: string[];
  inputs: DrawSignal & {
    playMinFirstPrizeHkd: number;
    rolloverDepth: number;
    incomingRolloverHkd: number;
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

const tierProbabilities = lineTierProbabilities();
const fixedPrizeReturnRatio = PRIZE_TIERS.reduce(
  (total, { tier, fixedUnitPrizeHkd }) => total + tierProbabilities[tier] * (fixedUnitPrizeHkd ?? 0) / FULL_UNIT_HKD,
  0,
);

const hkd = (value: number) => value % 1_000_000 === 0
  ? `HK$${value / 1_000_000}M`
  : `HK$${Math.round(value).toLocaleString("en-US")}`;

/** E[1 / (1 + X)] for competing full-unit equivalents X ~ Poisson(lambda). */
export function poissonShareFactor(lambda: number): number {
  return lambda === 0 ? 1 : -Math.expm1(-lambda) / lambda;
}

/** Record settled draws oldest first, after evaluating them in a backtest. */
export class DrawGateModel {
  private readonly draws: Draw[] = [];
  private readonly forecast = new DrawForecast();

  record(draw: Draw) {
    this.forecast.record(draw);
    this.draws.push(draw);
  }

  evaluate(signal: DrawSignal): DrawGate {
    const { turnover, ...fund } = this.forecast.evaluate(signal);
    const lambda = turnover.amount === null ? null : turnover.amount / FULL_UNIT_HKD / TOTAL_LINES;
    // Price an HK$5 line, then express the dividend per HK$10 for the return ratio.
    const ownUnits = PARTIAL_UNIT_HKD / FULL_UNIT_HKD;
    const shareFactor = lambda === null ? null : expectedFundShare(ownUnits, lambda) / ownUnits;
    const firstDividend = (shareFactor ?? 0) * fund.firstPrizeFundHkd;
    const prizes = estimatePrizeTable(this.draws, fund.firstPrizeFundHkd);
    const variableReturnRatio = (tierProbabilities[1] * firstDividend +
      tierProbabilities[2] * prizes[2] + tierProbabilities[3] * prizes[3]) / FULL_UNIT_HKD;
    const expectedReturnRatio = Math.round((fixedPrizeReturnRatio + variableReturnRatio) * 10_000) / 10_000;
    const centsBackPer100 = Math.round(expectedReturnRatio * 10_000) / 100;
    const score = Math.min(100, centsBackPer100);
    const action = fund.firstPrizeFundHkd >= PLAY_MIN_FIRST_PRIZE_HKD ? "play" : "skip";
    const label = fund.fundBasis === "published-jackpot-floor" ? "Published jackpot" : "Estimated 1st prize";
    const rationale = [
      fund.fundBasis === "unavailable"
        ? "Skip this draw because there is no first-prize estimate."
        : `${label} ${hkd(fund.firstPrizeFundHkd)} ${action === "play" ? "meets" : "is below"} the ${hkd(PLAY_MIN_FIRST_PRIZE_HKD)} play line.`,
      "This rule of thumb is based on about 20 large draws. You can lose your whole stake.",
    ];
    if (fund.fundBasis === "past-snowballs") {
      rationale.push("The extra Snowball amount is unknown. We estimated it from earlier Snowball draws.");
    } else if (fund.fundBasis === "reconstructed") {
      rationale.push(`We estimated the fund from earlier draws, including ${hkd(fund.incomingRolloverHkd)} carried over.`);
      if (signal.isSnowball) rationale.push("There is no earlier Snowball amount to include.");
    }
    rationale.push(turnover.amount === null
      ? "There is no sales history, so the return estimate excludes first prize."
      : `Forecast sales are ${hkd(turnover.amount)}. The return estimate allows for other winners sharing first prize with an HK$5 line.`);

    return {
      action, score, expectedReturnRatio, centsBackPer100, rationale,
      inputs: {
        isSnowball: signal.isSnowball,
        estimatedFirstPrizeHkd: signal.estimatedFirstPrizeHkd,
        jackpotHkd: signal.jackpotHkd,
        playMinFirstPrizeHkd: PLAY_MIN_FIRST_PRIZE_HKD,
        ...fund,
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
  for (const past of priorDraws(history, draw)) model.record(past);
  return model.evaluate(draw);
}
