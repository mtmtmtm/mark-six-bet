import { EquityChart } from "@/components/dashboard/equity-chart";
import { ViewModeToggle } from "@/components/dashboard/view-mode-toggle";
import { alignCurves } from "@/lib/dashboard/curve";
import { formatHkd, formatPerHundred, type BacktestViewMode } from "@/lib/dashboard/format";
import { displayStats, hasGateSeries, pastResultsLuckNote } from "@/lib/dashboard/returns";
import type { LoadState, NormalizedBacktest } from "@/lib/dashboard/types";

function namedStrategies(strategies: readonly NormalizedBacktest[], labels: ReadonlyMap<string, string>): NormalizedBacktest[] {
  return strategies.map((strategy) => {
    const label = labels.get(strategy.id);
    return label ? { ...strategy, label } : strategy;
  });
}

export function PortfolioTrack({
  budget,
  state,
  labels,
  viewMode,
  onViewMode,
}: {
  budget: number;
  state: LoadState<NormalizedBacktest[]>;
  labels: ReadonlyMap<string, string>;
  viewMode: BacktestViewMode;
  onViewMode: (mode: BacktestViewMode) => void;
}) {
  const strategies = state.status === "ready" ? namedStrategies(state.data, labels) : [];
  const alwaysRows = alignCurves(strategies);
  const gateStrategies = strategies.flatMap((strategy) => {
    const series = strategy.gateSeries;
    if (!series || series.points.length === 0) return [];
    return [{ ...strategy, points: series.points }];
  });
  const gateRows = alignCurves(gateStrategies);
  const useGateChart = viewMode === "gate" && gateRows.length > 0;
  const rows = useGateChart ? gateRows : alwaysRows;
  const chartStrategies = useGateChart ? gateStrategies : strategies;
  const gated = strategies.filter(hasGateSeries);

  if (state.status === "loading") {
    return (
      <section id="record" className="mt-6 scroll-mt-4">
        <p className="text-sm text-ink-soft">Reading equity…</p>
      </section>
    );
  }

  if (strategies.length === 0) return null;

  const drawLabel = useGateChart
    ? `${chartStrategies[0]?.points.filter((point) => (point.stake ?? 0) > 0).length.toLocaleString("en-HK") ?? "—"} played draws`
    : `${strategies[0]?.points.length.toLocaleString("en-HK") ?? "—"} draws`;

  return (
    <section id="record" className="mt-6 scroll-mt-4">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-ink-soft uppercase">Equity</p>
          <h2 className="font-display text-xl tracking-tight sm:text-2xl">
            {formatHkd(budget)} · {viewMode === "gate" ? "gate filtered" : "always play"} · {drawLabel}
          </h2>
        </div>
        <ViewModeToggle value={viewMode} onChange={onViewMode} />
      </div>

      {viewMode === "gate" && gated.length === 0 ? (
        <p className="mb-3 text-sm text-ink-soft">
          Gate-filtered totals are not in this snapshot yet. Showing always-play numbers.
        </p>
      ) : null}

      <dl className="mb-3 grid gap-3 sm:grid-cols-3">
        {strategies.map((strategy) => {
          const shown = displayStats(strategy, viewMode);
          const luck = pastResultsLuckNote(strategy.tiers, strategy.stats.drawCount);
          return (
            <div key={strategy.id}>
              <dt className="text-sm font-medium">{strategy.label}</dt>
              <dd className="num mt-1 font-display text-2xl leading-none tracking-tight">
                {formatPerHundred(shown.expected?.perHundredHkd ?? null)}
              </dd>
              <dd className="mt-1 text-xs text-ink-soft">Expected back per HK$100</dd>
              <dd className="num mt-1 text-sm">
                Expected loss per year {formatHkd(shown.expected?.lossPerYearHkd ?? null)}
              </dd>
              <dd className="mt-2 text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">
                Past results
              </dd>
              <dd className="num mt-1 text-sm">{formatHkd(shown.stats.netPnlHkd)}</dd>
              <dd className="text-xs text-ink-soft">
                {shown.usingGate
                  ? `Gate filtered${shown.gate?.skippedDraws != null ? ` · skipped ${shown.gate.skippedDraws.toLocaleString("en-HK")}` : ""}`
                  : "Always play"}
              </dd>
              {luck ? <dd className="mt-1 text-xs leading-snug text-ink-soft">{luck}</dd> : null}
            </div>
          );
        })}
      </dl>

      <EquityChart
        key={`${budget}-${viewMode}`}
        strategies={chartStrategies}
        rows={rows}
        gateRows={viewMode === "always" ? gateRows : []}
      />
      <p className="mt-2 text-xs text-ink-soft">
        {viewMode === "gate"
          ? "Chart rebuilds equity only on draws the gate would play (skip = flat)."
          : "Solid lines are always-play. Fine dashes (if shown) are the gate-filtered path."}
      </p>
    </section>
  );
}
