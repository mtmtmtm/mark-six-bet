import { BALL_COUNT, FULL_UNIT_HKD, LINE_SIZE, PARTIAL_UNIT_HKD, type EntryKind } from "../rules";
import { hotToCold } from "../analysis/frequency";
import { choose } from "./combinatorics";
import { PRIOR_CROWD_MODEL, relativeDemand, type CrowdModel } from "./crowd";
import { LOW_DEMAND_BAND, LOW_DEMAND_SLACK, balancedOrder, byRank, createRng, dealIntoGroups, lowCrowdOrder, sampleSpreadBankers, sampleWeightedWithoutReplacement } from "./numbers";
import { DEFAULT_PRIZE_TABLE, evaluatePortfolio } from "./probability";
import type { PortfolioProbabilities, PrizeTable, StrategyId, Ticket } from "./types";

export const MIN_BUDGET_HKD = 10;
export const MAX_BUDGET_HKD = 1000;
/** Same default as the desk (`lib/dashboard/format.ts`). */
export const DEFAULT_BUDGET_HKD = 20;

export const STRATEGY_IDS: readonly StrategyId[] = ["jackpot", "anyPrize", "breakeven"];

export const STRATEGIES: Record<StrategyId, { label: string; objective: string; structure: string }> = {
  jackpot: {
    label: "Maximize 1st prize",
    objective: "Maximize P(1st prize) by buying as many distinct six-number lines as the budget allows, sampled from a low-demand band and spread across the 1–49 board so a win is shared with fewer players.",
    structure: "HK$5 partial-unit banker entries (no duplicate lines) sampled from a low-demand band, with bankers seeded across low/mid/high thirds so they are not one high-number block. Birthday and month numbers, runs and 8s stay soft crowd features. Odds are unchanged.",
  },
  anyPrize: {
    label: "Maximize any prize",
    objective: "Maximize P(any prize, 7th or better) in a single draw.",
    structure: "Disjoint 5 Bankers + 2 Legs entries at HK$5 per line, covering up to all 49 balls; extra tickets follow an affine-plane wheel so every pair of balls appears together at most once per cycle.",
  },
  breakeven: {
    label: "Maximize breakeven",
    objective: "Maximize P(payout ≥ budget) in a single draw.",
    structure: "Disjoint entries whose cheapest win already returns the budget; 4 disjoint singles at budget/4 when the budget is a multiple of HK$40.",
  },
};

// --- Jackpot -----------------------------------------------------------------

/** Most legs a 5-banker entry can take while staying within 49 balls. */
const MAX_LEGS_WITH_FIVE_BANKERS = BALL_COUNT - 5;

/** Banker sets that share at most three balls cannot produce the same six-ball line. */
function distinctBankerSet(bankers: number[], tickets: readonly Ticket[]): boolean {
  return tickets.every((ticket) => ticket.bankers.filter((ball) => bankers.includes(ball)).length <= 3);
}

function fallbackBankers(order: readonly number[], tickets: readonly Ticket[]): number[] {
  const indices = [0, 1, 2, 3, 4];
  while (true) {
    const bankers = indices.map((index) => order[index]);
    if (distinctBankerSet(bankers, tickets)) return bankers;

    let position = indices.length - 1;
    while (position >= 0 && indices[position] === order.length - indices.length + position) position--;
    if (position < 0) throw new Error("Ran out of distinct banker sets");
    indices[position]++;
    for (let next = position + 1; next < indices.length; next++) indices[next] = indices[next - 1] + 1;
  }
}

/** Prefer a wider low-demand shortlist so each spectrum third still has candidates. */
const JACKPOT_SHORTLIST = 30;

export function jackpotTickets(budgetHkd: number, crowd: CrowdModel = PRIOR_CROWD_MODEL, seed = 0): Ticket[] {
  const lines = Math.floor(budgetHkd / PARTIAL_UNIT_HKD);
  if (lines < 2) return [];
  const ticketCount = Math.ceil(lines / MAX_LEGS_WITH_FIVE_BANKERS);
  const order = lowCrowdOrder(crowd, JACKPOT_SHORTLIST);
  const shortlist = order.slice(0, JACKPOT_SHORTLIST).map((ball) => ({ id: ball, weight: 1 / relativeDemand(crowd, [ball]) }));
  const tickets: Ticket[] = [];
  for (let ticketIndex = 0; ticketIndex < ticketCount; ticketIndex++) {
    const rng = createRng(seed + ticketIndex * 9973);
    const legCount = Math.floor(lines / ticketCount) + (ticketIndex < lines % ticketCount ? 1 : 0);
    let bankers = sampleSpreadBankers(shortlist, 5, rng);
    for (let attempt = 0; attempt < 32 && !distinctBankerSet(bankers, tickets); attempt++) {
      bankers = sampleSpreadBankers(shortlist, 5, rng);
    }
    if (!distinctBankerSet(bankers, tickets)) bankers = fallbackBankers(order, tickets);

    const candidates = order
      .filter((ball) => !bankers.includes(ball))
      .map((ball) => ({ id: ball, demand: relativeDemand(crowd, [...bankers, ball]) }))
      .sort((left, right) => left.demand - right.demand || right.id - left.id);
    const band = Math.max(LOW_DEMAND_BAND, candidates[0].demand * LOW_DEMAND_SLACK);
    const eligible = candidates.filter(({ demand }) => demand <= band);
    const legs = sampleWeightedWithoutReplacement(
      eligible.map(({ id, demand }) => ({ id, weight: 1 / demand })),
      legCount,
      rng,
    );
    const shortfall = legCount - legs.length;
    legs.push(...candidates.slice(eligible.length, eligible.length + shortfall).map(({ id }) => id));
    tickets.push({ kind: "banker", bankers: sortBalls(bankers), legs: sortBalls(legs), lineStakeHkd: PARTIAL_UNIT_HKD });
  }
  return tickets;
}

// --- Any prize ---------------------------------------------------------------

const PLANE = 7; // 49 balls = points of the affine plane over Z7
const GROUPS_PER_CYCLE = PLANE * (PLANE + 1); // 8 parallel classes × 7 lines = 56
const LEG_PAIRS = 3; // disjoint leg pairs per 7-set, so lines never repeat
export const MAX_ANY_PRIZE_TICKETS = GROUPS_PER_CYCLE * LEG_PAIRS;

/**
 * 5 Bankers + 2 Legs tickets at HK$5/line. The first 7 tickets partition 1–49
 * (balls dealt hot→cold round-robin so each ticket mixes hot and cold). Later
 * tickets use the other parallel classes of the affine plane AG(2,7), where any
 * two balls share exactly one 7-set, then rotate the leg pair.
 */
export function anyPrizeTickets(budgetHkd: number, counts: readonly number[]): Ticket[] {
  const ticketCount = Math.min(Math.floor(budgetHkd / (2 * PARTIAL_UNIT_HKD)), MAX_ANY_PRIZE_TICKETS);
  const ranking = hotToCold(counts);
  // Point (x, y): x = class-0 group, y = position within the group (hottest first).
  const grid = dealIntoGroups(ranking, new Array(PLANE).fill(PLANE)).map((group) => byRank(group, ranking));
  const tickets: Ticket[] = [];
  for (let index = 0; index < ticketCount; index++) {
    const cycle = Math.floor(index / GROUPS_PER_CYCLE);
    const within = index % GROUPS_PER_CYCLE;
    const parallelClass = Math.floor(within / PLANE);
    const offset = within % PLANE;
    const points = Array.from({ length: PLANE }, (_, x) =>
      parallelClass === 0 ? grid[offset][x] : grid[x][((parallelClass - 1) * x + offset) % PLANE],
    );
    const group = byRank(points, ranking);
    const legStart = PLANE - 2 * (cycle + 1); // cycle 0: two coldest are legs
    const legs = group.slice(legStart, legStart + 2);
    const bankers = group.filter((ball) => !legs.includes(ball));
    tickets.push({ kind: "banker", bankers: sortBalls(bankers), legs: sortBalls(legs), lineStakeHkd: PARTIAL_UNIT_HKD });
  }
  return tickets;
}

// --- Breakeven ---------------------------------------------------------------

export interface BreakevenShape {
  kind: EntryKind;
  bankerCount: number;
  selections: number;
  ticketCount: number;
  lineStakeHkd: number;
  probability: number;
}

function shapeCandidates(budgetHkd: number): Omit<BreakevenShape, "probability">[] {
  const candidates: Omit<BreakevenShape, "probability">[] = [];
  for (let count = 1; count * LINE_SIZE <= BALL_COUNT; count++) {
    const units = Math.floor(budgetHkd / (count * FULL_UNIT_HKD));
    if (units >= 1) {
      candidates.push({ kind: "single", bankerCount: 0, selections: LINE_SIZE, ticketCount: count, lineStakeHkd: units * FULL_UNIT_HKD });
    }
  }
  const pui: [EntryKind, number, number][] = [
    ["banker", 5, 7], ["banker", 4, 7], ["banker", 3, 7], ["banker", 2, 7], ["banker", 1, 7],
    ["multiple", 0, 7], ["multiple", 0, 8],
  ];
  for (const [kind, bankerCount, selections] of pui) {
    const linesPerTicket = choose(selections - bankerCount, LINE_SIZE - bankerCount);
    for (let count = 1; count * selections <= BALL_COUNT; count++) {
      const lines = count * linesPerTicket;
      const units = Math.floor(budgetHkd / (lines * FULL_UNIT_HKD));
      const lineStakeHkd = units >= 1 ? units * FULL_UNIT_HKD : lines * PARTIAL_UNIT_HKD <= budgetHkd ? PARTIAL_UNIT_HKD : 0;
      if (lineStakeHkd) candidates.push({ kind, bankerCount, selections, ticketCount: count, lineStakeHkd });
    }
  }
  return candidates;
}

function shapeTickets(shape: Omit<BreakevenShape, "probability">, groups: readonly number[][]): Ticket[] {
  return groups.slice(0, shape.ticketCount).map((group) => ({
    kind: shape.kind,
    bankers: sortBalls(group.slice(0, shape.bankerCount)),
    legs: sortBalls(group.slice(shape.bankerCount)),
    lineStakeHkd: shape.lineStakeHkd,
  }));
}

const breakevenCache = new Map<number, BreakevenShape>();

/**
 * Searches disjoint single-draw structures (singles, every 7-selection banker
 * or multiple, 8-number multiples; 1 to max disjoint copies; largest legal
 * stake) for the highest exact P(payout ≥ budget). Probabilities do not depend
 * on which balls are used, so the result is cached per budget. The search
 * reproduces the budget tiers of the strategy notes (e.g. HK$10 → one
 * 5 Bankers + 2 Legs, HK$40k → 4 singles at k units, HK$70 → two 7-number
 * multiples). Earlier candidates win ties, so singles are preferred.
 */
export function optimalBreakevenShape(budgetHkd: number): BreakevenShape {
  const cached = breakevenCache.get(budgetHkd);
  if (cached) return cached;
  const sequential = Array.from({ length: BALL_COUNT }, (_, index) => index + 1);
  let best: BreakevenShape | null = null;
  for (const candidate of shapeCandidates(budgetHkd)) {
    const groups = Array.from({ length: candidate.ticketCount }, (_, index) =>
      sequential.slice(index * candidate.selections, (index + 1) * candidate.selections),
    );
    const { breakeven } = evaluatePortfolio(shapeTickets(candidate, groups), DEFAULT_PRIZE_TABLE, budgetHkd);
    if (!best || breakeven > best.probability + 1e-12) best = { ...candidate, probability: breakeven };
  }
  if (!best) throw new Error(`No breakeven structure fits HK$${budgetHkd}`);
  breakevenCache.set(budgetHkd, best);
  return best;
}

/**
 * Fills the optimal breakeven shape with balls: a hot/cold alternating order
 * dealt round-robin so each disjoint ticket mixes hot and cold balls; within a
 * ticket the hotter balls are bankers. Ball choice does not change probability.
 */
export function breakevenTickets(budgetHkd: number, counts: readonly number[]): Ticket[] {
  const shape = optimalBreakevenShape(budgetHkd);
  const ranking = hotToCold(counts);
  const groups = dealIntoGroups(balancedOrder(counts), new Array(shape.ticketCount).fill(shape.selections))
    .map((group) => byRank(group, ranking));
  return shapeTickets(shape, groups);
}

// --- Shared ------------------------------------------------------------------

function sortBalls(balls: number[]): number[] {
  return [...balls].sort((left, right) => left - right);
}

/**
 * Builds a strategy's tickets. `counts` (recent main-number frequencies) only
 * spread ball choice for the coverage strategies; fixed 4th–7th prizes do not
 * depend on how popular a line is. The jackpot strategy uses the crowd model.
 */
export function buildPortfolio(
  id: StrategyId,
  budgetHkd: number,
  counts: readonly number[],
  crowd: CrowdModel = PRIOR_CROWD_MODEL,
  seed = 0,
): Ticket[] {
  if (id === "jackpot") return jackpotTickets(budgetHkd, crowd, seed);
  if (id === "anyPrize") return anyPrizeTickets(budgetHkd, counts);
  return breakevenTickets(budgetHkd, counts);
}

const probabilityCache = new Map<string, PortfolioProbabilities>();

/** Multiple jackpot tickets can have different overlap across seeds. */
export function strategyProbabilities(
  id: StrategyId,
  budgetHkd: number,
  tickets: readonly Ticket[],
  prizes: PrizeTable,
): PortfolioProbabilities {
  const layout = id === "jackpot" && tickets.length > 1 ? JSON.stringify(tickets) : "";
  const key = `${id}|${budgetHkd}|${prizes.join(",")}|${layout}`;
  let result = probabilityCache.get(key);
  if (!result) {
    result = evaluatePortfolio(tickets, prizes, budgetHkd);
    if (probabilityCache.size > 500) probabilityCache.clear();
    probabilityCache.set(key, result);
  }
  return result;
}
