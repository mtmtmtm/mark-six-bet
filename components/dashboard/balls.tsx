import type { BallGroup } from "@/lib/dashboard/types";

export function Ball({ value, tone }: { value: number; tone: "hot" | "cold" | "ink" }) {
  return <span className={`ball ball-${tone} num`}>{value}</span>;
}

export function NumberGroups({
  groups,
  hiddenCount,
  compact = false,
}: {
  groups: readonly BallGroup[];
  hiddenCount: number;
  compact?: boolean;
}) {
  if (groups.length === 0) return null;
  return (
    <div className={compact ? "space-y-2.5" : "mt-6 space-y-5"}>
      {groups.map((group, index) => (
        <div key={`${group.label ?? "numbers"}-${index}`}>
          {group.label ? (
            <p className={`mb-1.5 font-semibold tracking-[0.12em] text-ink-soft uppercase ${compact ? "text-[0.6rem]" : "text-xs"}`}>
              {group.label}
            </p>
          ) : null}
          <ul className={`flex flex-wrap ${compact ? "gap-1.5" : "gap-2"}`}>
            {group.balls.map((ball, ballIndex) => (
              <li key={`${ball}-${ballIndex}`}>
                <span className={`ball ball-ink num ${compact ? "ball-sm" : ""}`}>{ball}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {hiddenCount > 0 ? (
        <p className="text-xs text-ink-soft">+{hiddenCount.toLocaleString("en-HK")} more lines</p>
      ) : null}
    </div>
  );
}
