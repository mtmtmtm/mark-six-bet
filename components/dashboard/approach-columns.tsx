"use client";

import type { CSSProperties } from "react";
import { TicketSlip } from "@/components/dashboard/ticket-slip";
import { ViewModeToggle } from "@/components/dashboard/view-mode-toggle";
import {
  formatCount,
  formatHkd,
  formatPct,
  formatPerHundred,
  resultWord,
  TONE_NAME,
  type BacktestViewMode,
} from "@/lib/dashboard/format";
import { allBelowStake, displayStats, leastNegativeId, returnBands, returnGloss } from "@/lib/dashboard/returns";
import type {
  CrowdShare,
  ExpectedReturn,
  LoadState,
  NormalizedBacktest,
  NormalizedRecommend,
  NormalizedStrategy,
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
  { id: "jackpot", tone: "jackpot" as const, title: "1st prize", text: "Max distinct 6-number lines at HK$5 PUI." },
  { id: "anyPrize", tone: "any" as const, title: "Any prize", text: "Disjoint 5+2 tickets covering as many of 1–49 as possible." },
  { id: "breakeven", tone: "even" as const, title: "Breakeven", text: "Structure for P(payout ≥ budget), often 4 disjoint singles." },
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

function formatCrowdScore(value: number): string {
  if (value >= 0 && value <= 1) return `${Math.round(value * 100)}%`;
  return value.toLocaleString("en-HK", { maximumFractionDigits: 2 });
}

function formatDemand(value: number): string {
  const digits = Math.abs(value) >= 10 ? 1 : 2;
  const text = value.toLocaleString("en-HK", { maximumFractionDigits: digits });
  return value > 0 && value < 10 ? `${text}×` : text;
}

function CrowdNote({ crowd }: { crowd: CrowdShare }) {
  const parts = [
    crowd.crowdScore !== null ? `Crowd ${formatCrowdScore(crowd.crowdScore)}` : null,
    crowd.relativeDemand !== null ? `Relative demand ${formatDemand(crowd.relativeDemand)}` : null,
  ].filter((part): part is string => part !== null);
  return (
    <p className="mt-2 text-xs leading-snug text-ink-soft">
      {parts.length > 0 ? <span className="num text-ink">{parts.join(" · ")}. </span> : null}
      Odds unchanged — a sharing prior, not a change in the chance of a win.
      {crowd.note ? ` ${crowd.note}` : ""}
    </p>
  );
}

function ReturnHero({ expected, leastNegative }: { expected: ExpectedReturn; leastNegative: boolean }) {
  const gloss = returnGloss(expected.ratio);
  if (expected.perHundredHkd === null && expected.payoutHkd === null) {
    return <p className="mt-3 text-sm text-ink-soft">Expected return not in this plan.</p>;
  }
  return (
    <div className="mt-3">
      {expected.perHundredHkd !== null ? (
        <>
          <p className="num font-display text-3xl leading-none tracking-tight" style={{ color: "var(--tone)" }}>
            {formatPerHundred(expected.perHundredHkd)}
          </p>
          <p className="mt-1 text-xs text-ink-soft">Expected back per HK$100</p>
        </>
      ) : (
        <>
          <p className="num font-display text-3xl leading-none tracking-tight" style={{ color: "var(--tone)" }}>
            {formatHkd(expected.payoutHkd)}
          </p>
          <p className="mt-1 text-xs text-ink-soft">Expected back on this stake</p>
        </>
      )}
      {gloss ? (
        <p className="mt-1 text-xs leading-snug">
          {gloss}
          {leastNegative ? " · Least negative" : ""}
        </p>
      ) : null}
      {expected.perHundredHkd !== null && expected.payoutHkd !== null ? (
        <p className="mt-1 text-xs text-ink-soft">About {formatHkd(expected.payoutHkd)} back on this stake</p>
      ) : null}
    </div>
  );
}

function ApproachColumn({
  strategy,
  track,
  leastNegative,
  viewMode,
}: {
  strategy: NormalizedStrategy;
  track: NormalizedBacktest | null;
  leastNegative: boolean;
  viewMode: BacktestViewMode;
}) {
  const featured = featuredProbability(strategy);
  const shown = track ? displayStats(track, viewMode) : null;
  const word = shown ? resultWord(shown.stats.netPnlHkd) : null;
  const resultClass = word === "Ahead" ? "text-jade" : word === "Behind" ? "text-vermilion" : "text-ink";
  const secondary = strategy.probabilities.filter((item) => item !== featured).slice(0, 2);
  const rationale = shortRationale(strategy.rationale);

  return (
    <article
      className="approach-col flex h-full flex-col"
      style={{ "--tone": `var(--tone-${strategy.tone})` } as CSSProperties}
    >
      <header className="border-b border-line pb-3">
        <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-ink-soft uppercase">{TONE_NAME[strategy.tone]}</p>
        <h2 className="mt-1 font-display text-xl leading-tight tracking-tight sm:text-2xl">{strategy.label}</h2>
        <ReturnHero expected={strategy.expectedReturn} leastNegative={leastNegative} />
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
        {strategy.budgetHkd !== null ? (
          <div>
            <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Stake</p>
            <p className="num font-semibold">{formatHkd(strategy.budgetHkd)}</p>
          </div>
        ) : null}
        {secondary.map((item) => (
          <div key={item.label}>
            <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">{item.label}</p>
            <p className="num font-semibold">{item.display}</p>
          </div>
        ))}
      </div>

      {strategy.planText ? <p className="mt-3 text-sm leading-snug text-ink-soft">{strategy.planText}</p> : null}
      {rationale ? <p className="mt-2 text-sm leading-snug">{rationale}</p> : null}
      {strategy.tone === "jackpot" && strategy.crowd ? <CrowdNote crowd={strategy.crowd} /> : null}

      <div className="mt-3 min-h-0 flex-1">
        <TicketSlip groups={strategy.slipGroups} heading={strategy.label} />
      </div>

      {shown ? (
        <footer className="mt-4 border-t border-line pt-3">
          <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">
            Backtest PnL · {shown.usingGate ? "gate filtered" : "always play"}
            {shown.stats.drawCount ? ` · ${shown.stats.drawCount.toLocaleString("en-HK")} draws` : ""}
            {shown.usingGate && shown.gate?.skippedDraws != null
              ? ` · skipped ${shown.gate.skippedDraws.toLocaleString("en-HK")}`
              : ""}
          </p>
          <p className={`num mt-1 font-display text-2xl leading-none ${resultClass}`}>
            <span className="mr-1.5 align-middle font-sans text-[0.65rem] font-semibold tracking-[0.12em] uppercase">{word}</span>
            {formatPct(shown.stats.roi)}
          </p>
          <p className={`num mt-1 text-sm ${resultClass}`}>{formatHkd(shown.stats.netPnlHkd)}</p>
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

  return (
    <section id="plans" className="scroll-mt-4" aria-busy={loading || undefined}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-ink-soft uppercase">
            {recommend.status === "ready" && recommend.data.drawLabel
              ? `Draw ${recommend.data.drawLabel}`
              : "Approaches"}
          </p>
          <h1 className={skip ? "font-display text-xl tracking-tight" : "font-display text-2xl tracking-tight sm:text-3xl"}>
            {skip ? "Optional ticket plans" : `Three ways to spend ${formatHkd(budget)}`}
          </h1>
          {skip ? (
            <p className="mt-1 text-sm text-ink-soft">The draw gate recommends keeping your budget.</p>
          ) : belowStake ? (
            <p className="mt-1 max-w-xl text-sm text-ink-soft">
              Every approach expects less back than it stakes.
              {bestId ? " Least negative is still a loss." : ""}
            </p>
          ) : null}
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
              {showSkipPlans ? "Hide plans" : "Show plans anyway"}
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
              leastNegative={strategy.id === bestId}
              viewMode={viewMode}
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
