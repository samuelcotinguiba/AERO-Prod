/**
 * aero-mcp response rules (docs/claude-integration.md §1), pure and tested:
 *  - deterministic: keys sorted, no generation timestamps, numbers rounded (prompt cache stays valid);
 *  - capped: every answer fits its token ceiling, or comes back `truncated: true` with a cursor;
 *  - field selection: the model may ask only for the top-level fields it needs;
 *  - never raw: series become stats + at most 24 points, and resource meta loses anything secret-like.
 */

/** Rough size: ~4 characters per token for JSON (good enough for a ceiling, never for billing). */
export const CHARS_PER_TOKEN = 4;

/** JSON with object keys sorted at every level, so the same data always serializes the same way. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined) out[k] = sortKeys(x);
    }
    return out;
  }
  return v;
}

export const estimateTokens = (json: string) => Math.ceil(json.length / CHARS_PER_TOKEN);

/** 3 significant digits, so 0.123456 → 0.123 and 1234.56 → 1235 (tokens, not precision, are the scarce thing). */
export function round(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v === 0) return 0;
  const digits = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(v))));
  const f = 10 ** Math.min(digits, 6);
  return Math.round(v * f) / f;
}

export interface Stats {
  avg: number;
  max: number;
  min: number;
  n: number;
  p95: number;
}

export function stats(values: readonly number[]): Stats | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
  const sum = values.reduce((a, b) => a + b, 0);
  return { avg: round(sum / values.length), max: round(sorted[sorted.length - 1]!), min: round(sorted[0]!), n: values.length, p95: round(p95) };
}

export interface Point {
  ts: Date;
  value: number;
}

/**
 * At most `max` points over [start, end): each bucket keeps its average and its peak, so a spike is not
 * averaged away. Empty buckets are skipped (a gap is "no data", never zero).
 */
export function downsample(points: readonly Point[], start: Date, end: Date, max = 24): { avg: number; max: number; ts: string }[] {
  const span = end.getTime() - start.getTime();
  if (span <= 0 || !points.length) return [];
  const size = span / max;
  const buckets = new Map<number, number[]>();
  for (const p of points) {
    const t = p.ts.getTime();
    if (t < start.getTime() || t >= end.getTime()) continue;
    const i = Math.min(max - 1, Math.floor((t - start.getTime()) / size));
    const b = buckets.get(i);
    if (b) b.push(p.value);
    else buckets.set(i, [p.value]);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([i, vs]) => ({ avg: round(vs.reduce((a, b) => a + b, 0) / vs.length), max: round(Math.max(...vs)), ts: minute(new Date(start.getTime() + i * size)) }));
}

/** ISO to the minute ("2026-12-03T14:05Z"): shorter, and seconds never matter for a diagnosis. */
export const minute = (d: Date) => d.toISOString().slice(0, 16) + "Z";

/** Keys that may hold credentials or sealed secrets: never leave the database through the MCP. */
const SECRET_KEY = /header|token|secret|password|passwd|credential|auth|cookie|api[-_]?key|private|signature|envelope|cipher/i;

/**
 * Resource meta for Claude: only plain values (string, number, boolean) under non-secret keys, short
 * strings, at most 15 keys. Objects and arrays are dropped (a sealed Envelope is an object).
 */
export function safeMeta(meta: unknown): Record<string, string | number | boolean> {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const k of Object.keys(meta).sort()) {
    if (Object.keys(out).length >= 15) break;
    if (SECRET_KEY.test(k)) continue;
    const v = (meta as Record<string, unknown>)[k];
    if (typeof v === "number") out[k] = round(v);
    else if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "string" && v.length && !/^sk-|^ghp_|^github_pat_|^eyJ/.test(v)) out[k] = v.length > 120 ? `${v.slice(0, 117)}…` : v;
  }
  return out;
}

/** Keep only the requested top-level fields (unknown names are ignored; empty/absent = everything). */
export function pickFields<T extends Record<string, unknown>>(obj: T, fields?: readonly string[] | null): Partial<T> {
  if (!fields?.length) return obj;
  const out: Partial<T> = {};
  for (const f of fields) if (f in obj) (out as Record<string, unknown>)[f] = obj[f];
  return out;
}

/**
 * Fit an answer under `maxTokens`. If it has a list under `listKey`, items are dropped from the end and the
 * answer says `truncated: true` with `next_cursor` (the offset to continue from). Otherwise long strings are
 * shortened. Returns the serialized JSON, ready to hand to the model.
 */
export function fit(result: Record<string, unknown>, maxTokens: number, opts: { listKey?: string; offset?: number } = {}): string {
  let json = stableStringify(result);
  if (estimateTokens(json) <= maxTokens) return json;
  const list = opts.listKey ? result[opts.listKey] : undefined;
  if (Array.isArray(list)) {
    let keep = list.length;
    while (keep > 0) {
      keep = Math.floor(keep * 0.8);
      json = stableStringify({ ...result, [opts.listKey!]: list.slice(0, keep), truncated: true, next_cursor: (opts.offset ?? 0) + keep });
      if (estimateTokens(json) <= maxTokens) return json;
    }
  }
  const shortened = shortenStrings(result, 200);
  json = stableStringify({ ...shortened, truncated: true });
  if (estimateTokens(json) <= maxTokens) return json;
  return stableStringify({ error: "TOO_LARGE", message: "Answer too large; ask for fewer fields or a narrower range.", truncated: true });
}

function shortenStrings(v: unknown, max: number): Record<string, unknown> {
  const walk = (x: unknown): unknown => {
    if (typeof x === "string") return x.length > max ? `${x.slice(0, max - 1)}…` : x;
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
    return x;
  };
  return walk(v) as Record<string, unknown>;
}
