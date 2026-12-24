import { hongKongDate, HONG_KONG_TIME_ZONE } from "@/lib/mark-six/dates";
import type { CrowdShare, Tone } from "@/lib/dashboard/types";

/** Desk bounds match the portfolio API (`lib/mark-six/portfolios/strategies.ts`). */
export const DEFAULT_BUDGET_HKD = 20;
export const MIN_BUDGET_HKD = 10;
export const MAX_BUDGET_HKD = 1000;
export const BUDGET_PRESETS = [20, 40, 70] as const;

export type BacktestViewMode = "gate" | "always";
export const DEFAULT_BACKTEST_VIEW: BacktestViewMode = "gate";

const hkd = new Intl.NumberFormat("en-HK", {
  style: "currency",
  currency: "HKD",
  maximumFractionDigits: 0,
});

const axisHkd = new Intl.NumberFormat("en-HK", {
  notation: "compact",
  maximumFractionDigits: 1,
});

const dayFormat = new Intl.DateTimeFormat("en-HK", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const whenFormat = new Intl.DateTimeFormat("en-HK", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: HONG_KONG_TIME_ZONE,
});

const WORDS: Record<string, string> = {
  hkd: "HKD",
  pnl: "PnL",
  id: "ID",
  pui: "PUI",
};

export const TONE_NAME: Record<Tone, string> = {
  jackpot: "1st prize",
  any: "Any prize",
  even: "Breakeven",
  other: "Plan",
};

export function parseBudget(value: string | null | undefined): number {
  const budget = readBudgetDraft(value ?? "");
  return budget ?? DEFAULT_BUDGET_HKD;
}

export function readBudgetDraft(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const budget = Number(trimmed);
  if (budget < MIN_BUDGET_HKD || budget > MAX_BUDGET_HKD) return null;
  return budget;
}

export function formatHkd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return hkd.format(value);
}

export function formatAxisHkd(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return axisHkd.format(value);
}

export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${whenFormat.format(date)} HKT`;
}

export function formatDay(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return formatWhen(value);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) return "—";
  return dayFormat.format(date);
}

export function formatCount(value: number, singular: string, plural: string): string {
  const noun = value === 1 ? singular : plural;
  return `${value.toLocaleString("en-HK")} ${noun}`;
}

export function humanizeKey(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!spaced) return key;
  return spaced
    .split(/\s+/)
    .map((word) => {
      const lower = word.toLowerCase();
      const known = WORDS[lower];
      if (known) return known;
      if (/^\d+(st|nd|rd|th)$/i.test(word)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

export function presentLabel(value: string): string {
  if (/\s/.test(value) && /[a-z]/.test(value)) return value;
  return humanizeKey(value);
}

export function resultWord(net: number | null): string {
  if (net === null) return "No result";
  if (net > 0) return "Ahead";
  if (net < 0) return "Behind";
  return "Flat";
}

export function formatPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const percent = value * 100;
  const abs = Math.abs(percent);
  const places = abs >= 10 ? Math.min(digits, 1) : abs >= 1 ? digits : Math.max(digits, 2);
  const signed = percent > 0 ? `+${percent.toFixed(places)}` : percent.toFixed(places);
  return `${signed}%`;
}

/** HKD expected back for a HK$100 stake, e.g. 46.4 → "HK$46.4". */
export function formatPerHundred(hkdBack: number | null | undefined): string {
  if (hkdBack === null || hkdBack === undefined || !Number.isFinite(hkdBack)) return "—";
  const rounded = Math.round(hkdBack * 10) / 10;
  const digits = Number.isInteger(rounded) ? 0 : 1;
  return `HK$${rounded.toLocaleString("en-HK", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/**
 * Crowd score is log2(relativeDemand): 0 is an average line, negative is less crowded.
 * Prefer relative demand in plain words.
 */
export function crowdDemandWords(crowd: CrowdShare): string | null {
  const demand = crowd.relativeDemand !== null && crowd.relativeDemand > 0
    ? crowd.relativeDemand
    : crowd.crowdScore !== null
      ? 2 ** crowd.crowdScore
      : null;
  if (demand === null || !Number.isFinite(demand) || demand <= 0) return crowd.note;
  const percent = Math.round(Math.abs(1 - demand) * 100);
  if (percent < 5) return "About as many people hold these numbers as average.";
  if (demand < 1) return `About ${percent}% fewer people hold these numbers than average.`;
  return `About ${percent}% more people hold these numbers than average.`;
}

/** Show data age near the gate when the snapshot is stale or predates today's draw. */
export function dataAgeNote(
  lastScrapeAt: string | null | undefined,
  nextDrawDate: string | null | undefined,
  now = Date.now(),
): string | null {
  if (!lastScrapeAt) return null;
  const scraped = Date.parse(lastScrapeAt);
  if (!Number.isFinite(scraped)) return null;
  const hours = (now - scraped) / 3_600_000;
  const scrapeDay = hongKongDate(new Date(scraped));
  const today = hongKongDate(new Date(now));
  const olderThanDay = hours > 24;
  const predatesDrawDay = Boolean(nextDrawDate && nextDrawDate === today && scrapeDay < today);
  if (!olderThanDay && !predatesDrawDay) return null;
  const when = formatWhen(lastScrapeAt);
  if (olderThanDay && predatesDrawDay) {
    return `Draw data is from ${when}, more than a day old and before today's draw.`;
  }
  if (predatesDrawDay) return `Draw data is from ${when}, before today's draw day.`;
  const wholeHours = Math.max(24, Math.floor(hours));
  return `Draw data is from ${when}, about ${wholeHours.toLocaleString("en-HK")} hours old.`;
}

