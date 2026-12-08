import { BUDGET_PRESETS, MAX_BUDGET_HKD, MIN_BUDGET_HKD } from "@/lib/dashboard/format";

export function BudgetControl({
  budget,
  draft,
  error,
  onDraft,
  onCommit,
  onPick,
}: {
  budget: number;
  draft: string;
  error: string | null;
  onDraft: (value: string) => void;
  onCommit: (value: string) => void;
  onPick: (value: number) => void;
}) {
  return (
    <div className="mt-8 max-w-3xl">
      <label htmlFor="budget" className="mb-2 block text-sm">
        Budget for the next draw
      </label>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="budget-field">
          <span aria-hidden="true">HK$</span>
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
        <div className="flex flex-wrap gap-2" role="group" aria-label="Budget presets">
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
        <a className="cta w-full sm:w-auto" href="#plans">
          See the plans
        </a>
      </div>
      <p id="budget-hint" className="mt-3 text-sm text-gold-bright">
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
