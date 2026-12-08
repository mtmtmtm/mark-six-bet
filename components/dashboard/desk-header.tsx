"use client";

import { BudgetControl } from "@/components/dashboard/budget-control";
import { formatHkd, formatPerHundred, formatWhen } from "@/lib/dashboard/format";
import type { DrawGate, GateAction, HotColdView, NumberCount, PrizeView, ScheduleResponse } from "@/lib/dashboard/types";

const GATE_WORD: Record<GateAction, string> = {
  skip: "Skip",
  small: "Small",
  play: "Play",
};

const GATE_FALLBACK: Record<GateAction, string> = {
  skip: "Skip when poor.",
  small: "Small stake when the return is thin.",
  play: "Play size. Expected return can still sit below the stake.",
};

function gateLine(gate: DrawGate): string {
  const text = gate.rationale?.trim() || GATE_FALLBACK[gate.action];
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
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

  return (
    <header className="desk-top">
      <div className="mx-auto flex w-full max-w-[90rem] flex-col gap-5 px-4 py-4 sm:px-6 lg:px-8">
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
            {gateReady && gate ? (
              <div className="mt-3 max-w-xl border-t border-white/10 pt-3">
                <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">Draw gate</p>
                <p className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className={`font-semibold tracking-[0.14em] uppercase ${gate.action === "skip" ? "text-[#ffb4a4]" : "text-paper"}`}>
                    {GATE_WORD[gate.action]}
                  </span>
                  {gate.perHundredHkd !== null ? (
                    <span className="num text-sm text-paper/80">{formatPerHundred(gate.perHundredHkd)} back per HK$100</span>
                  ) : null}
                </p>
                <p className="mt-1 text-sm leading-snug text-paper/75">{gateLine(gate)}</p>
              </div>
            ) : null}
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
                Hot · spread prior
              </p>
              <CompactBalls items={hotCold.hot} tone="hot" />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <p className="shrink-0 text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">
                Cold · spread prior
              </p>
              <CompactBalls items={hotCold.cold} tone="cold" />
            </div>
            <p className="text-xs leading-snug text-paper/60 sm:col-span-2">
              Counts from {hotCold.drawCount.toLocaleString("en-HK")} recent draws. A crowd and spread prior — not a forecast of the next balls.
            </p>
          </div>
        ) : null}
      </div>
    </header>
  );
}
