import { BUDGET_PRESETS, MAX_BUDGET_HKD, MIN_BUDGET_HKD } from "@/lib/dashboard/format";

export function BudgetControl({
  budget,
  draft,
  error,
  onDraft,
  onCommit,
  onPick,
  compact = false,
}: {
  budget: number;
  draft: string;
  error: string | null;
  onDraft: (value: string) => void;
  onCommit: (value: string) => void;
  onPick: (value: number) => void;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "w-full max-w-md lg:w-auto" : "mt-8 max-w-3xl"}>
      <label htmlFor="budget" className={compact ? "mb-1.5 block text-xs tracking-wide text-gold-bright/85" : "mb-2 block text-sm"}>
        Budget {compact ? "(HK$)" : "for the next draw"}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="budget-field">
          {!compact ? <span aria-hidden="true">HK$</span> : null}
          <input
            id="budget"
            name="budget"
            type="number"
            inputMode="numeric"
            min={MIN_BUDGET_HKD}
            max={MAX_BUDGET_HKD}
            step={5}
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "budget-hint budget-error" : "budget-hint"}
            value={draft}
            onChange={(event) => onDraft(event.target.value)}
            onBlur={(event) => onCommit(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              onCommit(event.currentTarget.value);
            }}
          />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Budget presets">
          {BUDGET_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="chip num"
              aria-pressed={budget === preset}
              onClick={() => onPick(preset)}
            >
              {preset}
            </button>
          ))}
        </div>
      </div>
      <p id="budget-hint" className="sr-only">
        Whole Hong Kong dollars, from {MIN_BUDGET_HKD.toLocaleString("en-HK")} to {MAX_BUDGET_HKD.toLocaleString("en-HK")}.
      </p>
      {error ? (
        <p id="budget-error" role="alert" className="mt-2 text-sm text-[#ffd0c8]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
