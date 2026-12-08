import { EquityChart } from "@/components/dashboard/equity-chart";
import { alignCurves } from "@/lib/dashboard/curve";
import { formatHkd, formatPct } from "@/lib/dashboard/format";
import { hasGateSeries } from "@/lib/dashboard/returns";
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
}: {
  budget: number;
  state: LoadState<NormalizedBacktest[]>;
  labels: ReadonlyMap<string, string>;
}) {
  const strategies = state.status === "ready" ? namedStrategies(state.data, labels) : [];
  const rows = alignCurves(strategies);
  const gateRows = alignCurves(strategies.flatMap((strategy) => {
    const series = strategy.gateSeries;
    if (!series || series.points.length === 0) return [];
    return [{ ...strategy, points: series.points }];
  }));
  const gated = strategies.filter(hasGateSeries);
  const gateHasCurve = gateRows.length > 0;

  if (state.status === "loading") {
    return (
      <section id="record" className="mt-6 scroll-mt-4">
        <p className="text-sm text-ink-soft">Reading equity…</p>
      </section>
    );
  }

  if (strategies.length === 0) return null;

  return (
    <section id="record" className="mt-6 scroll-mt-4">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[0.65rem] font-semibold tracking-[0.16em] text-ink-soft uppercase">Equity</p>
          <h2 className="font-display text-xl tracking-tight sm:text-2xl">
            {formatHkd(budget)} over {strategies[0]?.points.length.toLocaleString("en-HK") ?? "—"} draws
          </h2>
        </div>
        <p className="text-xs text-ink-soft">Drag the chart or step one draw. Amounts HKD.</p>
      </div>
      {gated.length === 0 ? (
        <p className="mb-3 text-sm text-ink-soft">
          Gate-filtered record is not in this snapshot. The chart is always-play: every draw in the window, including draws a gate would skip.
        </p>
      ) : (
        <div className="mb-3">
          <p className="text-[0.65rem] font-semibold tracking-[0.12em] text-ink-soft uppercase">Always play vs gate</p>
          <dl className="mt-2 grid gap-3 sm:grid-cols-3">
            {strategies.map((strategy) => {
              const series = strategy.gateSeries;
              const shown = series && hasGateSeries(strategy) ? series : null;
              return (
                <div key={strategy.id}>
                  <dt className="text-sm">{strategy.label}</dt>
                  <dd className="num mt-1 text-sm">
                    Always play {formatPct(strategy.stats.roi)} · {formatHkd(strategy.stats.netPnlHkd)}
                  </dd>
                  <dd className="num text-sm text-ink-soft">
                    {shown ? (
                      <>
                        Gate filtered {formatPct(shown.stats.roi)} · {formatHkd(shown.stats.netPnlHkd)}
                        {shown.skippedDraws !== null ? ` · skipped ${shown.skippedDraws.toLocaleString("en-HK")}` : ""}
                      </>
                    ) : "No gate-filtered series"}
                  </dd>
                </div>
              );
            })}
          </dl>
          {gateHasCurve ? null : (
            <p className="mt-2 text-xs text-ink-soft">Totals only. No filtered curve was returned to draw.</p>
          )}
        </div>
      )}
      <EquityChart key={budget} strategies={strategies} rows={rows} gateRows={gateRows} />
    </section>
  );
}
