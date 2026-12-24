"use client";

import type { CSSProperties } from "react";
import { TicketSlip } from "@/components/dashboard/ticket-slip";
import { ViewModeToggle } from "@/components/dashboard/view-mode-toggle";
import {
  crowdDemandWords,
  formatCount,
  formatHkd,
  formatPerHundred,
  TONE_NAME,
  type BacktestViewMode,
} from "@/lib/dashboard/format";
import {
  allBelowStake,
  displayStats,
  leastNegativeId,
  pastResultsLuckNote,
  recommendedStakeHkd,
  returnBands,
  returnGloss,
} from "@/lib/dashboard/returns";
import type {
  CrowdShare,
  DrawGate,
  ExpectedReturn,
  LoadState,
  NormalizedBacktest,
  NormalizedRecommend,
  NormalizedStrategy,
  PathExpected,
  ProbabilityItem,
  ReturnBand,
  TierHit,
  Tone,
} from "@/lib/dashboard/types";

const FEATURED: Record<Tone, RegExp> = {
  jackpot: /1st|first|jackpot/i,
  any: /\bany\b/i,
  even: /break|even/i,
  other: /.*/,
};

const FALLBACK_AIMS = [
  { id: "jackpot", tone: "jackpot" as const, title: "1st prize", text: "Lines chosen to avoid commonly held numbers. Odds stay the same." },
  { id: "anyPrize", tone: "any" as const, title: "Any prize", text: "Cover as many of 1–49 as the budget allows, with little overlap." },
  { id: "breakeven", tone: "even" as const, title: "Breakeven", text: "A few separate lines, so a small prize can return the stake." },
];

function featuredProbability(strategy: NormalizedStrategy): ProbabilityItem | null {
  return strategy.probabilities.find((item) => FEATURED[strategy.tone].test(item.label)) ?? strategy.probabilities[0] ?? null;
}

function shortRationale(text: string | null): string | null {
  if (!text) return null;
  const first = text.split(/(?<=[.!?])\s+/)[0] ?? text;
  return first.length > 140 ? `${first.slice(0, 137)}…` : first;
}

function planError(code: number | "network" | "shape"): string {
  if (code === 404) return "Ticket plans are not in this build yet.";
  if (code === "network") return "Ticket plans could not be reached.";
  if (code === "shape") return "Ticket plans came back in an unexpected shape.";
  return `Ticket plans returned status ${code}.`;
}

function recordError(code: number | "network" | "shape"): string {
  if (code === 404) return "Model record not published yet.";
  if (code === "network") return "Model record unreachable.";
  if (code === "shape") return "Model record shape unexpected.";
  return `Model record status ${code}.`;
}

function bandFigure(band: ReturnBand): string {
  const wins = band.drawWins !== null
    ? `${band.drawWins.toLocaleString("en-HK")} ${band.drawWins === 1 ? "draw" : "draws"}`
    : `${band.count.toLocaleString("en-HK")} ${band.count === 1 ? "line" : "lines"}`;
  return band.payoutHkd === null ? wins : `${wins} · ${formatHkd(band.payoutHkd)}`;
}

function BandSplit({ tiers }: { tiers: readonly TierHit[] }) {
  const bands = returnBands(tiers);
  if (!bands) {
    return <p className="mt-3 text-[0.65rem] leading-snug text-ink-soft">Prize split not in this record.</p>;
  }
  return (
    <div className="mt-3">
      <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Where wins landed</p>
      <dl className="mt-1.5 space-y-1 text-xs">
        {bands.map((band) => (
          <div key={band.id} className="flex justify-between gap-3">
            <dt className="font-medium text-ink">{band.label}</dt>
            <dd className="num text-right">{bandFigure(band)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-[0.65rem] leading-snug text-ink-soft">
        7th, then 4th–6th, then 1st–3rd. A draw that hits two prizes in a group is counted twice.
      </p>
    </div>
  );
}

function CrowdNote({ crowd }: { crowd: CrowdShare }) {
  const words = crowdDemandWords(crowd);
  return (
    <p className="mt-2 text-xs leading-snug text-ink-soft">
      {words ? <span className="text-ink">{words} </span> : null}
      Odds unchanged — a sharing prior, not a change in the chance of a win.
      {crowd.note ? ` ${crowd.note}` : ""}
    </p>
  );
}

function expectedFromPlan(plan: ExpectedReturn): PathExpected | null {
  if (plan.perHundredHkd === null && plan.payoutHkd === null) return null;
  return {
    payoutHkd: plan.payoutHkd,
    centsBack: plan.perHundredHkd,
    perHundredHkd: plan.perHundredHkd,
    lossPerYearHkd: null,
  };
}

function ReturnHero({ expected }: { expected: PathExpected | null }) {
  if (!expected || (expected.perHundredHkd === null && expected.payoutHkd === null && expected.lossPerYearHkd === null)) {
    return <p className="mt-3 text-sm text-ink-soft">Expected return not in this record.</p>;
  }
  const ratio = expected.perHundredHkd !== null ? expected.perHundredHkd / 100 : null;
  const gloss = returnGloss(ratio);
  return (
    <div className="mt-3">
      {expected.perHundredHkd !== null ? (
        <>
          <p className="num font-display text-3xl leading-none tracking-tight" style={{ color: "var(--tone)" }}>
            {formatPerHundred(expected.perHundredHkd)}
          </p>
          <p className="mt-1 text-xs text-ink-soft">Expected back per HK$100</p>
        </>
      ) : expected.payoutHkd !== null ? (
        <>
          <p className="num font-display text-3xl leading-none tracking-tight" style={{ color: "var(--tone)" }}>
            {formatHkd(expected.payoutHkd)}
          </p>
          <p className="mt-1 text-xs text-ink-soft">Expected payout</p>
        </>
      ) : null}
      {expected.lossPerYearHkd !== null ? (
        <p className="num mt-2 text-sm">
          Expected loss per year {formatHkd(expected.lossPerYearHkd)}
        </p>
      ) : (
        <p className="mt-2 text-xs text-ink-soft">Expected loss per year not in this record.</p>
      )}
      {gloss ? <p className="mt-1 text-xs leading-snug">{gloss}</p> : null}
    </div>
  );
}

function ApproachColumn({
  strategy,
  track,
  viewMode,
  gate,
  skip,
}: {
  strategy: NormalizedStrategy;
  track: NormalizedBacktest | null;
  viewMode: BacktestViewMode;
  gate: DrawGate | null;
  skip: boolean;
}) {
  const featured = featuredProbability(strategy);
  const shown = track ? displayStats(track, viewMode) : null;
  const expected = shown?.expected ?? expectedFromPlan(strategy.expectedReturn);
  const secondary = strategy.probabilities.filter((item) => item !== featured).slice(0, 2);
  const rationale = shortRationale(strategy.rationale);
  const stake = recommendedStakeHkd(strategy, gate);
  const luck = shown ? pastResultsLuckNote(track!.tiers, track!.stats.drawCount) : null;
  const pastClass = shown?.stats.netPnlHkd != null && shown.stats.netPnlHkd < 0 ? "text-vermilion" : "text-ink";

  return (
    <article
      className="approach-col flex h-full flex-col"
      style={{ "--tone": `var(--tone-${strategy.tone})` } as CSSProperties}
    >
      <header className="border-b border-line pb-3">
        <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-ink-soft uppercase">{TONE_NAME[strategy.tone]}</p>
        <h2 className="mt-1 font-display text-xl leading-tight tracking-tight sm:text-2xl">{strategy.label}</h2>
        <ReturnHero expected={expected} />
      </header>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm">
        {featured ? (
          <div>
            <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Objective</p>
            <p className="num font-semibold">{featured.display}</p>
            <p className="text-[0.65rem] text-ink-soft">{featured.label}</p>
          </div>
        ) : null}
        {strategy.combinationCount !== null ? (
          <div>
            <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Lines</p>
            <p className="num font-semibold">{formatCount(strategy.combinationCount, "line", "lines")}</p>
          </div>
        ) : null}
        {stake !== null ? (
          <div>
            <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Recommended stake</p>
            <p className="num font-semibold">{formatHkd(stake)}</p>
          </div>
        ) : null}
        {secondary.map((item) => (
          <div key={item.label}>
            <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">{item.label}</p>
            <p className="num font-semibold">{item.display}</p>
          </div>
        ))}
      </div>

      {skip ? (
        <p className="mt-3 text-sm font-medium">The model says stake HK$0 on this draw.</p>
      ) : null}
      {strategy.planText ? <p className="mt-3 text-sm leading-snug text-ink-soft">{strategy.planText}</p> : null}
      {rationale ? <p className="mt-2 text-sm leading-snug">{rationale}</p> : null}
      {strategy.tone === "jackpot" && strategy.crowd ? <CrowdNote crowd={strategy.crowd} /> : null}

      <div className="mt-3 min-h-0 flex-1">
        <TicketSlip groups={strategy.slipGroups} heading={strategy.label} />
      </div>

      {shown ? (
        <footer className="mt-4 border-t border-line pt-3">
          <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">
            Past results · {shown.usingGate ? "gate filtered" : "always play"}
            {shown.stats.drawCount ? ` · ${shown.stats.drawCount.toLocaleString("en-HK")} draws` : ""}
            {shown.usingGate && shown.gate?.skippedDraws != null
              ? ` · skipped ${shown.gate.skippedDraws.toLocaleString("en-HK")}`
              : ""}
          </p>
          <p className={`num mt-1 font-display text-2xl leading-none ${pastClass}`}>
            {formatHkd(shown.stats.netPnlHkd)}
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-ink-soft">Staked</dt>
              <dd className="num">{formatHkd(shown.stats.totalStakeHkd)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-soft">Returned</dt>
              <dd className="num">{formatHkd(shown.stats.totalPayoutHkd)}</dd>
            </div>
          </dl>
          {luck ? <p className="mt-2 text-[0.7rem] leading-snug text-ink-soft">{luck}</p> : null}
          {!shown.usingGate ? <BandSplit tiers={track!.tiers} /> : (
            <p className="mt-3 text-[0.65rem] leading-snug text-ink-soft">
              Prize-band hits stay on always-play (same tickets; only stake timing changes under the gate).
            </p>
          )}
        </footer>
      ) : null}
    </article>
  );
}

export function ApproachColumns({
  budget,
  recommend,
  backtest,
  viewMode,
  onViewMode,
  skip,
  showSkipPlans,
  onToggleSkipPlans,
  onRetry,
}: {
  budget: number;
  recommend: LoadState<NormalizedRecommend>;
  backtest: LoadState<NormalizedBacktest[]>;
  viewMode: BacktestViewMode;
  onViewMode: (mode: BacktestViewMode) => void;
  skip: boolean;
  showSkipPlans: boolean;
  onToggleSkipPlans: () => void;
  onRetry: () => void;
}) {
  const strategies = recommend.status === "ready" ? recommend.data.strategies : [];
  const tracks = backtest.status === "ready" ? backtest.data : [];
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const loading = recommend.status === "loading" || backtest.status === "loading";
  const bestId = leastNegativeId(strategies);
  const belowStake = allBelowStake(strategies);
  const gate = recommend.status === "ready" ? recommend.data.gate : null;
  const skipReason = gate?.rationale?.trim() || "The recommended stake on this draw is HK$0.";

  return (
    <section id="plans" className="scroll-mt-4" aria-busy={loading || undefined}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-ink-soft uppercase">
            {recommend.status === "ready" && recommend.data.drawLabel
              ? `Draw ${recommend.data.drawLabel}`
              : "Approaches"}
          </p>
          {skip ? (
            <>
              <h1 className="font-display text-[clamp(2.4rem,7vw,3.6rem)] leading-none tracking-tight text-vermilion">SKIP</h1>
              <p className="num mt-2 text-lg font-semibold">Recommended stake HK$0</p>
              <p className="mt-1 max-w-xl text-sm leading-snug">{skipReason}</p>
            </>
          ) : (
            <>
              <h1 className="font-display text-2xl tracking-tight sm:text-3xl">
                Three ways to spend {formatHkd(budget)}
              </h1>
              {belowStake ? (
                <p className="mt-1 max-w-xl text-sm text-ink-soft">
                  Every approach expects less back than it stakes.
                  {bestId ? " The least negative expected return is still a loss." : ""}
                </p>
              ) : null}
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {skip && strategies.length > 0 ? (
            <button
              type="button"
              className="stepper"
              aria-controls="ticket-plans"
              aria-expanded={showSkipPlans}
              onClick={onToggleSkipPlans}
            >
              {showSkipPlans ? "Hide the tickets" : "See the tickets anyway"}
            </button>
          ) : null}
          <ViewModeToggle value={viewMode} onChange={onViewMode} />
          {(recommend.status === "error" || backtest.status === "error") ? (
            <button type="button" className="stepper" onClick={onRetry}>
              Check again
            </button>
          ) : null}
        </div>
      </div>

      {recommend.status === "error" ? (
        <p role="alert" className="mb-3 text-sm text-vermilion">{planError(recommend.code)}</p>
      ) : null}
      {backtest.status === "error" ? (
        <p role="alert" className="mb-3 text-sm text-vermilion">{recordError(backtest.code)}</p>
      ) : null}

      {loading && strategies.length === 0 ? (
        <div className="grid gap-3 lg:grid-cols-3">
          {FALLBACK_AIMS.map((aim) => (
            <div key={aim.id} className="approach-col approach-col--loading" style={{ "--tone": `var(--tone-${aim.tone})` } as CSSProperties}>
              <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-ink-soft uppercase">{aim.title}</p>
              <p className="mt-6 text-sm text-ink-soft">Loading…</p>
            </div>
          ))}
        </div>
      ) : null}

      {recommend.status === "error" && strategies.length === 0 ? (
        <div className="grid gap-3 lg:grid-cols-3">
          {FALLBACK_AIMS.map((aim) => (
            <div key={aim.id} className="approach-col" style={{ "--tone": `var(--tone-${aim.tone})` } as CSSProperties}>
              <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-ink-soft uppercase">{aim.title}</p>
              <h2 className="mt-1 font-display text-xl tracking-tight">{aim.title}</h2>
              <p className="mt-3 text-sm text-ink-soft">{aim.text}</p>
            </div>
          ))}
        </div>
      ) : null}

      {skip && showSkipPlans && strategies.length > 0 ? (
        <p className="mb-3 text-sm font-medium">The model says stake HK$0 on this draw.</p>
      ) : null}

      {strategies.length > 0 ? (
        <div
          id="ticket-plans"
          className={skip && !showSkipPlans ? "hidden" : "grid gap-3 lg:grid-cols-3 lg:items-stretch"}
        >
          {strategies.map((strategy) => (
            <ApproachColumn
              key={strategy.id}
              strategy={strategy}
              track={byId.get(strategy.id) ?? null}
              viewMode={viewMode}
              gate={gate}
              skip={skip}
            />
          ))}
        </div>
      ) : null}

      {recommend.status === "ready" && strategies.length === 0 ? (
        <p className="text-sm text-ink-soft">No plan was returned for this budget.</p>
      ) : null}
    </section>
  );
}
