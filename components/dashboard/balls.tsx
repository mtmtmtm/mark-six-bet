import type { BallGroup } from "@/lib/dashboard/types";

export function Ball({ value, tone }: { value: number; tone: "hot" | "cold" | "ink" }) {
  return <span className={`ball ball-${tone} num`}>{value}</span>;
}

export function NumberGroups({ groups, hiddenCount }: { groups: readonly BallGroup[]; hiddenCount: number }) {
  if (groups.length === 0) return null;
  return (
    <div className="mt-6 space-y-5">
      {groups.map((group, index) => (
        <div key={`${group.label ?? "numbers"}-${index}`}>
          {group.label ? (
            <p className="mb-2 text-xs font-semibold tracking-[0.14em] text-ink-soft uppercase">{group.label}</p>
          ) : null}
          <ul className="flex flex-wrap gap-2">
            {group.balls.map((ball, ballIndex) => (
              <li key={`${ball}-${ballIndex}`}>
                <Ball value={ball} tone="ink" />
              </li>
            ))}
          </ul>
        </div>
      ))}
      {hiddenCount > 0 ? (
        <p className="text-sm text-ink-soft">{hiddenCount.toLocaleString("en-HK")} more lines are in the plan.</p>
      ) : null}
    </div>
  );
}
