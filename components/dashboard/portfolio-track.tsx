import type { CSSProperties } from "react";
import { alignCurves } from "@/lib/dashboard/curve";
import { formatDay, formatHkd, resultWord } from "@/lib/dashboard/format";
import type { LoadState, NormalizedBacktest } from "@/lib/dashboard/types";
import { EquityChart } from "@/components/dashboard/equity-chart";
import { SectionHeading } from "@/components/dashboard/section-heading";

function recordError(code: number | "network" | "shape"): string {
  if (code === 404) return "The model record is not in this build yet. Equity, division hits, and profit will show here once the backtest is published.";
  if (code === "network") return "The model record could not be reached.";
  if (code === "shape") return "The model record came back in an unexpected shape.";
  return `The model record returned status ${code}.`;
}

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
  onRetry,
}: {
  budget: number;
  state: LoadState<NormalizedBacktest[]>;
  labels: ReadonlyMap<string, string>;
  onRetry: () => void;
}) {
  const strategies = state.status === "ready" ? namedStrategies(state.data, labels) : [];
  const rows = alignCurves(strategies);
  const recent = [...rows].reverse().slice(0, 12);

  return (
    <section id="record" className="mt-20 scroll-mt-8 sm:mt-28" aria-busy={state.status === "loading" ? true : undefined}>
      <SectionHeading kicker="Record" title={`How ${formatHkd(budget)} would have run`}>
        Each approach replayed on past draws at this budget.
      </SectionHeading>

      {state.status === "loading" ? <p className="mt-8 text-ink-soft">Reading the model record…</p> : null}

      {state.status === "error" ? (
        <div className="mt-8">
          <p role="alert">{recordError(state.code)}</p>
          <button type="button" className="stepper mt-6" onClick={onRetry}>
            Check again
          </button>
        </div>
      ) : null}

      {state.status === "ready" && strategies.length === 0 ? (
        <p className="mt-8 text-ink-soft">No model record was returned for this budget.</p>
      ) : null}

      {strategies.length > 0 ? (
        <>
          <h3 className="mt-10 font-display text-2xl tracking-tight">Profit and loss</h3>
          <ul className="mt-4 grid gap-4 lg:grid-cols-3">
            {strategies.map((strategy) => {
              const word = resultWord(strategy.stats.netPnlHkd);
              const resultClass = word === "Ahead" ? "text-jade" : word === "Behind" ? "text-vermilion" : "text-ink";
              return (
                <li key={strategy.id}>
                  <article className="pnl h-full" style={{ "--tone": `var(--tone-${strategy.tone})` } as CSSProperties}>
                    <h4 className="text-lg leading-snug font-semibold">{strategy.label}</h4>
                    <p className={`mt-3 font-display text-4xl leading-none tracking-tight num ${resultClass}`}>
                      <span className="mr-2 align-middle font-sans text-sm font-semibold tracking-[0.12em] uppercase">{word}</span>
                      {formatHkd(strategy.stats.netPnlHkd)}
                    </p>
                    <dl className="mt-4 space-y-1 text-sm">
                      <div className="flex justify-between gap-4">
                        <dt>Staked</dt>
                        <dd className="num">{formatHkd(strategy.stats.totalStakeHkd)}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Returned</dt>
                        <dd className="num">{formatHkd(strategy.stats.totalPayoutHkd)}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Ending equity</dt>
                        <dd className="num">{formatHkd(strategy.stats.endingEquityHkd)}</dd>
                      </div>
                    </dl>
                    <p className="mt-3 text-xs text-ink-soft">
                      {strategy.stats.source === "summary" ? "Published summary" : "Added from the equity curve"}
                      {strategy.points.length > 0 ? ` · ${strategy.points.length.toLocaleString("en-HK")} draws` : ""}
                    </p>
                  </article>
                </li>
              );
            })}
          </ul>

          <h3 className="mt-12 font-display text-2xl tracking-tight">Equity</h3>
          <p className="mt-2 text-sm text-ink-soft">Drag across the chart, or step one draw at a time. Amounts are HKD.</p>
          <EquityChart key={budget} strategies={strategies} rows={rows} />

          {recent.length > 0 ? (
            <div className="mt-8 overflow-x-auto">
              <p className="text-sm text-ink-soft">
                {rows.length > 12 ? "Latest 12 draws in the curve." : "Every draw in this curve."}
              </p>
              <table className="sheet mt-3 min-w-[40rem]">
                <caption className="sr-only">Recent equity by approach</caption>
                <thead>
                  <tr>
                    <th scope="col" className="uppercase">Date</th>
                    <th scope="col" className="uppercase">Draw</th>
                    {strategies.map((strategy) => (
                      <th key={strategy.id} scope="col" className="uppercase">{strategy.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {recent.map((row) => (
                    <tr key={`${row.drawDate}-${row.drawId}`}>
                      <td>{formatDay(row.drawDate)}</td>
                      <td className="num">{row.drawId}</td>
                      {strategies.map((strategy) => (
                        <td key={strategy.id} className="num">{formatHkd(row.byId[strategy.id]?.equity ?? null)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <h3 className="mt-12 font-display text-2xl tracking-tight">Hits by division</h3>
          <div className="mt-4 space-y-8">
            {strategies.map((strategy) => (
              <div key={strategy.id}>
                <h4 className="font-semibold">{strategy.label}</h4>
                {strategy.tiers.length > 0 ? (
                  <table className="sheet mt-3 max-w-xl">
                    <caption className="sr-only">{strategy.label} division hits</caption>
                    <thead>
                      <tr>
                        <th scope="col" className="uppercase">Division</th>
                        <th scope="col" className="uppercase">Hits</th>
                      </tr>
                    </thead>
                    <tbody>
                      {strategy.tiers.map((tier) => (
                        <tr key={tier.label}>
                          <th scope="row" className="font-medium text-ink">{tier.label}</th>
                          <td className="num">{tier.count.toLocaleString("en-HK", { maximumFractionDigits: 1 })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="mt-2 text-sm text-ink-soft">
                    The summary did not list prize divisions.
                    {strategy.payoutKnown
                      ? ` Draws with a payout: ${strategy.payoutDraws.toLocaleString("en-HK")}.`
                      : ""}
                  </p>
                )}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}
