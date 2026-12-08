"use client";

import type { CSSProperties } from "react";
import { NumberGroups } from "@/components/dashboard/balls";
import { formatCount, formatHkd, formatPct, formatRatePct, resultWord, TONE_NAME } from "@/lib/dashboard/format";
import type {
  LoadState,
  NormalizedBacktest,
  NormalizedRecommend,
  NormalizedStrategy,
  ProbabilityItem,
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

function PrizeWinTable({ tiers }: { tiers: readonly TierHit[] }) {
  if (tiers.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Wins by prize</p>
      <table className="prize-sheet mt-1.5 w-full text-xs">
        <caption className="sr-only">Win count and win rate by prize division</caption>
        <thead>
          <tr>
            <th scope="col" className="text-left">Prize</th>
            <th scope="col" className="text-right">Wins</th>
            <th scope="col" className="text-right">Rate</th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((tier) => {
            const wins = tier.drawWins ?? tier.count;
            return (
              <tr key={tier.label}>
                <th scope="row" className="font-medium text-ink">{tier.label.replace(" prize", "")}</th>
                <td className="num text-right">{wins.toLocaleString("en-HK", { maximumFractionDigits: 0 })}</td>
                <td className="num text-right">{formatRatePct(tier.rate)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1 text-[0.65rem] leading-snug text-ink-soft">
        Wins = draws with that division. Rate = wins ÷ draws played.
      </p>
    </div>
  );
}

function ApproachColumn({
  strategy,
  track,
}: {
  strategy: NormalizedStrategy;
  track: NormalizedBacktest | null;
}) {
  const featured = featuredProbability(strategy);
  const word = track ? resultWord(track.stats.netPnlHkd) : null;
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
        {featured ? (
          <p className="num mt-3 font-display text-3xl leading-none tracking-tight" style={{ color: `var(--tone-${strategy.tone})` }}>
            {featured.display}
          </p>
        ) : null}
        {featured ? <p className="mt-1 text-xs text-ink-soft">{featured.label}</p> : null}
      </header>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm">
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

      <div className="mt-3 min-h-0 flex-1">
        <NumberGroups groups={strategy.groups.slice(0, 4)} hiddenCount={strategy.hiddenGroupCount + Math.max(0, strategy.groups.length - 4)} compact />
      </div>

      {track ? (
        <footer className="mt-4 border-t border-line pt-3">
          <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">
            Backtest PnL
            {track.stats.drawCount ? ` · ${track.stats.drawCount.toLocaleString("en-HK")} draws` : ""}
          </p>
          <p className={`num mt-1 font-display text-2xl leading-none ${resultClass}`}>
            <span className="mr-1.5 align-middle font-sans text-[0.65rem] font-semibold tracking-[0.12em] uppercase">{word}</span>
            {formatPct(track.stats.roi)}
          </p>
          <p className={`num mt-1 text-sm ${resultClass}`}>{formatHkd(track.stats.netPnlHkd)}</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-ink-soft">Staked</dt>
              <dd className="num">{formatHkd(track.stats.totalStakeHkd)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-soft">Returned</dt>
              <dd className="num">{formatHkd(track.stats.totalPayoutHkd)}</dd>
            </div>
          </dl>
          <PrizeWinTable tiers={track.tiers} />
        </footer>
      ) : null}
    </article>
  );
}

export function ApproachColumns({
  budget,
  recommend,
  backtest,
  onRetry,
}: {
  budget: number;
  recommend: LoadState<NormalizedRecommend>;
  backtest: LoadState<NormalizedBacktest[]>;
  onRetry: () => void;
}) {
  const strategies = recommend.status === "ready" ? recommend.data.strategies : [];
  const tracks = backtest.status === "ready" ? backtest.data : [];
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const loading = recommend.status === "loading" || backtest.status === "loading";

  return (
    <section id="plans" className="scroll-mt-4" aria-busy={loading || undefined}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-ink-soft uppercase">
            {recommend.status === "ready" && recommend.data.drawLabel
              ? `Draw ${recommend.data.drawLabel}`
              : "Approaches"}
          </p>
          <h1 className="font-display text-2xl tracking-tight sm:text-3xl">
            Three ways to spend {formatHkd(budget)}
          </h1>
        </div>
        {(recommend.status === "error" || backtest.status === "error") ? (
          <button type="button" className="stepper" onClick={onRetry}>
            Check again
          </button>
        ) : null}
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
        <div className="grid gap-3 lg:grid-cols-3 lg:items-stretch">
          {strategies.map((strategy) => (
            <ApproachColumn key={strategy.id} strategy={strategy} track={byId.get(strategy.id) ?? null} />
          ))}
        </div>
      ) : null}

      {recommend.status === "ready" && strategies.length === 0 ? (
        <p className="text-sm text-ink-soft">No plan was returned for this budget.</p>
      ) : null}
    </section>
  );
}
