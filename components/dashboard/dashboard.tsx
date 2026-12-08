"use client";

import { useEffect, useState } from "react";
import { ApproachColumns } from "@/components/dashboard/approach-columns";
import { DeskHeader } from "@/components/dashboard/desk-header";
import { PortfolioTrack } from "@/components/dashboard/portfolio-track";
import { loadPortfolios } from "@/lib/dashboard/fetchers";
import {
  DEFAULT_BACKTEST_VIEW,
  formatWhen,
  MAX_BUDGET_HKD,
  MIN_BUDGET_HKD,
  readBudgetDraft,
  type BacktestViewMode,
} from "@/lib/dashboard/format";
import type { LoadState, NormalizedBacktest, NormalizedRecommend, PublicDesk } from "@/lib/dashboard/types";

const EMPTY_LABELS = new Map<string, string>();

interface PortfolioSnapshot {
  budget: number;
  attempt: number;
  recommend: LoadState<NormalizedRecommend>;
  backtest: LoadState<NormalizedBacktest[]>;
}

function publishBudget(next: number) {
  const url = new URL(window.location.href);
  url.searchParams.set("budget", String(next));
  window.history.replaceState(null, "", url);
}

export function Dashboard({ initialBudget, desk }: { initialBudget: number; desk: PublicDesk }) {
  const [budget, setBudget] = useState(initialBudget);
  const [draft, setDraft] = useState(String(initialBudget));
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [viewMode, setViewMode] = useState<BacktestViewMode>(DEFAULT_BACKTEST_VIEW);
  const [showSkipPlans, setShowSkipPlans] = useState(false);
  const [portfolio, setPortfolio] = useState<PortfolioSnapshot | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void loadPortfolios(budget, controller.signal).then((result) => {
      if (!result || controller.signal.aborted) return;
      setPortfolio({ budget, attempt, recommend: result.recommend, backtest: result.backtest });
    });
    return () => controller.abort();
  }, [budget, attempt]);

  const pending = portfolio === null || portfolio.budget !== budget || portfolio.attempt !== attempt;
  const recommend: LoadState<NormalizedRecommend> = pending ? { status: "loading" } : portfolio.recommend;
  const gate = recommend.status === "ready" ? recommend.data.gate : null;
  const backtest: LoadState<NormalizedBacktest[]> = pending ? { status: "loading" } : portfolio.backtest;

  function commit(raw: string) {
    const next = readBudgetDraft(raw);
    if (next === null) {
      setBudgetError(`Enter HK$${MIN_BUDGET_HKD.toLocaleString("en-HK")}–${MAX_BUDGET_HKD.toLocaleString("en-HK")}.`);
      return;
    }
    setBudgetError(null);
    setDraft(String(next));
    if (next === budget) return;
    setShowSkipPlans(false);
    setBudget(next);
    publishBudget(next);
  }

  const labels = recommend.status === "ready"
    ? new Map(recommend.data.strategies.map((strategy) => [strategy.id, strategy.label]))
    : EMPTY_LABELS;
  const scraped = desk.schedule?.lastScrapeAt || null;
  const retry = () => {
    setShowSkipPlans(false);
    setAttempt((current) => current + 1);
  };

  return (
    <div className="desk-shell min-h-svh">
      <DeskHeader
        schedule={desk.schedule}
        prize={desk.prize}
        hotCold={desk.hotCold}
        gate={gate}
        gateReady={recommend.status === "ready"}
        budget={budget}
        draft={draft}
        error={budgetError}
        onDraft={(value) => {
          setDraft(value);
          setBudgetError(null);
        }}
        onCommit={commit}
        onPick={(value) => commit(String(value))}
      />

      <main className="desk-body">
        <div className="mx-auto w-full max-w-[90rem] px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
          {desk.notice ? <p role="alert" className="mb-4 text-sm text-vermilion">{desk.notice}</p> : null}
          <ApproachColumns
            budget={budget}
            recommend={recommend}
            backtest={backtest}
            viewMode={viewMode}
            onViewMode={setViewMode}
            skip={gate?.action === "skip"}
            showSkipPlans={showSkipPlans}
            onToggleSkipPlans={() => setShowSkipPlans((shown) => !shown)}
            onRetry={retry}
          />
          <PortfolioTrack budget={budget} state={backtest} labels={labels} viewMode={viewMode} onViewMode={setViewMode} />
          <footer className="mt-6 border-t border-line pt-3 text-xs leading-relaxed text-ink-soft">
            <p>
              {scraped ? <>Snapshot {formatWhen(scraped)}. </> : null}
              Mark Six draws 6 + 1 extra from 1–49. Model portfolios only — this desk does not place bets.
            </p>
          </footer>
        </div>
      </main>
    </div>
  );
}
