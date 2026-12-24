import {
  BALL_COUNT,
  FULL_UNIT_HKD,
  LINE_SIZE,
  PARTIAL_UNIT_HKD,
  PRIZE_TIERS,
  isBall,
  prizeTierForMatches,
  type PrizeTier,
} from "../rules";
import { choose, combinations } from "./combinatorics";
import type { PrizeTable, Ticket, TierCounts, TierRecord } from "./types";

export type ExtraLocation = "none" | "banker" | "leg";

export function emptyTierCounts(): TierCounts {
  return [0, 0, 0, 0, 0, 0, 0, 0];
}

export function tierRecord(counts: TierCounts): TierRecord {
  return { 1: counts[1], 2: counts[2], 3: counts[3], 4: counts[4], 5: counts[5], 6: counts[6], 7: counts[7] };
}

export function ticketLineCount(ticket: Ticket): number {
  return choose(ticket.legs.length, LINE_SIZE - ticket.bankers.length);
}

export function ticketCost(ticket: Ticket): number {
  return ticketLineCount(ticket) * ticket.lineStakeHkd;
}

export function ticketLabel(ticket: Ticket): string {
  if (ticket.kind === "single") return "Single entry";
  if (ticket.kind === "multiple") return `${ticket.legs.length}-number Multiple`;
  return `${ticket.bankers.length} Banker${ticket.bankers.length === 1 ? "" : "s"} + ${ticket.legs.length} Legs`;
}

/** Validates a ticket against HKJC Types of Entry and stake rules. Returns an error or null. */
export function ticketError(ticket: Ticket): string | null {
  const all = [...ticket.bankers, ...ticket.legs];
  if (!all.every(isBall) || new Set(all).size !== all.length) return "Selections must be distinct balls 1–49";
  const stake = ticket.lineStakeHkd;
  const wholeUnits = Number.isInteger(stake / FULL_UNIT_HKD) && stake >= FULL_UNIT_HKD;
  if (ticket.kind === "single") {
    if (ticket.bankers.length || ticket.legs.length !== LINE_SIZE) return "A single entry has exactly 6 numbers";
    if (!wholeUnits) return "A single entry is staked in whole HK$10 units";
    return null;
  }
  if (!wholeUnits && stake !== PARTIAL_UNIT_HKD) return "Stake per line must be HK$5 or a multiple of HK$10";
  if (ticket.kind === "multiple") {
    return ticket.bankers.length || ticket.legs.length < 7 ? "A multiple entry has no bankers and 7+ numbers" : null;
  }
  if (ticket.bankers.length < 1 || ticket.bankers.length > 5) return "A banker entry has 1–5 bankers";
  if (all.length < 7 || ticket.legs.length < LINE_SIZE - ticket.bankers.length + 1) {
    return "A banker entry needs at least 7 selections and more legs than open slots";
  }
  return all.length <= BALL_COUNT ? null : "Too many selections";
}

/** Expands a ticket into sorted six-number lines. */
export function ticketLines(ticket: Ticket): number[][] {
  return combinations(ticket.legs, LINE_SIZE - ticket.bankers.length).map((legs) =>
    [...ticket.bankers, ...legs].sort((left, right) => left - right),
  );
}

const tierCountCache = new Map<number, TierCounts>();
const EXTRA_CODE: Record<ExtraLocation, number> = { none: 0, banker: 1, leg: 2 };

/**
 * Counts winning lines per tier for a ticket shape, given how many of the six
 * main numbers fall on bankers (`hitBankers`) and legs (`hitLegs`), and where
 * the extra number landed. Purely combinatorial, so shared by exact
 * enumeration, Monte Carlo, and historical scoring.
 */
export function ticketTierCounts(
  bankerCount: number,
  legCount: number,
  hitBankers: number,
  hitLegs: number,
  extra: ExtraLocation,
): TierCounts {
  // Numeric key: this runs millions of times in simulations. Each field is below 50.
  const key = (((bankerCount * 50 + legCount) * 50 + hitBankers) * 50 + hitLegs) * 3 + EXTRA_CODE[extra];
  const cached = tierCountCache.get(key);
  if (cached) return cached;

  const counts = emptyTierCounts();
  const pick = LINE_SIZE - bankerCount;
  const missedLegs = legCount - hitLegs; // includes the extra number when extra === "leg"
  const add = (mainMatches: number, extraMatch: boolean, lines: number) => {
    if (lines <= 0) return;
    const tier = prizeTierForMatches(mainMatches, extraMatch);
    if (tier !== null) counts[tier] += lines;
  };
  for (let matchedLegs = 0; matchedLegs <= Math.min(hitLegs, pick); matchedLegs++) {
    const mainMatches = hitBankers + matchedLegs;
    if (mainMatches < 3) continue;
    const ways = choose(hitLegs, matchedLegs);
    const open = pick - matchedLegs;
    if (extra === "leg") {
      add(mainMatches, true, ways * choose(missedLegs - 1, open - 1));
      add(mainMatches, false, ways * choose(missedLegs - 1, open));
    } else {
      add(mainMatches, extra === "banker", ways * choose(missedLegs, open));
    }
  }
  tierCountCache.set(key, counts);
  return counts;
}

/** Scores a ticket against actual draw numbers. */
export function scoreTicket(ticket: Ticket, main: ReadonlySet<number>, extraNumber: number): TierCounts {
  const hitBankers = ticket.bankers.filter((ball) => main.has(ball)).length;
  const hitLegs = ticket.legs.filter((ball) => main.has(ball)).length;
  const extra: ExtraLocation = ticket.bankers.includes(extraNumber)
    ? "banker"
    : ticket.legs.includes(extraNumber) ? "leg" : "none";
  return ticketTierCounts(ticket.bankers.length, ticket.legs.length, hitBankers, hitLegs, extra);
}

/** Payout in HKD for winning lines at a given stake per line. */
export function payoutFor(counts: TierCounts, lineStakeHkd: number, prizes: PrizeTable): number {
  let payout = 0;
  for (let tier = 1; tier <= 7; tier++) payout += counts[tier] * prizes[tier];
  return (payout * lineStakeHkd) / FULL_UNIT_HKD;
}

/** Standard full-unit dividends for tiers 4–7 from the Lotteries Rules. */
export function fixedPrize(tier: PrizeTier): number | null {
  return PRIZE_TIERS.find((rule) => rule.tier === tier)?.fixedUnitPrizeHkd ?? null;
}
