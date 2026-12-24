import type { ScheduledDraw } from "@/lib/mark-six/types";
import { presentLabel } from "@/lib/dashboard/format";
import type {
  BallGroup,
  CrowdShare,
  DrawGate,
  EquityPoint,
  ExpectedReturn,
  GateAction,
  GateSeries,
  HotColdView,
  MoneyStats,
  NormalizedBacktest,
  NormalizedRecommend,
  NormalizedStrategy,
  NumberCount,
  PathExpected,
  PrizeView,
  ProbabilityItem,
  ScheduleResponse,
  StakeSlice,
  TierHit,
  Tone,
} from "@/lib/dashboard/types";

const TONE_RANK: Record<Tone, number> = { jackpot: 0, any: 1, even: 2, other: 3 };
const MAX_BALL_GROUPS = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBall(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 49;
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function firstNumber(record: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

function firstArray(record: Record<string, unknown>, keys: readonly string[]): unknown[] | null {
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) return value;
  }
  return null;
}

function unwrap(value: unknown, arrayKey: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  if (Array.isArray(value[arrayKey])) return value;
  for (const key of ["data", "result", "payload"]) {
    const nested = value[key];
    if (isRecord(nested) && Array.isArray(nested[arrayKey])) return nested;
  }
  return null;
}

function toneFor(id: string, label: string): Tone {
  const text = `${id} ${label}`.toLowerCase();
  if (/jackpot|first[- ]?prize|1st|頭獎/.test(text)) return "jackpot";
  if (/break|even|breakeven|打和/.test(text)) return "even";
  if (/\bany\b|coverage|7th/.test(text)) return "any";
  return "other";
}

function formatChance(value: number): string {
  const abs = Math.abs(value);
  if (abs > 0 && abs < 1) {
    const percent = value * 100;
    const digits = Math.abs(percent) >= 1 ? 1 : 2;
    return `${percent.toFixed(digits)}%`;
  }
  if (abs >= 1 && abs <= 100) return `${Number(value.toFixed(2))}%`;
  return value.toLocaleString("en-HK", { maximumFractionDigits: 2 });
}

function formatProbValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return formatChance(value);
  if (!isRecord(value)) return null;
  const text = firstString(value, ["odds", "display", "text", "description"]);
  if (text) return text;
  const numeric = firstNumber(value, ["probability", "p", "chance", "value"]);
  return numeric === null ? null : formatChance(numeric);
}

function ballsFrom(value: unknown): number[] {
  if (!Array.isArray(value) || !value.every(isBall)) return [];
  return value;
}

function groupsFromValue(value: unknown, fallbackLabel: string | null): BallGroup[] {
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    if (value.every(isBall)) return [{ label: fallbackLabel, balls: value }];
    return value.flatMap((item, index) => groupsFromValue(item, fallbackLabel ?? `Line ${index + 1}`));
  }
  if (!isRecord(value)) return [];

  const bankers = ballsFrom(value.bankers ?? value.banker);
  const legs = ballsFrom(value.legs ?? value.leg);
  const numbers = ballsFrom(value.numbers ?? value.balls ?? value.selections ?? value.line);
  const groups: BallGroup[] = [];
  if (bankers.length > 0) groups.push({ label: "Bankers", balls: bankers });
  if (legs.length > 0) groups.push({ label: "Legs", balls: legs });
  if (bankers.length === 0 && legs.length === 0 && numbers.length > 0) {
    groups.push({
      label: firstString(value, ["label", "name", "title"]) ?? fallbackLabel,
      balls: numbers,
    });
  }
  if (groups.length > 0) return groups;

  const nested = firstArray(value, ["tickets", "lines", "entries", "combinations", "numbers"]);
  return nested ? groupsFromValue(nested, fallbackLabel) : [];
}

function describePlan(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    const text = value.find((item): item is string => typeof item === "string" && item.trim().length > 0);
    if (text) return text.trim();
    const labels = value.flatMap((item) => {
      if (!isRecord(item)) return [];
      const label = firstString(item, ["label", "name", "title", "description"]);
      return label ? [label] : [];
    });
    if (labels.length === 0) return null;
    if (labels.length === 1) return labels[0] ?? null;
    const unique = [...new Set(labels)];
    return unique.length === 1 ? `${labels.length}× ${unique[0]}` : `${labels.length} tickets`;
  }
  if (!isRecord(value)) return null;
  const direct = firstString(value, ["description", "summary", "text", "detail", "plan", "title", "name", "label"]);
  if (direct) return direct;
  const kind = firstString(value, ["entryKind", "kind", "type"]);
  const unit = firstNumber(value, ["unitStakeHkd", "unitStake", "lineStakeHkd"]);
  if (kind && unit !== null) return `${presentLabel(kind)} at HK$${unit.toLocaleString("en-HK")} per line`;
  if (kind) return presentLabel(kind);
  return null;
}

function stakesFromNode(value: unknown, fallback: string): StakeSlice[] {
  if (!isRecord(value)) return [];
  const allocation = value.allocation;
  if (isRecord(allocation)) {
    const slices = Object.entries(allocation).flatMap(([key, raw]) => {
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return [];
      return [{ label: presentLabel(key), stakeHkd: raw }];
    });
    if (slices.length > 0) return slices;
  }
  const nested = firstArray(value, ["tickets", "lines", "entries", "stakes", "allocation"]);
  if (nested) return nested.flatMap((item, index) => stakesFromNode(item, `Ticket ${index + 1}`));
  const stake = firstNumber(value, ["stakeHkd", "stake", "allocationHkd", "amountHkd", "costHkd"]);
  if (stake === null || stake <= 0) return [];
  const label = firstString(value, ["label", "name", "title", "kind", "entryKind", "type"]) ?? fallback;
  return [{ label: presentLabel(label), stakeHkd: stake }];
}

function stakesFrom(value: unknown): StakeSlice[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => stakesFromNode(item, `Ticket ${index + 1}`));
  return stakesFromNode(value, "This plan");
}

const PROB_SKIP_KEYS = new Set(["method", "samples", "sampleCount", "seed"]);

function probabilitiesFrom(value: unknown): ProbabilityItem[] {
  if (typeof value === "string" && value.trim()) return [{ label: "Chance", display: value.trim() }];
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (typeof item === "string" && item.trim()) return [{ label: "Chance", display: item.trim() }];
      if (!isRecord(item)) return [];
      const label = firstString(item, ["label", "name", "event", "tier"]) ?? "Chance";
      const display = formatProbValue(item.value ?? item.probability ?? item.p ?? item.chance ?? item.odds ?? item.display);
      return display ? [{ label: presentLabel(label), display }] : [];
    });
  }
  if (!isRecord(value)) return [];
  const preferred: ProbabilityItem[] = [];
  for (const [key, oneInKey, label] of [
    ["firstPrize", "firstPrizeOneIn", "1st prize"],
    ["anyPrize", "anyPrizeOneIn", "Any prize"],
    ["breakeven", "breakevenOneIn", "Breakeven"],
  ] as const) {
    const oneIn = firstNumber(value, [oneInKey]);
    if (oneIn !== null && oneIn > 0) {
      preferred.push({ label, display: `1 in ${oneIn.toLocaleString("en-HK")}` });
      continue;
    }
    const display = formatProbValue(value[key]);
    if (display) preferred.push({ label, display });
  }
  if (preferred.length > 0) return preferred;
  return Object.entries(value).flatMap(([key, raw]) => {
    if (PROB_SKIP_KEYS.has(key) || /OneIn$/i.test(key)) return [];
    const display = formatProbValue(raw);
    return display ? [{ label: presentLabel(key), display }] : [];
  });
}

function rationaleFrom(record: Record<string, unknown>): string | null {
  const direct = firstString(record, ["rationale", "reason", "explanation", "summary"]);
  if (direct) return direct;
  if (Array.isArray(record.rationale)) {
    const parts = record.rationale.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    if (parts.length > 0) return parts.map((part) => part.trim()).join(" ");
  }
  if (isRecord(record.rationale)) return firstString(record.rationale, ["text", "summary", "description"]);
  return null;
}

function combinationCountFrom(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  if (Array.isArray(value)) {
    if (value.every(isBall)) return value.length > 0 ? 1 : 0;
    if (value.every((item) => Array.isArray(item))) return value.length;
  }
  if (isRecord(value)) {
    const count = firstNumber(value, ["count", "combinations", "lines", "lineCount", "combinationCount"]);
    if (count !== null) return count;
  }
  return null;
}

function uniqueId(raw: string, seen: Set<string>, index: number): string {
  const base = raw.trim() || `plan-${index + 1}`;
  if (!seen.has(base)) {
    seen.add(base);
    return base;
  }
  const next = `${base}-${index + 1}`;
  seen.add(next);
  return next;
}

function drawLabelFrom(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (!isRecord(value)) return null;
  return firstString(value, ["drawNo", "label", "drawId", "id"]);
}

const EMPTY_RETURN: ExpectedReturn = { ratio: null, payoutHkd: null, perHundredHkd: null };

/** A figure above 3 is a percent (54 → 0.54). Real ratios on this game stay near 1. */
function ratioOrPercent(value: number): number {
  return Math.abs(value) > 3 ? value / 100 : value;
}

function expectedReturnFrom(record: Record<string, unknown>): ExpectedReturn {
  const payoutHkd = firstNumber(record, ["expectedPayoutHkd", "expectedPayout", "evHkd"]);
  const pct = firstNumber(record, ["expectedReturnPct", "returnPct", "evPct"]);
  const rawRatio = firstNumber(record, ["expectedReturnRatio", "returnRatio", "evRatio", "expectedReturn"]);
  const perHundredDirect = firstNumber(record, ["hkdPer100", "perHundredHkd", "expectedHkdPer100"]);
  // Cents per HK$100 (5400 → HK$54). Cents per HK$1 (54 → HK$54), unless the figure is already in the thousands.
  const centsPerHundred = firstNumber(record, ["centsPer100", "centsPerHkd100", "expectedCentsPer100"]);
  const centsPerDollar = firstNumber(record, ["centsBack", "centsPerHkd", "centsOnTheDollar"]);

  let ratio: number | null = null;
  if (pct !== null) ratio = pct / 100;
  else if (rawRatio !== null) ratio = ratioOrPercent(rawRatio);
  else if (perHundredDirect !== null) ratio = perHundredDirect / 100;
  else if (centsPerHundred !== null) ratio = centsPerHundred / 10000;
  else if (centsPerDollar !== null) ratio = centsPerDollar > 500 ? centsPerDollar / 10000 : centsPerDollar / 100;
  else if (payoutHkd !== null) {
    const stake = firstNumber(record, ["stakeHkd", "stake"]);
    const budget = firstNumber(record, ["budgetHkd", "budget"]);
    const denominator = stake && stake > 0 ? stake : budget && budget > 0 ? budget : null;
    if (denominator) ratio = payoutHkd / denominator;
  }

  const perHundredHkd = ratio !== null ? Math.round(ratio * 1000) / 10 : perHundredDirect;
  if (ratio === null && payoutHkd === null && perHundredHkd === null) return EMPTY_RETURN;
  return { ratio, payoutHkd, perHundredHkd };
}

function crowdFrom(record: Record<string, unknown>): CrowdShare | null {
  const nested = isRecord(record.crowd) ? record.crowd : isRecord(record.sharing) ? record.sharing : null;
  const crowdScore = nested
    ? firstNumber(nested, ["crowdScore", "score", "sharingScore"])
    : firstNumber(record, ["crowdScore", "sharingScore"]);
  const relativeDemand = nested
    ? firstNumber(nested, ["relativeDemand", "demand", "relativePopularity"])
    : firstNumber(record, ["relativeDemand"]);
  const note = nested
    ? firstString(nested, ["note", "summary", "text", "sharingDiscountNote"])
    : firstString(record, ["crowdNote", "sharingNote", "sharingDiscountNote"]);
  if (crowdScore === null && relativeDemand === null && note === null) return null;
  return { crowdScore, relativeDemand, note };
}

function gateAction(value: string): GateAction | null {
  const text = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
  // Legacy "small" (and similar reduced-stake labels) now mean skip.
  if (
    text === "skip" || text === "pass" || text === "sit" || text === "sit-out" || text === "sitout" || text === "avoid"
    || text === "small" || text === "reduced" || text === "light" || text === "modest"
  ) return "skip";
  if (text === "play" || text === "bet" || text === "go") return "play";
  return null;
}

function gateRationale(value: Record<string, unknown>): string | null {
  if (Array.isArray(value.rationale)) {
    const first = value.rationale.find((item): item is string => typeof item === "string" && item.trim().length > 0);
    return first ? first.trim() : null;
  }
  return firstString(value, ["rationale", "reason", "note", "summary"]);
}

function parseGate(value: unknown): DrawGate | null {
  if (typeof value === "string") {
    const action = gateAction(value);
    return action ? { action, perHundredHkd: null, rationale: null } : null;
  }
  if (!isRecord(value)) return null;
  const actionRaw = firstString(value, ["action", "decision", "recommendation", "call"]);
  if (!actionRaw) return null;
  const action = gateAction(actionRaw);
  if (!action) return null;
  const money = expectedReturnFrom(value);
  return { action, perHundredHkd: money.perHundredHkd, rationale: gateRationale(value) };
}

function readFieldNumber(record: Record<string, unknown>, key: string): number | null | undefined {
  if (!(key in record)) return undefined;
  const value = record[key];
  if (value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** Values above 500 are cents per HK$100 (5400 → HK$54). Smaller figures are already HKD per HK$100. */
function perHundredFromCentsBack(centsBack: number): number {
  return centsBack > 500 ? centsBack / 100 : centsBack;
}

function looksLikePathExpected(value: Record<string, unknown>): boolean {
  if ("hitRateAny" in value || "payoutPerDraw" in value || "hitRateBreakeven" in value) return false;
  return "centsBack" in value || "lossPerYearHkd" in value || "payoutHkd" in value;
}

function pathExpectedFrom(record: Record<string, unknown>): PathExpected | null {
  const nested = isRecord(record.expected) && looksLikePathExpected(record.expected) ? record.expected : null;
  if (!nested) return null;
  const payout = readFieldNumber(nested, "payoutHkd");
  const cents = readFieldNumber(nested, "centsBack");
  const loss = readFieldNumber(nested, "lossPerYearHkd");
  const centsBack = cents === undefined ? null : cents;
  return {
    payoutHkd: payout === undefined ? null : payout,
    centsBack,
    perHundredHkd: centsBack === null ? null : Math.round(perHundredFromCentsBack(centsBack) * 10) / 10,
    lossPerYearHkd: loss === undefined ? null : loss,
  };
}

function gateFromPayload(payload: Record<string, unknown>): DrawGate | null {
  for (const key of ["gate", "drawGate", "playGate"]) {
    if (payload[key] != null) {
      const gate = parseGate(payload[key]);
      if (gate) return gate;
    }
  }
  const upcoming = payload.upcomingDraw ?? payload.upcoming;
  if (!isRecord(upcoming)) return null;
  for (const key of ["gate", "drawGate", "playGate"]) {
    if (upcoming[key] != null) {
      const gate = parseGate(upcoming[key]);
      if (gate) return gate;
    }
  }
  return null;
}

function parseStrategy(value: unknown, index: number, seen: Set<string>): NormalizedStrategy | null {
  if (!isRecord(value)) return null;
  const id = uniqueId(firstString(value, ["id", "key", "code"]) ?? "", seen, index);
  const label = presentLabel(firstString(value, ["label", "name", "title"]) ?? id);
  const planText = describePlan(value.ticketPlan)
    ?? firstString(value, ["structure", "objective", "plan"])
    ?? null;
  const rationale = rationaleFrom(value);
  const fromPlan = groupsFromValue(value.ticketPlan, null);
  const fromCombinations = groupsFromValue(value.combinations, null);
  const fromNumbers = groupsFromValue(value.numbers, null);
  const allGroups = fromPlan.length > 0 ? fromPlan : fromCombinations.length > 0 ? fromCombinations : fromNumbers;
  const combinationCount = combinationCountFrom(value.combinations) ?? combinationCountFrom(value.ticketPlan);
  return {
    id,
    label,
    tone: toneFor(id, label),
    budgetHkd: firstNumber(value, ["budgetHkd", "budget", "stakeHkd"]),
    rationale,
    planText: planText && planText !== rationale ? planText : null,
    groups: allGroups.slice(0, MAX_BALL_GROUPS),
    stakes: stakesFrom(value.ticketPlan),
    probabilities: probabilitiesFrom(value.estimatedProbabilities ?? value.probabilities),
    combinationCount,
    hiddenGroupCount: Math.max(0, allGroups.length - MAX_BALL_GROUPS),
    slipGroups: allGroups,
    expectedReturn: expectedReturnFrom(value),
    crowd: crowdFrom(value),
    stakeHkd: firstNumber(value, ["stakeHkd", "stake"]),
    recommendedStakeHkd: firstNumber(value, ["recommendedStakeHkd", "recommendedStake"]),
  };
}

export function parseRecommend(value: unknown): NormalizedRecommend | null {
  const payload = unwrap(value, "strategies");
  if (!payload) return null;
  const seen = new Set<string>();
  const strategies = (payload.strategies as unknown[]).flatMap((item, index) => {
    const strategy = parseStrategy(item, index, seen);
    return strategy ? [strategy] : [];
  });
  strategies.sort((left, right) => TONE_RANK[left.tone] - TONE_RANK[right.tone]);
  return {
    drawLabel: drawLabelFrom(payload.upcomingDraw ?? payload.upcoming),
    strategies,
    gate: gateFromPayload(payload),
  };
}

function divisionName(tier: number): string {
  const names = ["", "1st prize", "2nd prize", "3rd prize", "4th prize", "5th prize", "6th prize", "7th prize"];
  return names[tier] ?? `Division ${tier}`;
}

function tierOrder(label: string): number {
  const match = /^(\d+)/.exec(label);
  return match ? Number(match[1]) : 99;
}

function sumNullable(left: number | null, right: number | null): number | null {
  if (left === null && right === null) return null;
  return (left ?? 0) + (right ?? 0);
}

function mergeTiers(hits: readonly TierHit[]): TierHit[] {
  const totals = new Map<string, { count: number; drawWins: number | null; payoutHkd: number | null }>();
  for (const hit of hits) {
    const prev = totals.get(hit.label);
    if (!prev) {
      totals.set(hit.label, { count: hit.count, drawWins: hit.drawWins, payoutHkd: hit.payoutHkd });
      continue;
    }
    totals.set(hit.label, {
      count: prev.count + hit.count,
      drawWins: sumNullable(prev.drawWins, hit.drawWins),
      payoutHkd: sumNullable(prev.payoutHkd, hit.payoutHkd),
    });
  }
  return [...totals.entries()]
    .map(([label, value]) => ({
      label,
      count: value.count,
      drawWins: value.drawWins,
      rate: null as number | null,
      payoutHkd: value.payoutHkd,
    }))
    .sort((left, right) => tierOrder(left.label) - tierOrder(right.label) || left.label.localeCompare(right.label));
}

function withTierRates(tiers: readonly TierHit[], drawCount: number | null): TierHit[] {
  return tiers.map((tier) => ({
    ...tier,
    rate: drawCount && drawCount > 0 && tier.drawWins !== null ? tier.drawWins / drawCount : null,
  }));
}

function completePrizeTiers(tiers: readonly TierHit[], drawCount: number | null): TierHit[] {
  const byLabel = new Map(tiers.map((tier) => [tier.label, tier]));
  const complete = [1, 2, 3, 4, 5, 6, 7].map((tier) => {
    const label = divisionName(tier);
    const existing = byLabel.get(label);
    return existing ?? { label, count: 0, drawWins: 0, rate: drawCount && drawCount > 0 ? 0 : null, payoutHkd: null };
  });
  return withTierRates(complete, drawCount);
}

function tierLabelForKey(key: string): string | null {
  const prefixed = /(?:tier|division|prize)[-_\s]?([1-7])$/i.exec(key);
  if (prefixed?.[1]) return divisionName(Number(prefixed[1]));
  if (/^[1-7]$/.test(key)) return divisionName(Number(key));
  return null;
}

function parseTierValue(value: unknown): TierHit[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (!isRecord(item)) return [];
      const count = firstNumber(item, ["count", "hits", "hitCount", "wins", "winningUnits", "value", "lines"]);
      if (count === null) return [];
      const tier = firstNumber(item, ["tier", "division", "prize"]);
      const label = firstString(item, ["label", "name", "way"]) ?? (tier !== null ? divisionName(tier) : null);
      const drawWins = firstNumber(item, ["drawWins", "draws", "drawCount"]);
      const payoutHkd = firstNumber(item, ["payoutHkd", "payout", "returnedHkd"]);
      return label ? [{ label: presentLabel(label), count, drawWins, rate: null, payoutHkd }] : [];
    });
  }
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, raw]) => {
    const count = typeof raw === "number" && Number.isFinite(raw)
      ? raw
      : isRecord(raw)
        ? firstNumber(raw, ["count", "hits", "wins", "value", "lines"])
        : null;
    if (count === null) return [];
    const numeric = Number(key);
    const label = Number.isInteger(numeric) && numeric >= 1 && numeric <= 7
      ? divisionName(numeric)
      : presentLabel(key);
    const drawWins = isRecord(raw) ? firstNumber(raw, ["drawWins", "draws", "drawCount"]) : null;
    const payoutHkd = isRecord(raw) ? firstNumber(raw, ["payoutHkd", "payout", "returnedHkd"]) : null;
    return [{ label, count, drawWins, rate: null, payoutHkd }];
  });
}

function tiersFrom(summary: Record<string, unknown>): TierHit[] {
  const winWays = summary.winWays;
  if (isRecord(winWays)) {
    const counts = parseTierValue(winWays.tierCounts ?? winWays);
    const drawWins = parseTierValue(winWays.drawsWithTier ?? {});
    if (counts.length > 0 || drawWins.length > 0) {
      const drawMap = new Map(drawWins.map((tier) => [tier.label, tier.count]));
      const countMap = new Map(counts.map((tier) => [tier.label, tier.count]));
      const payoutFromCounts = new Map(counts.flatMap((tier) => (
        tier.payoutHkd === null ? [] : [[tier.label, tier.payoutHkd] as const]
      )));
      const labels = new Set([...countMap.keys(), ...drawMap.keys()]);
      return mergeTiers([...labels].map((label) => ({
        label,
        count: countMap.get(label) ?? 0,
        drawWins: drawMap.has(label) ? (drawMap.get(label) ?? 0) : null,
        rate: null,
        payoutHkd: payoutFromCounts.get(label) ?? null,
      })));
    }
  }

  for (const key of ["tierHits", "tiers", "hits", "divisions", "prizeHits", "hitSummary", "winsByTier"]) {
    const hits = parseTierValue(summary[key]);
    if (hits.length > 0) return mergeTiers(hits);
  }
  const direct = Object.entries(summary).flatMap(([key, raw]) => {
    if (typeof raw !== "number" || !Number.isFinite(raw)) return [];
    const label = tierLabelForKey(key);
    return label ? [{ label, count: raw, drawWins: null, rate: null, payoutHkd: null }] : [];
  });
  return mergeTiers(direct);
}

function readPayoutMap(value: unknown): Map<string, number> {
  const map = new Map<string, number>();
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!isRecord(item)) continue;
      const payout = firstNumber(item, ["payoutHkd", "payout", "returnedHkd", "amountHkd"]);
      if (payout === null) continue;
      const tier = firstNumber(item, ["tier", "division", "prize"]);
      const label = firstString(item, ["label", "name"]) ?? (tier !== null ? divisionName(tier) : null);
      if (label) map.set(presentLabel(label), payout);
    }
    return map;
  }
  if (!isRecord(value)) return map;
  for (const [key, raw] of Object.entries(value)) {
    const payout = typeof raw === "number" && Number.isFinite(raw)
      ? raw
      : isRecord(raw)
        ? firstNumber(raw, ["payoutHkd", "payout", "returnedHkd", "amountHkd"])
        : null;
    if (payout === null) continue;
    const numeric = Number(key);
    const label = Number.isInteger(numeric) && numeric >= 1 && numeric <= 7
      ? divisionName(numeric)
      : presentLabel(key);
    map.set(label, payout);
  }
  return map;
}

function withPayouts(tiers: readonly TierHit[], summary: Record<string, unknown>): TierHit[] {
  const sources: unknown[] = [summary.payoutByTier, summary.tierPayouts, summary.returnsByTier];
  if (isRecord(summary.winWays)) {
    sources.push(summary.winWays.payoutByTier, summary.winWays.tierPayouts);
  }
  let next = [...tiers];
  for (const source of sources) {
    if (source == null) continue;
    const payouts = readPayoutMap(source);
    if (payouts.size === 0) continue;
    const seen = new Set(next.map((tier) => tier.label));
    next = next.map((tier) => {
      const payout = payouts.get(tier.label);
      return payout === undefined ? tier : { ...tier, payoutHkd: payout };
    });
    for (const [label, payoutHkd] of payouts) {
      if (seen.has(label)) continue;
      next.push({ label, count: 0, drawWins: null, rate: null, payoutHkd });
    }
  }
  return next;
}

function parsePoint(value: unknown, index: number): EquityPoint | null {
  if (!isRecord(value)) return null;
  const drawDate = firstString(value, ["drawDate", "date"]) ?? "";
  const drawId = firstString(value, ["drawId", "id", "draw"]) ?? (drawDate ? `${drawDate}-${index}` : "");
  const equity = firstNumber(value, ["equity", "equityHkd", "bankroll", "balance"]);
  const stake = firstNumber(value, ["stake", "stakeHkd"]);
  const payout = firstNumber(value, ["payout", "payoutHkd"]);
  const pnl = firstNumber(value, ["pnl", "pnlHkd", "profit", "profitHkd"]);
  if (!drawId && !drawDate) return null;
  if (equity === null && stake === null && payout === null && pnl === null) return null;
  return { drawId: drawId || `point-${index}`, drawDate, stake, payout, pnl, equity };
}

function pointsFrom(value: unknown): EquityPoint[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((item, index) => {
      const point = parsePoint(item, index);
      return point ? [point] : [];
    })
    .sort((left, right) => left.drawDate.localeCompare(right.drawDate) || left.drawId.localeCompare(right.drawId));
}

function curveStats(points: readonly EquityPoint[]): MoneyStats {
  let totalStake = 0;
  let totalPayout = 0;
  let net = 0;
  let stakeSeen = false;
  let payoutSeen = false;
  let netSeen = false;
  for (const point of points) {
    if (point.stake !== null) {
      totalStake += point.stake;
      stakeSeen = true;
    }
    if (point.payout !== null) {
      totalPayout += point.payout;
      payoutSeen = true;
    }
    if (point.pnl !== null) {
      net += point.pnl;
      netSeen = true;
    }
  }
  let ending: number | null = null;
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const equity = points[index]?.equity;
    if (equity !== null && equity !== undefined) {
      ending = equity;
      break;
    }
  }
  const netPnlHkd = netSeen ? net : ending;
  const totalStakeHkd = stakeSeen ? totalStake : null;
  return {
    netPnlHkd,
    totalStakeHkd,
    totalPayoutHkd: payoutSeen ? totalPayout : null,
    endingEquityHkd: ending,
    roi: netPnlHkd !== null && totalStakeHkd && totalStakeHkd > 0 ? netPnlHkd / totalStakeHkd : null,
    drawCount: points.length > 0 ? points.length : null,
    source: "curve",
  };
}

function applySummary(stats: MoneyStats, summary: unknown): { stats: MoneyStats; tiers: TierHit[] } {
  if (!isRecord(summary)) return { stats, tiers: [] };
  const next: MoneyStats = { ...stats };
  const net = firstNumber(summary, ["netPnlHkd", "netPnl", "totalPnlHkd", "totalPnl", "pnlHkd", "profitHkd", "profit"]);
  const stake = firstNumber(summary, ["totalStakeHkd", "totalStake", "stakeHkd", "stakedHkd"]);
  const payout = firstNumber(summary, ["totalPayoutHkd", "totalPayout", "payoutHkd", "returnedHkd"]);
  const ending = firstNumber(summary, ["finalEquityHkd", "endingEquityHkd", "endingEquity", "equityHkd", "finalEquity"]);
  const draws = firstNumber(summary, ["draws", "drawCount", "drawsPlayed"]);
  const roi = firstNumber(summary, ["roi", "roiPct", "pnlPct", "returnRatio"]);
  let used = false;
  if (net !== null) {
    next.netPnlHkd = net;
    used = true;
  }
  if (stake !== null) {
    next.totalStakeHkd = stake;
    used = true;
  }
  if (payout !== null) {
    next.totalPayoutHkd = payout;
    used = true;
  }
  if (ending !== null) {
    next.endingEquityHkd = ending;
    used = true;
  }
  if (draws !== null && draws > 0) {
    next.drawCount = draws;
    used = true;
  }
  if (roi !== null) {
    // Accept either a fraction (-0.72) or a percent-like magnitude (-72).
    next.roi = Math.abs(roi) > 1.5 ? roi / 100 : roi;
    used = true;
  } else if (next.netPnlHkd !== null && next.totalStakeHkd && next.totalStakeHkd > 0) {
    next.roi = next.netPnlHkd / next.totalStakeHkd;
  }
  if (used) next.source = "summary";
  const parsed = withPayouts(tiersFrom(summary), summary);
  const tiers = parsed.length > 0 ? completePrizeTiers(parsed, next.drawCount) : [];
  return { stats: next, tiers };
}

const GATE_SERIES_KEYS = ["gateFiltered", "gatedEquityCurve", "gateEquityCurve", "filteredEquityCurve", "withGate", "gateSeries", "filteredBacktest"] as const;

function gateNode(record: Record<string, unknown>): unknown {
  for (const key of GATE_SERIES_KEYS) {
    if (record[key] != null) return record[key];
  }
  if (isRecord(record.series)) {
    for (const key of ["gateFiltered", "gated", "filtered", "withGate"] as const) {
      if (record.series[key] != null) return record.series[key];
    }
  }
  if (isRecord(record.summary)) {
    for (const key of ["gateFiltered", "gated", "withGate", "filtered"] as const) {
      const nested = record.summary[key];
      if (Array.isArray(nested) || isRecord(nested)) return nested;
    }
  }
  return null;
}

function skippedDrawsFrom(record: Record<string, unknown>): number | null {
  return firstNumber(record, ["skippedDraws", "drawsSkipped", "skipped", "skipCount"]);
}

function parseGateSeries(value: unknown): GateSeries | null {
  if (Array.isArray(value)) {
    const points = pointsFrom(value);
    if (points.length === 0) return null;
    return { points, stats: curveStats(points), skippedDraws: null, expected: null };
  }
  if (!isRecord(value)) return null;
  const points = pointsFrom(value.equityCurve ?? value.curve ?? value.points);
  const summary = isRecord(value.summary) ? { ...value, ...value.summary } : value;
  const applied = applySummary(curveStats(points), summary);
  const skipped = skippedDrawsFrom(summary);
  const { stats } = applied;
  const expected = pathExpectedFrom(summary) ?? pathExpectedFrom(value);
  const useful = points.length > 0
    || skipped !== null
    || stats.roi !== null
    || stats.netPnlHkd !== null
    || stats.totalStakeHkd !== null
    || expected !== null;
  if (!useful) return null;
  return { points, stats, skippedDraws: skipped, expected };
}

function parseBacktestStrategy(value: unknown, index: number, seen: Set<string>): NormalizedBacktest | null {
  if (!isRecord(value)) return null;
  const curve = value.equityCurve ?? value.curve ?? value.points;
  if (!Array.isArray(curve) && !isRecord(value.summary)) return null;
  const id = uniqueId(firstString(value, ["id", "key", "code"]) ?? "", seen, index);
  const label = presentLabel(firstString(value, ["label", "name", "title"]) ?? id);
  const points = pointsFrom(curve);
  const applied = applySummary(curveStats(points), value.summary);
  let payoutDraws = 0;
  let payoutKnown = false;
  for (const point of points) {
    if (point.payout === null) continue;
    payoutKnown = true;
    if (point.payout > 0) payoutDraws += 1;
  }
  const summaryRecord = isRecord(value.summary) ? value.summary : value;
  return {
    id,
    label,
    tone: toneFor(id, label),
    points,
    stats: applied.stats,
    tiers: applied.tiers,
    payoutDraws,
    payoutKnown,
    alwaysExpected: pathExpectedFrom(summaryRecord) ?? pathExpectedFrom(value),
    gateSeries: parseGateSeries(gateNode(value)),
  };
}

export function parseBacktest(value: unknown): NormalizedBacktest[] | null {
  const payload = unwrap(value, "strategies");
  if (!payload) return null;
  const seen = new Set<string>();
  const strategies = (payload.strategies as unknown[]).flatMap((item, index) => {
    const strategy = parseBacktestStrategy(item, index, seen);
    return strategy ? [strategy] : [];
  });

  // Top-level drawGate.strategies[].gateFiltered when the series is not on each strategy.
  const drawGate = isRecord(payload.drawGate) ? payload.drawGate : null;
  if (drawGate && Array.isArray(drawGate.strategies)) {
    const byId = new Map<string, { gate: unknown; always: unknown }>();
    for (const item of drawGate.strategies) {
      if (!isRecord(item)) continue;
      const id = firstString(item, ["id", "key", "code"]);
      if (!id) continue;
      byId.set(id, {
        gate: item.gateFiltered ?? item.gated ?? item,
        always: item.alwaysPlay ?? item.always ?? null,
      });
    }
    for (const strategy of strategies) {
      const nodes = byId.get(strategy.id);
      if (!nodes) continue;
      if (!strategy.gateSeries) {
        const series = parseGateSeries(nodes.gate);
        if (series) strategy.gateSeries = series;
      } else if (!strategy.gateSeries.expected && isRecord(nodes.gate)) {
        strategy.gateSeries.expected = pathExpectedFrom(nodes.gate);
      }
      if (!strategy.alwaysExpected && isRecord(nodes.always)) {
        strategy.alwaysExpected = pathExpectedFrom(nodes.always);
      }
    }
  }

  strategies.sort((left, right) => TONE_RANK[left.tone] - TONE_RANK[right.tone]);
  return strategies;
}

function parseCount(value: unknown): NumberCount | null {
  if (!isRecord(value) || !isBall(value.number)) return null;
  const count = firstNumber(value, ["count"]);
  if (count === null) return null;
  return { number: value.number, count };
}

export function parseHotCold(value: unknown): HotColdView | null {
  if (!isRecord(value) || !Array.isArray(value.hot) || !Array.isArray(value.cold)) return null;
  const window = firstNumber(value, ["window"]);
  const drawCount = firstNumber(value, ["drawCount"]);
  if (window === null || drawCount === null) return null;
  return {
    window,
    drawCount,
    includeSpecial: value.includeSpecial === true,
    hot: value.hot.flatMap((item) => {
      const count = parseCount(item);
      return count ? [count] : [];
    }),
    cold: value.cold.flatMap((item) => {
      const count = parseCount(item);
      return count ? [count] : [];
    }),
  };
}

export function parsePrize(value: unknown): PrizeView | null {
  if (!isRecord(value) || !("amountHkd" in value || "basis" in value)) return null;
  return {
    drawId: typeof value.drawId === "string" ? value.drawId : null,
    drawNo: typeof value.drawNo === "string" ? value.drawNo : null,
    drawAt: typeof value.drawAt === "string" ? value.drawAt : null,
    amountHkd: typeof value.amountHkd === "number" ? value.amountHkd : null,
    jackpotHkd: typeof value.jackpotHkd === "number" ? value.jackpotHkd : null,
    currency: typeof value.currency === "string" ? value.currency : "HKD",
    basis: typeof value.basis === "string" ? value.basis : "unavailable",
  };
}

function parseScheduledDraw(value: unknown): ScheduledDraw | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || typeof value.drawNo !== "string" || typeof value.drawAt !== "string") return null;
  const drawTimeSource = value.drawTimeSource === "published" || value.drawTimeSource === "usual-time"
    ? value.drawTimeSource
    : "published";
  return {
    id: value.id,
    drawNo: value.drawNo,
    drawDate: typeof value.drawDate === "string" ? value.drawDate : value.drawAt.slice(0, 10),
    isSnowball: value.isSnowball === true,
    snowballCode: typeof value.snowballCode === "string" ? value.snowballCode : null,
    snowballName: typeof value.snowballName === "string" ? value.snowballName : null,
    drawAt: value.drawAt,
    drawTimeSource,
    salesCloseAt: typeof value.salesCloseAt === "string" ? value.salesCloseAt : null,
    estimatedFirstPrizeHkd: typeof value.estimatedFirstPrizeHkd === "number" ? value.estimatedFirstPrizeHkd : null,
    jackpotHkd: typeof value.jackpotHkd === "number" ? value.jackpotHkd : null,
  };
}

export function parseSchedule(value: unknown): ScheduleResponse | null {
  if (!isRecord(value) || !Array.isArray(value.schedule)) return null;
  return {
    schedule: value.schedule.flatMap((item) => {
      const draw = parseScheduledDraw(item);
      return draw ? [draw] : [];
    }),
    timeZone: typeof value.timeZone === "string" ? value.timeZone : "Asia/Hong_Kong",
    lastScrapeAt: typeof value.lastScrapeAt === "string" ? value.lastScrapeAt : "",
  };
}
