"use client";

import { BudgetControl } from "@/components/dashboard/budget-control";
import { dataAgeNote, formatHkd, formatPerHundred, formatWhen } from "@/lib/dashboard/format";
import type { DrawGate, GateAction, HotColdView, NumberCount, PrizeView, ScheduleResponse } from "@/lib/dashboard/types";

const GATE_WORD: Record<GateAction, string> = {
  skip: "SKIP",
  play: "PLAY",
};

const GATE_FALLBACK: Record<GateAction, string> = {
  skip: "Skip this draw. The estimated 1st prize is below the play threshold, so the recommended stake is HK$0.",
  play: "Play this draw. Expected return can still sit below the stake.",
};

function gateLine(gate: DrawGate): string {
  const text = gate.rationale?.trim() || GATE_FALLBACK[gate.action];
  return text.length > 220 ? `${text.slice(0, 217)}…` : text;
}

function CompactBalls({ items, tone }: { items: readonly NumberCount[]; tone: "hot" | "cold" }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <li key={item.number}>
          <span
            className={`ball ball-sm ball-${tone} num`}
            title={`${item.count.toLocaleString("en-HK")} hits`}
            aria-label={`Number ${item.number}, ${item.count.toLocaleString("en-HK")} hits`}
          >
            {item.number}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function DeskHeader({
  schedule,
  prize,
  hotCold,
  gate,
  gateReady,
  budget,
  draft,
  error,
  onDraft,
  onCommit,
  onPick,
}: {
  schedule: ScheduleResponse | null;
  prize: PrizeView | null;
  hotCold: HotColdView | null;
  gate: DrawGate | null;
  gateReady: boolean;
  budget: number;
  draft: string;
  error: string | null;
  onDraft: (value: string) => void;
  onCommit: (value: string) => void;
  onPick: (value: number) => void;
}) {
  const next = schedule?.schedule[0] ?? null;
  const prizeForNext = prize !== null && (prize.drawId === null || next === null || prize.drawId === next.id);
  const amount = prizeForNext && prize ? prize.amountHkd : next?.estimatedFirstPrizeHkd ?? null;
  const jackpot = prizeForNext && prize?.jackpotHkd != null ? prize.jackpotHkd : next?.jackpotHkd ?? null;
  const stale = dataAgeNote(schedule?.lastScrapeAt, next?.drawDate ?? null);

  return (
    <header className="desk-top">
      <div className="mx-auto flex w-full max-w-[90rem] flex-col gap-4 px-4 py-4 sm:px-6 lg:px-8">
        {gateReady && gate ? (
          <div
            className={`gate-banner gate-banner--${gate.action}`}
            role="status"
            aria-label={`Draw gate decision: ${GATE_WORD[gate.action]}`}
          >
            <p className="gate-banner__action num">{GATE_WORD[gate.action]}</p>
            <div className="min-w-0 flex-1">
              <p className="text-[0.65rem] font-semibold tracking-[0.18em] text-gold-bright/85 uppercase">
                Draw gate · next draw
              </p>
              {gate.action === "skip" ? (
                <p className="num mt-1 text-lg font-semibold leading-snug">
                  Recommended stake HK$0
                </p>
              ) : (
                <p className="num mt-1 text-lg font-semibold leading-snug">
                  Recommended stake {formatHkd(budget)}
                </p>
              )}
              <p className="mt-1 text-sm leading-snug text-paper/85">{gateLine(gate)}</p>
              {gate.perHundredHkd !== null ? (
                <p className="num mt-1 text-sm text-paper/75">
                  ~{formatPerHundred(gate.perHundredHkd)} back per HK$100 (model)
                </p>
              ) : null}
              {stale ? <p className="mt-2 text-sm leading-snug text-[#ffd0c8]">{stale}</p> : null}
            </div>
          </div>
        ) : stale ? (
          <p className="text-sm leading-snug text-[#ffd0c8]">{stale}</p>
        ) : null}

        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p lang="zh-Hant-HK" className="font-tc text-sm tracking-[0.28em] text-gold-bright">
                六合彩
              </p>
              <p className="font-display text-2xl leading-none tracking-tight sm:text-3xl">Mark Six</p>
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-2 text-sm">
              {next ? (
                <>
                  <div>
                    <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">Next</p>
                    <p className="num mt-0.5 text-lg font-semibold">{next.drawNo}</p>
                  </div>
                  <div>
                    <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">When</p>
                    <p className="mt-0.5">{formatWhen(next.drawAt)}</p>
                  </div>
                  {next.salesCloseAt ? (
                    <div>
                      <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">Sales close</p>
                      <p className="mt-0.5">{formatWhen(next.salesCloseAt)}</p>
                    </div>
                  ) : null}
                  {next.isSnowball ? (
                    <div>
                      <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">Rollover</p>
                      <p className="mt-0.5 font-semibold tracking-[0.12em] text-[#ffb4a4] uppercase">
                        <span lang="zh-Hant-HK">金多寶</span>
                        {next.snowballName ? (
                          <span className="ml-2 font-medium tracking-normal text-paper normal-case">{next.snowballName}</span>
                        ) : null}
                      </p>
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="text-paper/70">No upcoming draw in the snapshot.</p>
              )}
              <div>
                <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">1st-division fund</p>
                <p className="num mt-0.5 text-lg font-semibold">{formatHkd(amount)}</p>
                {jackpot !== null && jackpot !== amount ? (
                  <p className="text-xs text-paper/65">Jackpot {formatHkd(jackpot)}</p>
                ) : null}
              </div>
            </div>
          </div>
          <BudgetControl
            budget={budget}
            draft={draft}
            error={error}
            onDraft={onDraft}
            onCommit={onCommit}
            onPick={onPick}
            compact
          />
        </div>

        {hotCold ? (
          <div className="grid gap-3 border-t border-white/10 pt-4 sm:grid-cols-2">
            <div className="flex flex-wrap items-center gap-3">
              <p className="shrink-0 text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">
                Hot · history only
              </p>
              <CompactBalls items={hotCold.hot} tone="hot" />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <p className="shrink-0 text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">
                Cold · history only
              </p>
              <CompactBalls items={hotCold.cold} tone="cold" />
            </div>
            <p className="text-xs leading-snug text-paper/60 sm:col-span-2">
              Counts from {hotCold.drawCount.toLocaleString("en-HK")} recent draws. History only — these frequencies do not guide the ticket picks. Ball choice uses crowd avoidance. Odds stay the same for every combination.
            </p>
          </div>
        ) : null}
      </div>
    </header>
  );
}
