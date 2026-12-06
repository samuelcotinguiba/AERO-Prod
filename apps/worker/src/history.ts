/**
 * Month-by-month history kept inside integrations.meta for the general report (pure, tested):
 *  - syncStats: how many collections worked or failed per month (Brazil time), last 3 months;
 *  - costHistory: the last cost summary of each finished month (AWS Cost Explorer only gives the current
 *    month, refreshed twice a day, so the value kept is the last one read: approximate), last 12 months.
 */

/** "2026-12" in Brazil time (UTC−3), the same months as the report. */
export function monthBr(d: Date): string {
  const b = new Date(d.getTime() - 3 * 3600_000);
  return `${b.getUTCFullYear()}-${String(b.getUTCMonth() + 1).padStart(2, "0")}`;
}

export type SyncStats = Record<string, { ok: number; failed: number }>;

export function bumpSyncStats(stats: SyncStats | undefined, now: Date, ok: boolean, keep = 3): SyncStats {
  const month = monthBr(now);
  const cur = stats?.[month] ?? { ok: 0, failed: 0 };
  const next: SyncStats = { ...stats, [month]: { ok: cur.ok + (ok ? 1 : 0), failed: cur.failed + (ok ? 0 : 1) } };
  return Object.fromEntries(
    Object.keys(next)
      .sort()
      .slice(-keep)
      .map((k) => [k, next[k]!]),
  );
}

export interface CostLike {
  currency: string;
  monthToDate: number;
  period: { start: string };
}
export interface CostMonth {
  month: string;
  total: number;
  currency: string;
}

/** When a new cost summary belongs to another month, the previous one is kept as that month's total. */
export function rollCostHistory(history: readonly CostMonth[] | undefined, previous: CostLike | null | undefined, next: CostLike | null | undefined, keep = 12): CostMonth[] {
  const out = [...(history ?? [])];
  if (previous && next && previous.period.start.slice(0, 7) !== next.period.start.slice(0, 7)) {
    const month = previous.period.start.slice(0, 7);
    const i = out.findIndex((h) => h.month === month);
    const row = { month, total: previous.monthToDate, currency: previous.currency };
    if (i >= 0) out[i] = row;
    else out.push(row);
  }
  return out.sort((a, b) => a.month.localeCompare(b.month)).slice(-keep);
}
