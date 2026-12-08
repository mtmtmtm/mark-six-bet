"use client";

import { BudgetControl } from "@/components/dashboard/budget-control";
import { formatHkd, formatWhen } from "@/lib/dashboard/format";
import type { HotColdView, NumberCount, PrizeView, ScheduleResponse } from "@/lib/dashboard/types";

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
                  {next.isSnowball ? (
                    <p className="font-semibold tracking-[0.12em] text-[#ffb4a4] uppercase">
                      <span lang="zh-Hant-HK">金多寶</span>
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="text-paper/70">No upcoming draw in the snapshot.</p>
              )}
              <div>
                <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">1st prize est.</p>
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
                Hot · {hotCold.drawCount} draws
              </p>
              <CompactBalls items={hotCold.hot} tone="hot" />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <p className="shrink-0 text-[0.65rem] font-semibold tracking-[0.16em] text-gold-bright/80 uppercase">Cold</p>
              <CompactBalls items={hotCold.cold} tone="cold" />
            </div>
          </div>
        ) : null}
      </div>
    </header>
  );
}
