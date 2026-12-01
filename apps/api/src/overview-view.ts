/**
 * Pure helpers for the overview: the traffic chart (requests + latency) and the search box.
 * No database here, so they're tested without one.
 */

export const TRAFFIC_RANGES = ["24h", "7d", "30d"] as const;
export type TrafficRange = (typeof TRAFFIC_RANGES)[number];

/** Request counters from each provider (summed), and the latency the uptime probes measure (worst p95). */
export const REQUEST_METRICS = ["cf.requests", "render.requests", "supabase.requests", "http.requests"] as const;
export const LATENCY_METRIC = "http.latency_ms";
/** 1 = answered, 0 = down (one per probe). */
export const UP_METRIC = "http.up";

/**
 * 24 h in 10-minute blocks (from the raw probes, kept 7 days: a spike or failure at 2:30 shows at 2:30),
 * 7 d in 6-hour blocks and 30 d in days (from the hourly rollup).
 */
export const RANGE_SPEC: Record<TrafficRange, { stepMs: number; points: number }> = {
  "24h": { stepMs: 10 * 60_000, points: 144 },
  "7d": { stepMs: 6 * 3600_000, points: 28 },
  "30d": { stepMs: 86_400_000, points: 30 },
};

const TZ = "America/Sao_Paulo";
/** Day boundaries in Brazil time (UTC−3, no daylight saving since 2019). */
const TZ_OFFSET_MS = -3 * 3600_000;

/** Start of each bucket, oldest first, aligned so the last one contains `now`. */
export function bucketStarts(range: TrafficRange, now: Date): number[] {
  const { stepMs, points } = RANGE_SPEC[range];
  const local = now.getTime() + TZ_OFFSET_MS;
  const last = Math.floor(local / stepMs) * stepMs - TZ_OFFSET_MS;
  return Array.from({ length: points }, (_, i) => last - (points - 1 - i) * stepMs);
}

/** Full date and time for the tooltip ("30/11 19:00"), so yesterday's hours never look like today's. */
export function bucketFull(range: TrafficRange, start: number): string {
  const d = new Date(start);
  const day = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ });
  if (range === "30d") return day;
  const hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
  // 24 h: "02:30–02:40", so the block is clear.
  if (range === "24h") {
    const end = new Date(start + RANGE_SPEC["24h"].stepMs).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
    return `${day} ${hm}–${end}`;
  }
  return `${day} ${hm}`;
}

export function bucketLabel(range: TrafficRange, start: number): string {
  const d = new Date(start);
  if (range === "24h") {
    // Midnight shows the date: the axis tells yesterday from today.
    const hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
    return hm === "00:00" ? d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ }) : hm;
  }
  if (range === "7d") return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ })} ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", timeZone: TZ })}h`;
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ });
}

export interface HourRow {
  /** Hour bucket of metrics_hourly. */
  bucket: Date;
  name: string;
  /** avg × samples = total in that hour for counters. */
  total: number;
  p95: number;
  /** Lowest value in the hour (http.up: 0 = it was down at some point). */
  min?: number;
  /** Which service it came from ("Render"), so the chart can show one or several. */
  source?: string;
}

/** One raw probe sample (24 h view): latency or up/down. */
export interface RawRow {
  ts: Date;
  name: string;
  value: number;
}

export interface TrafficPoint {
  ts: string;
  label: string;
  /** "30/11 19:00" for the tooltip. */
  full: string;
  /** Requests per service in this bucket (missing service = 0). */
  bySource: Record<string, number>;
  /** null = no counter data in this bucket (gap, not zero). */
  requests: number | null;
  /** 24 h: highest latency in the 10 min; 7 d/30 d: worst hourly p95. null = no probe data. */
  latency: number | null;
  /** Some endpoint was down in this block. */
  down: boolean;
  /** 24 h: requests only come hourly, so only the block that starts an hour carries them. */
  reqSlot: boolean;
}

/**
 * Rows → the chart's points. Requests always come from the hourly rollup (providers report hourly);
 * in 24 h they sit on the block where their hour starts. Latency and failures come from `raw` in 24 h
 * (10-minute precision) and from the hourly rollup otherwise.
 */
export function buildTraffic(rows: HourRow[], range: TrafficRange, now: Date, raw: RawRow[] = []): TrafficPoint[] {
  const starts = bucketStarts(range, now);
  const { stepMs } = RANGE_SPEC[range];
  const first = starts[0]!;
  const end = starts.at(-1)! + stepMs;
  const slotOf = (t: number) => (t < first || t >= end ? null : starts[Math.floor((t - first) / stepMs)]!);
  const req = new Map<number, number>();
  const src = new Map<number, Record<string, number>>();
  const lat = new Map<number, number>();
  const down = new Set<number>();
  const fine = range === "24h";
  for (const r of rows) {
    const key = slotOf(r.bucket.getTime());
    if (key === null) continue;
    if ((REQUEST_METRICS as readonly string[]).includes(r.name)) {
      req.set(key, (req.get(key) ?? 0) + r.total);
      const by = src.get(key) ?? {};
      const name = r.source ?? "outros";
      by[name] = (by[name] ?? 0) + r.total;
      src.set(key, by);
    } else if (!fine && r.name === LATENCY_METRIC) lat.set(key, Math.max(lat.get(key) ?? 0, r.p95));
    else if (!fine && r.name === UP_METRIC && (r.min ?? 1) === 0) down.add(key);
  }
  if (fine)
    for (const r of raw) {
      const key = slotOf(r.ts.getTime());
      if (key === null) continue;
      if (r.name === LATENCY_METRIC) lat.set(key, Math.max(lat.get(key) ?? 0, r.value));
      else if (r.name === UP_METRIC && r.value === 0) down.add(key);
    }
  const hourStart = (s: number) => !fine || (s + 3 * 3600_000) % 3600_000 === 0;
  return starts.map((s) => ({
    ts: new Date(s).toISOString(),
    label: bucketLabel(range, s),
    full: bucketFull(range, s),
    bySource: Object.fromEntries(Object.entries(src.get(s) ?? {}).map(([k, v]) => [k, Math.round(v)])),
    requests: req.has(s) ? Math.round(req.get(s)!) : null,
    latency: lat.has(s) ? Math.round(lat.get(s)!) : null,
    down: down.has(s),
    reqSlot: hourStart(s),
  }));
}

/* ───────────── search ───────────── */

/** "TARC-12" or "tarc 12" → { prefix: "TARC", n: 12 }: jump straight to a card by its code. */
export function parseCardCode(q: string): { prefix: string; n: number } | null {
  const m = q.trim().match(/^([A-Za-z][A-Za-z0-9]{1,5})[-\s]?(\d{1,6})$/);
  return m ? { prefix: m[1]!.toUpperCase(), n: Number(m[2]) } : null;
}

/** For ILIKE: the text with %, _ and \ taken literally. */
export function likePattern(q: string): string {
  return `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
