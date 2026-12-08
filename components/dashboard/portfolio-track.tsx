import { alignCurves } from "@/lib/dashboard/curve";
import { formatHkd } from "@/lib/dashboard/format";
import type { LoadState, NormalizedBacktest } from "@/lib/dashboard/types";
import { EquityChart } from "@/components/dashboard/equity-chart";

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
      <EquityChart key={budget} strategies={strategies} rows={rows} />
    </section>
  );
}
