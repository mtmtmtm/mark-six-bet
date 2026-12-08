"use client";

import { useEffect, useState } from "react";
import { BudgetControl } from "@/components/dashboard/budget-control";
import { HotCold } from "@/components/dashboard/hot-cold";
import { PortfolioTrack } from "@/components/dashboard/portfolio-track";
import { StrategyPlans } from "@/components/dashboard/strategy-plans";
import { UpcomingDraw } from "@/components/dashboard/upcoming-draw";
import { loadPortfolios } from "@/lib/dashboard/fetchers";
import { formatWhen, MAX_BUDGET_HKD, MIN_BUDGET_HKD, readBudgetDraft } from "@/lib/dashboard/format";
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
  const backtest: LoadState<NormalizedBacktest[]> = pending ? { status: "loading" } : portfolio.backtest;

  function commit(raw: string) {
    const next = readBudgetDraft(raw);
    if (next === null) {
      setBudgetError(`Enter a whole number of Hong Kong dollars from ${MIN_BUDGET_HKD.toLocaleString("en-HK")} to ${MAX_BUDGET_HKD.toLocaleString("en-HK")}.`);
      return;
    }
    setBudgetError(null);
    setDraft(String(next));
    if (next === budget) return;
    setBudget(next);
    publishBudget(next);
  }

  const labels = recommend.status === "ready"
    ? new Map(recommend.data.strategies.map((strategy) => [strategy.id, strategy.label]))
    : EMPTY_LABELS;
  const scraped = desk.schedule?.lastScrapeAt || null;
  const retry = () => setAttempt((current) => current + 1);

  return (
    <>
      <header className="drum-field flex min-h-[100svh] flex-col text-paper">
        <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-5 pt-8 pb-16 sm:px-8 sm:pt-10 sm:pb-20">
          <div>
            <p className="text-xs font-semibold tracking-[0.28em] text-gold-bright uppercase">Hong Kong</p>
            <p lang="zh-Hant-HK" className="font-tc mt-3 text-[clamp(1.35rem,2vw,1.8rem)] tracking-[0.42em] text-gold-bright">
              六合彩
            </p>
            <p className="mt-2 font-display text-[clamp(3.6rem,12vw,7.5rem)] leading-[0.86] tracking-[-0.045em]">Mark Six</p>
          </div>
          <div className="mt-auto max-w-3xl pt-16">
            <h1 className="max-w-xl text-balance font-display text-[clamp(1.8rem,3vw,2.7rem)] leading-tight tracking-tight">
              Stake the next draw on purpose.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed">
              Set one budget, then compare a jackpot chase, a wider net for any prize, and a plan aimed at getting that stake back.
            </p>
            <BudgetControl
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
          </div>
        </div>
      </header>
      <main id="desk" className="slip">
        <div className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
          {desk.notice ? <p role="alert" className="mb-10 text-vermilion">{desk.notice}</p> : null}
          <UpcomingDraw schedule={desk.schedule} prize={desk.prize} />
          <HotCold hotCold={desk.hotCold} />
          <StrategyPlans budget={budget} state={recommend} onRetry={retry} />
          <PortfolioTrack budget={budget} state={backtest} labels={labels} onRetry={retry} />
          <footer className="mt-20 border-t border-line pt-6 text-sm leading-relaxed text-ink-soft sm:mt-28">
            <p>
              {scraped ? <>Snapshot {formatWhen(scraped)}. </> : null}
              Mark Six draws 6 numbers and 1 extra ball from 1 to 49. This desk reads the published schedule and a model portfolio. It does not place bets.
            </p>
          </footer>
        </div>
      </main>
    </>
  );
}
