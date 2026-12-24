import { chronological } from "../analysis/frequency";
import { DEFAULT_PRIZE_TABLE } from "../portfolios/probability";
import type { Draw, DrawPrize, ScheduledDraw } from "../types";

export type DrawSignal = Pick<ScheduledDraw, "isSnowball" | "estimatedFirstPrizeHkd" | "jackpotHkd">;
export type FundBasis = "published-estimate" | "published-jackpot-floor" | "reconstructed" | "past-snowballs" | "unavailable";
export type TurnoverBasis = "fund-regression" | "recent-median" | "unavailable";

export function priorDraws(history: readonly Draw[], target?: { drawDate?: string; id?: string } | null) {
  return chronological(history.filter((draw) => !target?.drawDate || draw.drawDate < target.drawDate ||
    (draw.drawDate === target.drawDate && target.id && draw.id < target.id)));
}

const minimum = DEFAULT_PRIZE_TABLE[1];
const positive = (x: number | null | undefined): x is number => x != null && Number.isFinite(x) && x > 0;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

function divisionPool(prize?: DrawPrize) {
  return positive(prize?.unitPrizeHkd) && positive(prize.winningUnits)
    ? prize.unitPrizeHkd * Math.max(1, prize.winningUnits)
    : null;
}

interface Sale {
  snowball: boolean;
  fund: number;
  sales: number;
}

interface SalesForecast {
  amount: number | null;
  basis: TurnoverBasis;
  samples: number;
}

// Ordinary draws track recent local sales. Pool scarce large draws across
// kinds and use sqrt(fund) so sales can keep growing at a diminishing rate.
function regression(rows: Sale[], transform: (fund: number) => number) {
  if (rows.length < 5) return null;
  // Nearly identical funds don't identify a reliable slope.
  const funds = rows.map((row) => row.fund);
  if (Math.max(...funds) - Math.min(...funds) < 1_000_000) return null;
  const x = mean(rows.map((row) => transform(row.fund)));
  const y = mean(rows.map((row) => row.sales));
  let covariance = 0;
  let variance = 0;
  for (const row of rows) {
    const delta = transform(row.fund) - x;
    variance += delta * delta;
    covariance += delta * (row.sales - y);
  }
  if (variance <= 0 || covariance <= 0) return null;
  const slope = covariance / variance;
  return (fund: number) => y + slope * (transform(fund) - x);
}

function salesModel(rows: Sale[], snowball: boolean): (fund: number) => SalesForecast {
  const same = rows.filter((row) => row.snowball === snowball);
  const recent = (same.length ? same : rows).slice(-10);
  const fallback: SalesForecast = recent.length
    ? { amount: median(recent.map((row) => row.sales)), basis: "recent-median", samples: recent.length }
    : { amount: null, basis: "unavailable", samples: 0 };
  const ordinary = same.filter((row) => row.fund > 0 && row.fund <= 60_000_000).slice(-150);
  const large = rows.filter((row) => row.fund >= 40_000_000);
  const localFit = regression(ordinary, (fund) => fund);
  const largeFit = regression(large, Math.sqrt);
  const localRows = localFit ? ordinary : recent;
  const combinedSamples = new Set([...localRows, ...large]).size;
  return (fund) => {
    if (!fund) return fallback;
    // Blend the fits across the overlap instead of introducing a sales jump.
    const blend = Math.max(0, Math.min(1, (fund - 40_000_000) / 40_000_000));
    const weight = !largeFit ? 0 : snowball ? 1 : blend;
    const low = localFit?.(fund) ?? fallback.amount;
    const high = largeFit?.(fund) ?? low;
    if (low === null || high === null || (!localFit && !weight)) return fallback;
    const amount = Math.round(low + weight * (high - low));
    if (amount <= 0) return fallback;
    const samples = weight === 0 ? localRows.length : weight === 1 ? large.length : combinedSamples;
    return { amount, basis: "fund-regression", samples };
  };
}

/** Walk forward in draw order. Only record a result once it has settled. */
export class DrawForecast {
  private readonly sales: Sale[] = [];
  private readonly contributions: number[] = [];
  private readonly snowballs: { base: number; sales: number | null }[] = [];
  private incoming = 0;
  private depth = 0;

  record(draw: Draw) {
    const first = draw.prizes.find((p) => p.tier === 1);
    const second = draw.prizes.find((p) => p.tier === 2);
    const third = draw.prizes.find((p) => p.tier === 3);
    const won = divisionPool(first);
    const secondPool = divisionPool(second);
    const thirdPool = divisionPool(third);
    // Rule 3.5 splits new money 45:15:40. Prefer the third division except
    // when it hits its minimum and the pool split may have been adjusted.
    const fresh = thirdPool && (third?.unitPrizeHkd !== DEFAULT_PRIZE_TABLE[3] || !secondPool)
      ? thirdPool * 45 / 40
      : secondPool ? secondPool * 45 / 15 : null;
    const sales = draw.turnoverHkd;
    if (fresh && positive(sales)) this.contributions.push(fresh / sales);
    // Snowballs top up the incoming jackpot to a specified amount. Estimate
    // that combined amount, avoiding a second count of the incoming rollover.
    if (draw.isSnowball && won && fresh) this.snowballs.push({ base: Math.max(0, won - fresh), sales });
    const advertised = draw.preDrawEstimate;
    let base = Math.max(this.incoming, advertised?.jackpotHkd ?? 0);
    if (draw.isSnowball && !won && this.snowballs.length) {
      base = Math.max(base, this.snowballBase(sales));
    }
    let fund = won ?? 0;
    if (first?.winningUnits === 0) {
      fund = advertised?.estimatedFirstPrizeHkd || Math.max(minimum, base + (fresh ?? 0));
    }
    if (positive(sales)) {
      // Avoid training a sales curve on our own guesses for missing top-ups.
      const observed = won || (!draw.isSnowball && fresh);
      this.sales.push({ snowball: draw.isSnowball, sales, fund: observed ? fund : 0 });
    }
    // Rules 3.10(c), 3.12 and 3.13 carry the unpaid balances of both pools.
    const firstBalance = fund * Math.max(0, 1 - (first?.winningUnits ?? 1));
    const secondBalance = (secondPool ?? (fresh ?? 0) / 3) * Math.max(0, 1 - (second?.winningUnits ?? 1));
    this.incoming = firstBalance + secondBalance;
    this.depth = this.incoming > 0 ? this.depth + 1 : 0;
    return fund;
  }

  private snowballBase(settledSales?: number | null) {
    // Only after settlement can sales help identify the size of an unwon
    // Snowball. Use the closest earlier sales to estimate its carry-forward.
    if (positive(settledSales)) {
      const distance = (row: (typeof this.snowballs)[number]) => Math.abs((row.sales ?? Infinity) - settledSales);
      const similar = [...this.snowballs].sort((a, b) => distance(a) - distance(b)).slice(0, 3);
      if (similar.length === 3 && similar[2].sales) return median(similar.map((row) => row.base));
    }
    return median(this.snowballs.slice(-9).map((row) => row.base));
  }

  evaluate(signal: DrawSignal) {
    const forecast = salesModel(this.sales, signal.isSnowball);
    let amount = 0;
    let basis: FundBasis = "unavailable";
    if (positive(signal.estimatedFirstPrizeHkd)) {
      amount = signal.estimatedFirstPrizeHkd;
      basis = "published-estimate";
    } else {
      const snowball = signal.isSnowball && this.snowballs.length > 0;
      const base = Math.max(this.incoming, snowball ? this.snowballBase() : 0);
      if (base || this.sales.length) {
        basis = snowball ? "past-snowballs" : "reconstructed";
        amount = Math.max(minimum, base);
        // The new contribution depends on sales, which depend on the total
        // fund. Solve using only prior pool rates and the same sales curve.
        if (this.contributions.length) {
          const rate = median(this.contributions.slice(-60));
          for (let i = 0; i < 12; i++) {
            const updated = Math.max(minimum, base + rate * (forecast(amount).amount ?? 0));
            if (Math.abs(updated - amount) < 1) break;
            amount = updated;
          }
        }
        amount = Math.round(amount);
      }
      if (positive(signal.jackpotHkd) && signal.jackpotHkd >= amount) {
        amount = signal.jackpotHkd;
        basis = "published-jackpot-floor";
      }
    }
    return {
      firstPrizeFundHkd: amount, fundBasis: basis, turnover: forecast(amount),
      incomingRolloverHkd: this.incoming, rolloverDepth: this.depth,
    };
  }
}
