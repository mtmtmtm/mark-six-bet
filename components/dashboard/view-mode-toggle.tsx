import type { BacktestViewMode } from "@/lib/dashboard/format";

export function ViewModeToggle({
  value,
  onChange,
}: {
  value: BacktestViewMode;
  onChange: (mode: BacktestViewMode) => void;
}) {
  return (
    <div className="view-toggle" role="group" aria-label="Backtest view">
      <button type="button" aria-pressed={value === "gate"} onClick={() => onChange("gate")}>
        Gate filtered
      </button>
      <button type="button" aria-pressed={value === "always"} onClick={() => onChange("always")}>
        Always play
      </button>
    </div>
  );
}
