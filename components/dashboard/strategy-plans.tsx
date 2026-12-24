"use client";

import { useState } from "react";
import { NumberGroups } from "@/components/dashboard/balls";
import { SectionHeading } from "@/components/dashboard/section-heading";
import { formatCount, formatHkd, TONE_NAME } from "@/lib/dashboard/format";
import type { LoadState, NormalizedRecommend, NormalizedStrategy, ProbabilityItem, StakeSlice, Tone } from "@/lib/dashboard/types";

const FEATURED: Record<Tone, RegExp> = {
  jackpot: /1st|first|jackpot/i,
  any: /\bany\b/i,
  even: /break|even/i,
  other: /.*/,
};

const AIMS = [
  { title: "1st prize", text: "As many distinct 6-number lines as the budget can buy." },
  { title: "Any prize", text: "Cover more of the 49 numbers, with as little overlap as possible." },
  { title: "Breakeven", text: "A few disjoint lines, so a small prize can return the stake." },
] as const;

function featuredProbability(strategy: NormalizedStrategy): ProbabilityItem | null {
  return strategy.probabilities.find((item) => FEATURED[strategy.tone].test(item.label)) ?? strategy.probabilities[0] ?? null;
}

function planError(code: number | "network" | "shape"): string {
  if (code === 404) {
    return "Ticket plans are not in this build yet. The schedule and number counts above still come from the draw snapshot.";
  }
  if (code === "network") return "Ticket plans could not be reached.";
  if (code === "shape") return "Ticket plans came back in an unexpected shape.";
  return `Ticket plans returned status ${code}.`;
}

function StakeSplit({ slices }: { slices: readonly StakeSlice[] }) {
  const total = slices.reduce((sum, slice) => sum + slice.stakeHkd, 0);
  if (slices.length === 0 || total <= 0) return null;
  if (slices.length === 1) {
    const only = slices[0];
    if (!only) return null;
    return (
      <p className="mt-6 text-sm text-ink-soft">
        Stake <span className="num text-ink">{formatHkd(only.stakeHkd)}</span>
        {only.label !== "This plan" ? ` on ${only.label}` : null}
      </p>
    );
  }
  return (
    <div className="mt-6">
      <h4 className="text-xs font-semibold tracking-[0.14em] text-ink-soft uppercase">Stake split</h4>
      <div className="mt-3 flex h-3 overflow-hidden rounded-full" aria-hidden="true">
        {slices.map((slice, index) => (
          <div
            key={`${slice.label}-${index}`}
            style={{
              width: `${(slice.stakeHkd / total) * 100}%`,
              background: index % 2 === 0 ? "var(--ink)" : "var(--tone-jackpot)",
              opacity: 1 - index * 0.12,
            }}
          />
        ))}
      </div>
      <ul className="mt-3 space-y-1 text-sm">
        {slices.map((slice, index) => (
          <li key={`${slice.label}-${index}`} className="flex justify-between gap-4">
            <span>{slice.label}</span>
            <span className="num">{formatHkd(slice.stakeHkd)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PlanDetail({ strategy }: { strategy: NormalizedStrategy }) {
  return (
    <article key={strategy.id} className="plan-swap mt-8 border-t border-line pt-8">
      <p className="text-xs font-semibold tracking-[0.16em] text-ink-soft uppercase">{TONE_NAME[strategy.tone]}</p>
      <h3 className="mt-2 font-display text-[clamp(1.8rem,3vw,2.6rem)] leading-none tracking-tight">{strategy.label}</h3>
      {strategy.rationale ? (
        <p className={strategy.rationale.length < 180
          ? "mt-5 max-w-3xl font-display text-[clamp(1.6rem,3vw,2.3rem)] leading-tight tracking-tight"
          : "mt-5 max-w-3xl text-lg leading-relaxed"}
        >
          {strategy.rationale}
        </p>
      ) : (
        <p className="mt-5 text-ink-soft">This plan did not include a written rationale.</p>
      )}
      {strategy.planText ? <p className="mt-4 max-w-3xl leading-relaxed">{strategy.planText}</p> : null}
      <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-3">
        {strategy.budgetHkd !== null ? (
          <div>
            <dt className="text-xs font-semibold tracking-[0.14em] text-ink-soft uppercase">Budget</dt>
            <dd className="num mt-1 text-lg">{formatHkd(strategy.budgetHkd)}</dd>
          </div>
        ) : null}
        {strategy.combinationCount !== null ? (
          <div>
            <dt className="text-xs font-semibold tracking-[0.14em] text-ink-soft uppercase">Lines</dt>
            <dd className="num mt-1 text-lg">{formatCount(strategy.combinationCount, "combination", "combinations")}</dd>
          </div>
        ) : null}
        {strategy.probabilities.slice(0, 4).map((item) => (
          <div key={item.label}>
            <dt className="text-xs font-semibold tracking-[0.14em] text-ink-soft uppercase">{item.label}</dt>
            <dd className="num mt-1 text-lg">{item.display}</dd>
          </div>
        ))}
      </dl>
      <StakeSplit slices={strategy.stakes} />
      <NumberGroups groups={strategy.groups} hiddenCount={strategy.hiddenGroupCount} />
    </article>
  );
}

export function StrategyPlans({
  budget,
  state,
  onRetry,
}: {
  budget: number;
  state: LoadState<NormalizedRecommend>;
  onRetry: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const strategies = state.status === "ready" ? state.data.strategies : [];
  const selected = strategies.find((strategy) => strategy.id === selectedId) ?? strategies[0] ?? null;
  const kicker = state.status === "ready" && state.data.drawLabel
    ? (state.data.drawLabel.length > 24 ? "Upcoming draw" : `Draw ${state.data.drawLabel}`)
    : "Budget";

  function move(delta: number) {
    if (!selected || strategies.length === 0) return;
    const current = strategies.findIndex((strategy) => strategy.id === selected.id);
    const next = strategies[(current + delta + strategies.length) % strategies.length];
    if (!next) return;
    setSelectedId(next.id);
    document.getElementById(`aim-${next.id}`)?.focus();
  }

  return (
    <section id="plans" className="mt-20 scroll-mt-8 sm:mt-28" aria-busy={state.status === "loading" ? true : undefined}>
      <SectionHeading kicker={kicker} title={`Three ways to spend ${formatHkd(budget)}`}>
        Jackpot, any prize, or a stake returned. Ball choice uses crowd avoidance. Pick an approach to see the ticket plan.
      </SectionHeading>

      {state.status === "loading" ? <p className="mt-8 text-ink-soft">Reading ticket plans…</p> : null}

      {state.status === "error" ? (
        <div className="mt-8 max-w-2xl">
          <p role="alert">{planError(state.code)}</p>
          {state.code === 404 ? (
            <dl className="mt-8 grid gap-6 sm:grid-cols-3">
              {AIMS.map((aim) => (
                <div key={aim.title}>
                  <dt className="font-display text-2xl tracking-tight">{aim.title}</dt>
                  <dd className="mt-2 text-sm leading-relaxed text-ink-soft">{aim.text}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <button type="button" className="stepper mt-6" onClick={onRetry}>
            Check again
          </button>
        </div>
      ) : null}

      {state.status === "ready" && strategies.length === 0 ? (
        <p className="mt-8 text-ink-soft">No plan was returned for this budget.</p>
      ) : null}

      {selected ? (
        <>
          <div
            className="mt-8 grid gap-3 lg:grid-cols-3"
            role="radiogroup"
            aria-label="Budgeting approach"
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                move(1);
              }
              if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                move(-1);
              }
            }}
          >
            {strategies.map((strategy) => {
              const featured = featuredProbability(strategy);
              const checked = strategy.id === selected.id;
              return (
                <button
                  key={strategy.id}
                  id={`aim-${strategy.id}`}
                  type="button"
                  role="radio"
                  className="aim"
                  aria-checked={checked}
                  tabIndex={checked ? 0 : -1}
                  onClick={() => setSelectedId(strategy.id)}
                >
                  <span className="text-xs font-semibold tracking-[0.14em] text-ink-soft uppercase">{TONE_NAME[strategy.tone]}</span>
                  <span className="text-lg leading-snug font-semibold">{strategy.label}</span>
                  {featured ? <span className="num mt-auto pt-3 font-display text-3xl">{featured.display}</span> : null}
                </button>
              );
            })}
          </div>
          <PlanDetail strategy={selected} />
        </>
      ) : null}
    </section>
  );
}
