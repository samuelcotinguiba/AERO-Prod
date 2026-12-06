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

/* ───────────── general report (all sites): pure helpers ───────────── */

/** This month and the previous one, side by side. `change` in % (null when the previous is 0 or missing). */
export function compare(cur: number | null, prev: number | null): { cur: number | null; prev: number | null; change: number | null } {
  const change = cur !== null && prev !== null && prev !== 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null;
  return { cur, prev, change };
}

/** Requests per provider label, summed; totals rounded. */
export function sumBy<T>(rows: readonly T[], key: (r: T) => string, value: (r: T) => number): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(key(r), (out.get(key(r)) ?? 0) + value(r));
  return out;
}

export interface SiteRowIn {
  id: string;
  name: string;
  uptimePct: number | null | undefined;
  incidents: number | null | undefined;
}

/**
 * Sites side by side, the one that needs a look first: lowest availability (sites without measurement
 * last), then most incidents, then by name.
 */
export function rankSites<T extends SiteRowIn>(rows: readonly T[]): T[] {
  const up = (r: T) => (typeof r.uptimePct === "number" ? r.uptimePct : 101);
  const inc = (r: T) => (typeof r.incidents === "number" ? r.incidents : -1);
  return [...rows].sort((a, b) => up(a) - up(b) || inc(b) - inc(a) || a.name.localeCompare(b.name, "pt-BR"));
}

export interface StateEvent {
  resourceId: string;
  to: string;
}

/** Resources that fell, slept or slowed down in the month, worst first (downs, then slowdowns, then sleeps). */
export function unstableResources(events: readonly StateEvent[], names: ReadonlyMap<string, { name: string; provider: string }>, max = 8) {
  const by = new Map<string, { down: number; degraded: number; sleeping: number }>();
  for (const e of events) {
    if (!names.has(e.resourceId)) continue;
    const c = by.get(e.resourceId) ?? { down: 0, degraded: 0, sleeping: 0 };
    if (e.to === "down") c.down++;
    else if (e.to === "degraded") c.degraded++;
    else if (e.to === "sleeping") c.sleeping++;
    else continue;
    by.set(e.resourceId, c);
  }
  return [...by.entries()]
    .map(([id, c]) => ({ id, ...names.get(id)!, ...c }))
    .sort((a, b) => b.down - a.down || b.degraded - a.degraded || b.sleeping - a.sleeping || a.name.localeCompare(b.name, "pt-BR"))
    .slice(0, max);
}

export interface CostSummaryLike {
  currency: string;
  monthToDate: number;
  forecast: number | null;
  byService: { name: string; amount: number }[];
  period: { start: string };
}

/**
 * A cloud account's cost for a report month: the live summary when it is that month (AWS months are UTC,
 * close enough), else the kept total of a finished month (approximate: last value read). null = unknown.
 */
export function costForMonth(month: string, cost: CostSummaryLike | null | undefined, history: readonly { month: string; total: number; currency: string }[] | undefined) {
  if (cost && cost.period.start.slice(0, 7) === month) return { total: cost.monthToDate, forecast: cost.forecast, currency: cost.currency, services: cost.byService.slice(0, 5), approx: false };
  const h = history?.find((x) => x.month === month);
  return h ? { total: h.total, forecast: null, currency: h.currency, services: [], approx: true } : null;
}
