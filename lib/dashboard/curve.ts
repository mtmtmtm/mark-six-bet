import type { AlignedRow, EquityPoint, NormalizedBacktest } from "@/lib/dashboard/types";

export function alignCurves(strategies: readonly NormalizedBacktest[]): AlignedRow[] {
  const rows = new Map<string, AlignedRow>();
  for (const strategy of strategies) {
    for (const point of strategy.points) {
      const key = `${point.drawDate}\u0000${point.drawId}`;
      const row = rows.get(key) ?? { drawId: point.drawId, drawDate: point.drawDate, byId: {} };
      row.byId[strategy.id] = point;
      rows.set(key, row);
    }
  }
  return [...rows.values()].sort(
    (left, right) => left.drawDate.localeCompare(right.drawDate) || left.drawId.localeCompare(right.drawId),
  );
}

export function equityAt(point: EquityPoint | undefined): number | null {
  if (!point || point.equity === null || !Number.isFinite(point.equity)) return null;
  return point.equity;
}
