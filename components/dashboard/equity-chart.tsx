"use client";

import { useState } from "react";
import { equityAt } from "@/lib/dashboard/curve";
import { formatAxisHkd, formatDay, formatHkd } from "@/lib/dashboard/format";
import type { AlignedRow, NormalizedBacktest, Tone } from "@/lib/dashboard/types";

const VIEW_W = 800;
const VIEW_H = 240;
const PAD = 10;

const STROKE: Record<Tone, { width: number; dash?: string }> = {
  jackpot: { width: 2.5 },
  any: { width: 4.5 },
  even: { width: 2.5, dash: "8 6" },
  other: { width: 2.25, dash: "2 4" },
};

function domain(values: readonly number[]): { min: number; max: number } {
  let min = values[0] ?? 0;
  let max = min;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (min === max) {
    const pad = Math.abs(min) * 0.2 || 1;
    return { min: min - pad, max: max + pad };
  }
  const pad = (max - min) * 0.08;
  return { min: min - pad, max: max + pad };
}

function ticks(min: number, max: number): number[] {
  return Array.from({ length: 5 }, (_, index) => min + ((max - min) * index) / 4);
}

function xAt(index: number, count: number): number {
  if (count <= 1) return VIEW_W / 2;
  return (VIEW_W * index) / (count - 1);
}

function yAt(value: number, min: number, max: number): number {
  const span = max - min || 1;
  const t = (value - min) / span;
  return PAD + (1 - t) * (VIEW_H - PAD * 2);
}

function linePath(values: readonly (number | null)[], min: number, max: number): string {
  let path = "";
  let drawing = false;
  values.forEach((value, index) => {
    if (value === null) {
      drawing = false;
      return;
    }
    const command = drawing ? "L" : "M";
    path += `${command}${xAt(index, values.length).toFixed(1)} ${yAt(value, min, max).toFixed(1)}`;
    drawing = true;
  });
  return path;
}

function endingEquity(rows: readonly AlignedRow[], id: string): number | null {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const value = equityAt(rows[index]?.byId[id]);
    if (value !== null) return value;
  }
  return null;
}

export function EquityChart({
  strategies,
  rows,
  gateRows = [],
}: {
  strategies: readonly NormalizedBacktest[];
  rows: readonly AlignedRow[];
  gateRows?: readonly AlignedRow[];
}) {
  const [index, setIndex] = useState(() => Math.max(0, rows.length - 1));
  const last = Math.max(0, rows.length - 1);
  const active = Math.min(index, last);
  const gateIndex = new Map(gateRows.map((row) => [`${row.drawDate}\u0000${row.drawId}`, row]));
  const series = strategies.map((strategy) => ({
    strategy,
    values: rows.map((row) => equityAt(row.byId[strategy.id])),
  }));
  const gateSeries = strategies.map((strategy) => ({
    strategy,
    values: rows.map((row) => equityAt(gateIndex.get(`${row.drawDate}\u0000${row.drawId}`)?.byId[strategy.id])),
  }));
  const flat = series.flatMap((item) => item.values.filter((value): value is number => value !== null));
  const gateFlat = gateSeries.flatMap((item) => item.values.filter((value): value is number => value !== null));
  if (rows.length === 0 || flat.length === 0) {
    return <p className="mt-4 text-ink-soft">No equity curve was returned for this budget.</p>;
  }

  const { min, max } = domain([...flat, ...gateFlat]);
  const axis = ticks(min, max);
  const activeRow = rows[active];
  const labelIndexes = rows.length <= 2
    ? rows.map((_, item) => item)
    : [0, Math.floor((rows.length - 1) / 2), rows.length - 1];
  const described = strategies
    .map((strategy) => `${strategy.label} ends at ${formatHkd(endingEquity(rows, strategy.id))}`)
    .join(". ");
  const showGate = gateFlat.length > 0;

  function selectAt(clientX: number, width: number, left: number) {
    if (width <= 0 || rows.length === 0) return;
    const t = (clientX - left) / width;
    const next = rows.length === 1 ? 0 : Math.round(t * (rows.length - 1));
    const clamped = Math.min(rows.length - 1, Math.max(0, next));
    setIndex((current) => (current === clamped ? current : clamped));
  }

  return (
    <div className="mt-6">
      <ul className="mb-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {strategies.map((strategy) => (
          <li key={strategy.id} className="flex items-center gap-2">
            <span className={`swatch swatch-${strategy.tone}`} aria-hidden="true" />
            <span>{strategy.label}</span>
          </li>
        ))}
        {showGate ? <li className="text-ink-soft">Fine dash: gate filtered</li> : null}
      </ul>
      <div className="flex gap-2">
        <div className="flex h-64 w-14 shrink-0 flex-col justify-between text-right text-xs text-ink-soft sm:h-80" aria-hidden="true">
          {[...axis].reverse().map((tick) => (
            <span key={tick} className="num">{formatAxisHkd(tick)}</span>
          ))}
        </div>
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="none"
          className="h-64 w-full sm:h-80"
          role="img"
          aria-label={`Equity in HKD over past draws. ${described}${showGate ? " Fine dashes are the gate-filtered series." : ""}`}
          onPointerDown={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            selectAt(event.clientX, rect.width, rect.left);
          }}
          onPointerMove={(event) => {
            if (event.buttons === 0 && event.pointerType === "mouse") {
              const rect = event.currentTarget.getBoundingClientRect();
              selectAt(event.clientX, rect.width, rect.left);
              return;
            }
            if (event.buttons === 1) {
              const rect = event.currentTarget.getBoundingClientRect();
              selectAt(event.clientX, rect.width, rect.left);
            }
          }}
        >
          {axis.map((tick) => (
            <line
              key={tick}
              x1={0}
              x2={VIEW_W}
              y1={yAt(tick, min, max)}
              y2={yAt(tick, min, max)}
              stroke="rgba(28,20,15,0.12)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {min < 0 && max > 0 ? (
            <line
              x1={0}
              x2={VIEW_W}
              y1={yAt(0, min, max)}
              y2={yAt(0, min, max)}
              stroke="rgba(28,20,15,0.45)"
              strokeWidth={1.25}
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
          {series.map(({ strategy, values }) => {
            const stroke = STROKE[strategy.tone];
            return (
              <path
                key={strategy.id}
                d={linePath(values, min, max)}
                fill="none"
                stroke={`var(--tone-${strategy.tone})`}
                strokeWidth={stroke.width}
                strokeDasharray={stroke.dash}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {showGate ? gateSeries.map(({ strategy, values }) => (
            <path
              key={`${strategy.id}-gate`}
              d={linePath(values, min, max)}
              fill="none"
              stroke={`var(--tone-${strategy.tone})`}
              strokeWidth={2}
              strokeDasharray="2 3"
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity={0.85}
              vectorEffect="non-scaling-stroke"
            />
          )) : null}
          <line
            x1={xAt(active, rows.length)}
            x2={xAt(active, rows.length)}
            y1={0}
            y2={VIEW_H}
            stroke="rgba(28,20,15,0.55)"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      <div className="mt-2 flex justify-between pl-16 text-xs text-ink-soft" aria-hidden="true">
        {labelIndexes.map((item) => (
          <span key={item}>{formatDay(rows[item]?.drawDate)}</span>
        ))}
      </div>
      {activeRow ? (
        <div className="mt-5">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="stepper"
              onClick={() => setIndex((current) => Math.max(0, Math.min(current, last) - 1))}
              disabled={active === 0}
            >
              Previous draw
            </button>
            <button
              type="button"
              className="stepper"
              onClick={() => setIndex((current) => Math.min(last, Math.min(current, last) + 1))}
              disabled={active === last}
            >
              Next draw
            </button>
          </div>
          <p className="mt-4 text-sm text-ink-soft">
            <span className="text-ink">{formatDay(activeRow.drawDate)}</span>
            {activeRow.drawId ? <span className="num"> · {activeRow.drawId}</span> : null}
          </p>
          <dl className="mt-3 grid gap-3 sm:grid-cols-3">
            {strategies.map((strategy) => {
              const point = activeRow.byId[strategy.id];
              return (
                <div key={strategy.id}>
                  <dt className="text-sm">{strategy.label}</dt>
                  <dd className="num mt-1 text-lg">{formatHkd(point?.equity ?? null)}</dd>
                  <dd className="text-xs text-ink-soft">
                    Staked {formatHkd(point?.stake ?? null)} · Returned {formatHkd(point?.payout ?? null)}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      ) : null}
    </div>
  );
}
