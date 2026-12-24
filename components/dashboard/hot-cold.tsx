import type { HotColdView, NumberCount } from "@/lib/dashboard/types";
import { SectionHeading } from "@/components/dashboard/section-heading";

function intro(view: HotColdView): string {
  const draws = view.drawCount.toLocaleString("en-HK");
  const scope = view.includeSpecial ? "Main numbers and the extra ball" : "Main numbers";
  const windowNote = view.drawCount === view.window
    ? `the last ${draws} draws`
    : `${draws} draws in a ${view.window.toLocaleString("en-HK")}-draw window`;
  return `${scope} across ${windowNote}. History only — these counts do not guide the ticket picks. Ball choice uses crowd avoidance. Ties break toward the smaller number.`;
}

function NumberList({ items, tone }: { items: readonly NumberCount[]; tone: "hot" | "cold" }) {
  return (
    <ul className="mt-4 flex flex-wrap gap-3">
      {items.map((item, index) => (
        <li
          key={item.number}
          className="ball-rise"
          style={{ animationDelay: `${index * 45}ms` }}
        >
          <div
            className="flex flex-col items-center gap-1.5"
            role="img"
            aria-label={`Number ${item.number}, counted ${item.count.toLocaleString("en-HK")} times`}
          >
            <span className={`ball ball-${tone} num`} aria-hidden="true">{item.number}</span>
            <span className="num text-xs text-ink-soft" aria-hidden="true">{item.count.toLocaleString("en-HK")}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function HotCold({ hotCold }: { hotCold: HotColdView | null }) {
  return (
    <section id="numbers" className="mt-20 scroll-mt-8 sm:mt-28">
      <SectionHeading kicker="Numbers" title="Hot and cold · history only">
        {hotCold ? intro(hotCold) : "Number frequencies are not available in this snapshot."}
      </SectionHeading>
      {hotCold ? (
        <div className="mt-10 grid gap-10 md:grid-cols-2">
          <div>
            <h3 className="font-display text-3xl tracking-tight">
              Hot <span lang="zh-Hant-HK">熱</span>
            </h3>
            <p className="mt-1 text-sm text-ink-soft">Five most frequent in this window — history only</p>
            <NumberList items={hotCold.hot} tone="hot" />
          </div>
          <div className="md:border-l md:border-line md:pl-10">
            <h3 className="font-display text-3xl tracking-tight">
              Cold <span lang="zh-Hant-HK">凍</span>
            </h3>
            <p className="mt-1 text-sm text-ink-soft">Five least frequent in this window — history only</p>
            <NumberList items={hotCold.cold} tone="cold" />
          </div>
        </div>
      ) : null}
    </section>
  );
}
