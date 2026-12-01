import type { MetricPoint, ProviderId, Resource, Result } from "../types";

/** Month-to-date spend (AWS Cost Explorer). Account-wide: providers don't split it per site. */
export interface CostSummary {
  currency: string;
  monthToDate: number;
  /** Straight-line projection for the whole month (no extra paid API call). */
  forecast: number | null;
  byService: { name: string; amount: number }[];
  /** "2026-11-01" → "2026-11-28" (end exclusive, as AWS returns it). */
  period: { start: string; end: string };
  fetchedAt: string;
}

/**
 * How often a cloud integration can be polled (seconds), chosen per integration in Integrações.
 * Faster only refreshes the status sooner: metrics still arrive per finished period (5 min / 1 h),
 * so paid reads (AWS CloudWatch) don't grow with it.
 */
export const POLL_INTERVALS = [60, 300, 600, 1800] as const;
export type PollInterval = (typeof POLL_INTERVALS)[number];

/** Complete metric periods to fetch now: [start, end). Disjoint windows = no duplicated samples. */
export interface SyncWindow {
  start: Date;
  end: Date;
}

export interface SyncResult {
  /** Account label to show ("conta 1234…6789", "3 zonas"), never a secret. */
  account: string;
  resources: Resource[];
  metrics: MetricPoint[];
  /** Partial problems (a permission missing for one service). The rest still works. */
  warnings: string[];
  /** Only when asked for (`wantCost`) and the provider has costs. */
  cost?: CostSummary | null;
  /** How the metric reads went (counts, times, HTTP status; never a secret), kept for `db:status --integracoes`. */
  metricsNote?: string;
}

export interface SyncOptions {
  /** null = discovery only (connect screen, "Testar conexão"). */
  window: SyncWindow | null;
  wantCost?: boolean;
  now?: Date;
}

/**
 * A read-only cloud provider. `sync` does discovery + metrics in one pass so the worker
 * holds the decrypted credentials for as short as possible.
 */
export interface CloudConnector<C = unknown> {
  id: Exclude<ProviderId, "http">;
  displayName: string;
  /** Default seconds between syncs (each one may cost API calls; see docs/conectores.md). */
  pollIntervalSec: number;
  /** Metric granularity the provider gives us. */
  stepSec: number;
  /** How long the provider takes to publish a finished period. */
  lagSec: number;
  /** Furthest back to fetch after downtime or on the first sync. */
  maxBackfillSec: number;
  /** Shape check of what the person typed (no network). */
  parseCredentials(input: unknown): Result<C>;
  sync(creds: C, opts: SyncOptions): Promise<SyncResult>;
}

/** A failure that stops the whole sync, with a message the person can act on. */
export class ConnectorError extends Error {
  constructor(
    message: string,
    public kind: "auth" | "permission" | "network" | "provider",
  ) {
    super(message);
    this.name = "ConnectorError";
  }
}

const floorTo = (t: number, stepMs: number) => Math.floor(t / stepMs) * stepMs;

/**
 * Next window of finished periods after `cursor`. Returns null when nothing new is ready yet.
 * The end is rounded down to the step and held back by the provider's lag.
 */
export function collectWindow(cursor: Date | null, now: Date, c: Pick<CloudConnector, "stepSec" | "lagSec" | "maxBackfillSec">): SyncWindow | null {
  const step = c.stepSec * 1000;
  const end = floorTo(now.getTime() - c.lagSec * 1000, step);
  const earliest = end - floorTo(c.maxBackfillSec * 1000, step);
  const start = Math.max(cursor ? floorTo(cursor.getTime(), step) : earliest, earliest);
  return end > start ? { start: new Date(start), end: new Date(end) } : null;
}

/** "AKIA…WXYZ": enough to recognize a key, useless to anyone who sees it. */
export function maskSecret(value: string, keep = 4): string {
  return value.length <= keep * 2 ? "••••" : `${value.slice(0, keep)}…${value.slice(-keep)}`;
}

/**
 * An unexpected error, safe to log: name + message + where, with every credential value blanked
 * (some network errors repeat header values, i.e. the token). Never log the raw error object.
 */
export function safeErrorText(err: unknown, creds: unknown): string {
  const e = err as { name?: string; message?: string; code?: string; stack?: string };
  let text = `${e?.name ?? "Error"}${e?.code ? ` (${e.code})` : ""}: ${e?.message ?? String(err)}${e?.stack ? `\n${e.stack.split("\n").slice(1, 4).join("\n")}` : ""}`;
  const secrets: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string" && v.length >= 8) secrets.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(creds);
  for (const s of secrets.sort((a, b) => b.length - a.length)) text = text.split(s).join("•••");
  return text.slice(0, 1500);
}

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = (error: string): Result<never> => ({ ok: false, error });

/** Runs tasks with at most `limit` in flight (polite to provider APIs). */
export async function pool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

const STATE_PT: Record<string, string> = {
  down: "fora do ar",
  degraded: "com problemas",
  healthy: "voltou ao normal",
  sleeping: "parado (dormindo, sem alerta)",
  unknown: "sem informação",
};

/** Event text for a cloud resource state change ("api-prod: parado (dormindo, sem alerta)"). */
export function describeCloudChange(name: string, from: string, to: string): string {
  if (to === "healthy" && from === "sleeping") return `${name}: ligado de novo`;
  return `${name}: ${STATE_PT[to] ?? to}`;
}
