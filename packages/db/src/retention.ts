/**
 * Metric retention: raw samples live 7 days, hourly rollups 90 days.
 * Works with and without TimescaleDB — with it, Timescale drops old raw chunks itself;
 * without it (e.g. Supabase), `pruneMetrics` deletes them.
 */
import { sql } from "drizzle-orm";
import type { Db } from "./index";

export const RAW_RETENTION_DAYS = 7;
export const HOURLY_RETENTION_DAYS = 90;
/** Every rollup run recomputes the last few hours, so late or retried checks are still counted. */
export const ROLLUP_LOOKBACK_HOURS = 3;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const startOfHour = (d: Date) => new Date(Math.floor(d.getTime() / HOUR) * HOUR);

/** Range of raw samples a rollup run reads. `backfill` re-reads everything still kept raw. */
export function rollupWindow(now: Date, backfill = false) {
  const hours = backfill ? RAW_RETENTION_DAYS * 24 : ROLLUP_LOOKBACK_HOURS;
  return { from: new Date(startOfHour(now).getTime() - hours * HOUR), to: now };
}

export function retentionCutoffs(now: Date) {
  return {
    raw: new Date(now.getTime() - RAW_RETENTION_DAYS * DAY),
    hourly: new Date(now.getTime() - HOURLY_RETENTION_DAYS * DAY),
  };
}

/** Average across hourly buckets, weighted by how many samples each hour had. */
export function weightedAverage(buckets: { avg: number; samples: number }[]) {
  const n = buckets.reduce((s, b) => s + b.samples, 0);
  return n ? buckets.reduce((s, b) => s + b.avg * b.samples, 0) / n : null;
}

/* ───────────── database side ───────────── */

let timescale: boolean | undefined;
export async function hasTimescale(db: Db) {
  if (timescale === undefined) {
    const rows = (await db.execute(sql`select 1 from pg_extension where extname = 'timescaledb'`)) as unknown as unknown[];
    timescale = rows.length > 0;
  }
  return timescale;
}

/** Upsert hourly buckets for the window. Idempotent: safe to run as often as you like. */
export async function rollupMetrics(db: Db, now = new Date(), backfill = false) {
  const { from, to } = rollupWindow(now, backfill);
  const rows = (await db.execute(sql`
    insert into metrics_hourly (bucket, resource_id, name, avg, min, max, p95, samples)
    select date_trunc('hour', ts), resource_id, name, avg(value), min(value), max(value),
           percentile_cont(0.95) within group (order by value), count(*)::int
    from metrics where ts >= ${from.toISOString()} and ts <= ${to.toISOString()}
    group by 1, 2, 3
    on conflict (resource_id, name, bucket) do update set
      avg = excluded.avg, min = excluded.min, max = excluded.max, p95 = excluded.p95, samples = excluded.samples
    returning 1`)) as unknown as unknown[];
  return rows.length;
}

/** Delete what is past retention. Raw samples are left to Timescale when it is installed. */
export async function pruneMetrics(db: Db, now = new Date()) {
  const cut = retentionCutoffs(now);
  if (!(await hasTimescale(db))) await db.execute(sql`delete from metrics where ts < ${cut.raw.toISOString()}`);
  await db.execute(sql`delete from metrics_hourly where bucket < ${cut.hourly.toISOString()}`);
}
