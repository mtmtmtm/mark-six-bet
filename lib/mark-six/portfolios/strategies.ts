import { BALL_COUNT, FULL_UNIT_HKD, LINE_SIZE, PARTIAL_UNIT_HKD, type EntryKind } from "../rules";
import { hotToCold } from "../analysis/frequency";
import { choose } from "./combinatorics";
import { PRIOR_CROWD_MODEL, relativeDemand, type CrowdModel } from "./crowd";
import { balancedOrder, byRank, dealIntoGroups, lowCrowdOrder } from "./numbers";
import { DEFAULT_PRIZE_TABLE, evaluatePortfolio } from "./probability";
import type { PortfolioProbabilities, PrizeTable, StrategyId, Ticket } from "./types";

export const MIN_BUDGET_HKD = 10;
export const MAX_BUDGET_HKD = 1000;
export const DEFAULT_BUDGET_HKD = 70;

export const STRATEGY_IDS: readonly StrategyId[] = ["jackpot", "anyPrize", "breakeven"];

export const STRATEGIES: Record<StrategyId, { label: string; objective: string; structure: string }> = {
  jackpot: {
    label: "Maximize 1st prize",
    objective: "Maximize P(1st prize) by buying as many distinct six-number lines as the budget allows.",
    structure: "HK$5 partial-unit banker entries (no duplicate lines) whose lines have the lowest modelled crowd demand, so a win would be shared with fewer players. Odds are unchanged.",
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

/**
 * Index 5-sets (lexicographic) whose pairwise intersections are at most 3.
 * Two 5-banker entries whose banker sets share ≤ 3 balls cannot produce the
 * same line, because a line containing both banker sets would need ≥ 7 balls.
 */
function bankerIndexSets(count: number): number[][] {
  const chosen: number[][] = [];
  const current = [0, 1, 2, 3, 4];
  while (chosen.length < count) {
    if (chosen.every((set) => set.filter((index) => current.includes(index)).length <= 3)) chosen.push([...current]);
    let position = 4;
    while (position >= 0 && current[position] === BALL_COUNT - 5 + position) position--;
    if (position < 0) throw new Error("Ran out of banker sets");
    current[position]++;
    for (let next = position + 1; next < 5; next++) current[next] = current[next - 1] + 1;
  }
  return chosen;
}

/**
 * HK$5 banker entries with up to 44 legs. Bankers come from the low-crowd ball
 * order (index sets overlapping in ≤ 3 balls, so no line repeats); each
 * ticket's legs are the balls whose line (bankers + leg) has the lowest crowd
 * demand. Hot/cold frequency is not used: it is not a proven crowd signal.
 */
export function jackpotTickets(budgetHkd: number, crowd: CrowdModel = PRIOR_CROWD_MODEL): Ticket[] {
  const lines = Math.floor(budgetHkd / PARTIAL_UNIT_HKD);
  if (lines < 2) return [];
  const ticketCount = Math.ceil(lines / MAX_LEGS_WITH_FIVE_BANKERS);
  const order = lowCrowdOrder(crowd);
  return bankerIndexSets(ticketCount).map((indices, ticketIndex) => {
    const legCount = Math.floor(lines / ticketCount) + (ticketIndex < lines % ticketCount ? 1 : 0);
    const bankers = indices.map((index) => order[index]);
    const demand = new Map(order.map((ball) => [ball, relativeDemand(crowd, [...bankers, ball])]));
    const legs = order
      .filter((ball) => !bankers.includes(ball))
      .sort((left, right) => demand.get(left)! - demand.get(right)! || right - left)
      .slice(0, legCount);
    return { kind: "banker", bankers: sortBalls(bankers), legs: sortBalls(legs), lineStakeHkd: PARTIAL_UNIT_HKD };
  });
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
): Ticket[] {
  if (id === "jackpot") return jackpotTickets(budgetHkd, crowd);
  if (id === "anyPrize") return anyPrizeTickets(budgetHkd, counts);
  return breakevenTickets(budgetHkd, counts);
}

const probabilityCache = new Map<string, PortfolioProbabilities>();

/** Probabilities depend only on shapes and prizes, so they are cached per strategy and budget. */
export function strategyProbabilities(
  id: StrategyId,
  budgetHkd: number,
  tickets: readonly Ticket[],
  prizes: PrizeTable,
): PortfolioProbabilities {
  const key = `${id}|${budgetHkd}|${prizes.join(",")}`;
  let result = probabilityCache.get(key);
  if (!result) {
    result = evaluatePortfolio(tickets, prizes, budgetHkd);
    if (probabilityCache.size > 500) probabilityCache.clear();
    probabilityCache.set(key, result);
  }
  return result;
}
