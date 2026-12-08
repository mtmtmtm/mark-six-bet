import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { isIsoDate } from "../lib/mark-six/dates";
import { isBall, isSixNumbers, PRIZE_TIERS } from "../lib/mark-six/rules";
import type { Draw, ScheduledDraw } from "../lib/mark-six/types";

export const HKJC_URL = "https://info.cld.hkjc.com/graphql/base/";

// The public HKJC results and next-draw pages use these persisted operations.
// The document is sent together with its hash as required by the public feed.
const DRAW_FRAGMENT = `fragment lotteryDrawsFragment on LotteryDraw {
    id
    year
    no
    openDate
    closeDate
    drawDate
    status
    snowballCode
    snowballName_en
    snowballName_ch
    lotteryPool {
      sell
      status
      totalInvestment
      jackpot
      unitBet
      estimatedPrize
      derivedFirstPrizeDiv
      lotteryPrizes {
        type
        winningUnit
        dividend
      }
    }
    drawResult {
      drawnNo
      xDrawnNo
    }
  }`;

const RESULTS_QUERY = `query marksixResult($lastNDraw: Int, $startDate: String, $endDate: String, $drawType: LotteryDrawType) {
    lotteryDraws(lastNDraw: $lastNDraw, startDate: $startDate, endDate: $endDate, drawType: $drawType) {
      ...lotteryDrawsFragment
    }
}

${DRAW_FRAGMENT}
`;

const SCHEDULE_QUERY = `
        ${DRAW_FRAGMENT}
        query marksixDraw {
            timeOffset {
                m6${"  "}
                ts${"  "}
            }
            lotteryDraws {
                ...lotteryDrawsFragment
            }
        }
    `;

type NumericField = string | number | null;

interface HkjcDraw {
  id: string;
  year: NumericField;
  no: NumericField;
  drawDate: string;
  closeDate?: string | null;
  status: string;
  snowballCode?: string | null;
  snowballName_en?: string | null;
  lotteryPool?: {
    status?: string;
    totalInvestment?: NumericField;
    unitBet?: NumericField;
    derivedFirstPrizeDiv?: NumericField;
    jackpot?: NumericField;
    lotteryPrizes?: { type: NumericField; winningUnit: NumericField; dividend: NumericField }[] | null;
  } | null;
  drawResult?: { drawnNo?: NumericField[] | null; xDrawnNo?: NumericField } | null;
}

function numberFrom(value: unknown): number | null {
  if (typeof value === "string") {
    const amount = value.trim();
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(amount)) return null;
    value = Number(amount.replaceAll(",", ""));
  }
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function drawIdentity(row: HkjcDraw) {
  const year = numberFrom(row.year);
  const no = numberFrom(row.no);
  const drawDate = row.drawDate?.slice(0, 10);
  if (!year || !no || !Number.isInteger(no) || !drawDate || !isIsoDate(drawDate)) {
    throw new Error(`Invalid HKJC draw identity (${row.id})`);
  }
  const serial = String(no).padStart(3, "0");
  const snowballCode = row.snowballCode?.trim() || null;
  const snowballName = row.snowballName_en?.trim() || null;
  return {
    id: `${year}-${serial}`,
    drawNo: `${String(year).slice(-2)}/${serial}`,
    drawDate,
    snowballCode,
    snowballName,
    isSnowball: Boolean(snowballCode || snowballName),
  };
}

export function readResult(row: HkjcDraw): Draw | null {
  const result = row.drawResult;
  if (row.status !== "Result" && !result?.drawnNo?.length) return null;

  const numbers = (result?.drawnNo ?? []).map((number) => numberFrom(number) ?? NaN);
  const specialNumber = numberFrom(result?.xDrawnNo);
  if (!isSixNumbers(numbers) || specialNumber === null || !isBall(specialNumber) || numbers.includes(specialNumber)) {
    throw new Error(`Invalid HKJC winning numbers (${row.id})`);
  }
  const pool = row.lotteryPool;
  const unitStake = numberFrom(pool?.unitBet);
  const prizes = pool?.status === "Payout" ? pool.lotteryPrizes : null;
  return {
    ...drawIdentity(row),
    numbers,
    specialNumber,
    turnoverHkd: numberFrom(pool?.totalInvestment),
    prizes: PRIZE_TIERS.map(({ tier }) => {
      const prize = prizes?.find((entry) => numberFrom(entry.type) === tier);
      const winningStake = numberFrom(prize?.winningUnit);
      return {
        tier,
        unitPrizeHkd: numberFrom(prize?.dividend),
        // HKJC sends the winning stake in HKD. Its results page divides by unitBet.
        winningUnits: winningStake !== null && unitStake ? winningStake / unitStake : null,
      };
    }),
  };
}

function publishedTime(value: string | null | undefined): string | null {
  return value?.includes("T") && Number.isFinite(Date.parse(value)) ? value : null;
}

export function readScheduledDraw(row: HkjcDraw): ScheduledDraw | null {
  if (row.status !== "Defined" || row.drawResult?.drawnNo?.length) return null;
  const identity = drawIdentity(row);
  const publishedDrawAt = publishedTime(row.drawDate);
  const estimate = numberFrom(row.lotteryPool?.derivedFirstPrizeDiv);
  return {
    ...identity,
    drawAt: publishedDrawAt ?? `${identity.drawDate}T21:30:00+08:00`,
    drawTimeSource: publishedDrawAt ? "published" : "usual-time",
    salesCloseAt: publishedTime(row.closeDate),
    estimatedFirstPrizeHkd: estimate && estimate > 0 ? estimate : null,
    jackpotHkd: numberFrom(row.lotteryPool?.jackpot),
  };
}

export function createHkjcClient() {
  let nextRequestAt = 0;

  async function request(operationName: string, query: string, variables: Record<string, string>) {
    await setTimeout(Math.max(0, nextRequestAt - Date.now()));
    nextRequestAt = Date.now() + 1000;
    const response = await fetch(HKJC_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        operationName,
        variables,
        query,
        extensions: { persistedQuery: { version: 1, sha256Hash: createHash("sha256").update(query).digest("hex") } },
      }),
    });
    if (!response.ok) throw new Error(`HKJC ${operationName} returned HTTP ${response.status}`);
    const payload: { data?: { lotteryDraws?: unknown }; errors?: { message: string }[] } = await response.json();
    if (payload.errors?.length || !Array.isArray(payload.data?.lotteryDraws)) {
      throw new Error(`HKJC ${operationName}: ${payload.errors?.map(({ message }) => message).join("; ") ?? "missing draw data"}`);
    }
    return payload.data.lotteryDraws as HkjcDraw[];
  }

  return {
    results(from: string, to: string) {
      return request("marksixResult", RESULTS_QUERY, {
        drawType: "All",
        startDate: from.replaceAll("-", ""),
        endDate: to.replaceAll("-", ""),
      });
    },
    schedule() {
      return request("marksixDraw", SCHEDULE_QUERY, {});
    },
  };
}
