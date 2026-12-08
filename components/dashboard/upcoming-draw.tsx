import { formatHkd, formatWhen } from "@/lib/dashboard/format";
import type { PrizeView, ScheduleResponse } from "@/lib/dashboard/types";
import type { ScheduledDraw } from "@/lib/mark-six/types";
import { SectionHeading } from "@/components/dashboard/section-heading";

function basisCopy(basis: string | null): string | null {
  if (basis === "hkjc-published") return "HKJC published 1st-division fund";
  if (basis === "unavailable") return "HKJC has not published an estimate";
  return null;
}

function PrizeFigure({
  amount,
  jackpot,
  basis,
}: {
  amount: number | null;
  jackpot: number | null;
  basis: string | null;
}) {
  const note = basisCopy(basis);
  return (
    <div>
      <p className="text-xs font-semibold tracking-[0.16em] text-ink-soft uppercase">Estimated 1st prize</p>
      <p className="mt-2 font-display text-[clamp(2.6rem,5vw,4.4rem)] leading-none tracking-tight num">
        {amount === null ? "Not published" : formatHkd(amount)}
      </p>
      {note ? <p className="mt-3 text-sm text-ink-soft">{note}</p> : null}
      {jackpot !== null && jackpot !== amount ? (
        <p className="mt-4 text-ink-soft">
          Jackpot component <span className="num text-ink">{formatHkd(jackpot)}</span>
        </p>
      ) : null}
    </div>
  );
}

function LaterDraws({ draws }: { draws: readonly ScheduledDraw[] }) {
  if (draws.length === 0) return null;
  return (
    <div className="mt-12 overflow-x-auto">
      <h3 className="font-display text-2xl tracking-tight">Later draws</h3>
      <table className="sheet mt-4 min-w-[36rem]">
        <caption className="sr-only">Draws announced after the next one</caption>
        <thead>
          <tr>
            <th scope="col" className="uppercase">Draw</th>
            <th scope="col" className="uppercase">When</th>
            <th scope="col" className="uppercase">Sales close</th>
            <th scope="col" className="uppercase">1st prize estimate</th>
          </tr>
        </thead>
        <tbody>
          {draws.map((draw) => (
            <tr key={draw.id}>
              <td className="num">{draw.drawNo}</td>
              <td>{formatWhen(draw.drawAt)}</td>
              <td>{draw.salesCloseAt ? formatWhen(draw.salesCloseAt) : "—"}</td>
              <td className="num">{formatHkd(draw.estimatedFirstPrizeHkd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UpcomingDraw({
  schedule,
  prize,
}: {
  schedule: ScheduleResponse | null;
  prize: PrizeView | null;
}) {
  const next = schedule?.schedule[0] ?? null;
  const prizeForNext = prize !== null && (prize.drawId === null || next === null || prize.drawId === next.id);
  const amount = prizeForNext && prize ? prize.amountHkd : next?.estimatedFirstPrizeHkd ?? null;
  const jackpot = prizeForNext && prize?.jackpotHkd !== null && prize?.jackpotHkd !== undefined
    ? prize.jackpotHkd
    : next?.jackpotHkd ?? null;
  const basis = prizeForNext && prize ? prize.basis : next ? null : prize?.basis ?? null;

  return (
    <section id="draw" className="scroll-mt-8">
      <SectionHeading kicker="Next draw" title="On the board">
        The next announced Mark Six draw, with the published 1st-division fund.
      </SectionHeading>
      {next ? (
        <div className="mt-10 grid gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:items-end">
          <div>
            <p className="font-display text-[clamp(3.4rem,8vw,6rem)] leading-none tracking-tight num">{next.drawNo}</p>
            <p className="mt-4 text-xl">{formatWhen(next.drawAt)}</p>
            {next.drawTimeSource === "usual-time" ? (
              <p className="mt-1 text-sm text-ink-soft">Usual draw time</p>
            ) : null}
            {next.salesCloseAt ? <p className="mt-3">Sales close {formatWhen(next.salesCloseAt)}</p> : null}
            {next.isSnowball ? (
              <p className="mt-4 font-semibold tracking-[0.14em] text-vermilion uppercase">
                <span lang="zh-Hant-HK">金多寶</span>
                {next.snowballName ? <span className="ml-3 font-medium tracking-normal text-ink normal-case">{next.snowballName}</span> : null}
              </p>
            ) : null}
          </div>
          <PrizeFigure amount={amount} jackpot={jackpot} basis={basis} />
        </div>
      ) : (
        <div className="mt-10">
          {prize ? (
            <PrizeFigure amount={prize.amountHkd} jackpot={prize.jackpotHkd} basis={prize.basis} />
          ) : (
            <p className="text-ink-soft">No upcoming draw is in the latest snapshot.</p>
          )}
        </div>
      )}
      {schedule ? <LaterDraws draws={schedule.schedule.slice(1)} /> : null}
    </section>
  );
}
