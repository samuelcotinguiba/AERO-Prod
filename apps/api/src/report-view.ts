/**
 * Monthly report per site: pure math, tested without a database.
 * Months are calendar months in Brazil time (UTC−3, no daylight saving).
 */

const TZ_OFFSET_MS = -3 * 3600_000;

/** "2026-12" → [start, end) instants of that month in Brazil time. null for anything else. */
export function monthRange(month: string): { start: Date; end: Date } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  return { start: new Date(Date.UTC(y, mo, 1) - TZ_OFFSET_MS), end: new Date(Date.UTC(y, mo + 1, 1) - TZ_OFFSET_MS) };
}

/** The current month in Brazil time ("2026-12"). */
export function currentMonth(now = new Date()): string {
  const d = new Date(now.getTime() + TZ_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export interface UpHour {
  /** Average of http.up in the hour (1 = always answered). */
  avg: number;
  samples: number;
}

/**
 * Availability from hourly up/down averages, weighted by how many probes each hour had.
 * Downtime = share of failed probes × hours that had probes (an estimate at probe resolution).
 */
export function availability(hours: readonly UpHour[]): { pct: number | null; downMinutes: number; hoursWithData: number } {
  const samples = hours.reduce((a, h) => a + h.samples, 0);
  if (!samples) return { pct: null, downMinutes: 0, hoursWithData: 0 };
  const up = hours.reduce((a, h) => a + h.avg * h.samples, 0);
  const downMinutes = Math.round(hours.reduce((a, h) => a + (1 - h.avg) * 60, 0));
  return { pct: Math.round((up / samples) * 10_000) / 100, downMinutes, hoursWithData: hours.length };
}

export interface IncidentLite {
  severity: "info" | "warning" | "critical";
  openedAt: Date;
  resolvedAt: Date | null;
}

/** Counts per severity, average and longest time to resolve (resolved ones only), still open. */
export function incidentStats(list: readonly IncidentLite[]) {
  const durations = list.filter((i) => i.resolvedAt).map((i) => i.resolvedAt!.getTime() - i.openedAt.getTime());
  return {
    total: list.length,
    critical: list.filter((i) => i.severity === "critical").length,
    warning: list.filter((i) => i.severity === "warning").length,
    info: list.filter((i) => i.severity === "info").length,
    open: list.filter((i) => !i.resolvedAt).length,
    mttrMinutes: durations.length ? Math.round(durations.reduce((a, d) => a + d, 0) / durations.length / 60_000) : null,
    longestMinutes: durations.length ? Math.round(Math.max(...durations) / 60_000) : null,
  };
}

/** Hours of maintenance inside the month (windows clipped to it). */
export function maintenanceHours(windows: readonly { startsAt: Date; endsAt: Date }[], range: { start: Date; end: Date }): number {
  const ms = windows.reduce((a, w) => a + Math.max(0, Math.min(w.endsAt.getTime(), range.end.getTime()) - Math.max(w.startsAt.getTime(), range.start.getTime())), 0);
  return Math.round((ms / 3600_000) * 10) / 10;
}

/** "1 h 25 min", "3 min", "2 d 4 h". */
export function minutesPt(min: number): string {
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) {
    const h = Math.floor(min / 60);
    return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  }
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  return h ? `${d} d ${h} h` : `${d} d`;
}
