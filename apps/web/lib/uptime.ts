// Shared types + how real uptime data becomes the overview's "Uptime HTTP" provider.
import type { HealthStatus } from "@aero/connectors";
import type { ProviderSummary } from "./mock";

export const INTERVALS = [
  { value: 30, label: "30 s" },
  { value: 60, label: "1 min" },
  { value: 300, label: "5 min" },
] as const;

export interface Endpoint {
  id: string;
  name: string;
  url: string;
  intervalSec: number;
  expectStatus: number;
  timeoutMs: number;
  slowMs: number;
  headerNames: string[];
  status: HealthStatus;
  lastCheckAt: string | null;
  lastLatencyMs: number | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  uptime24h: number | null;
  uptime30d: number | null;
  p95: number | null;
  checks24h: number;
  spark: { t: string; latency: number | null; up: number | null }[];
}

export interface SiteUptime {
  siteId: string;
  endpoints: Endpoint[];
}

const RANK: Record<HealthStatus, number> = { down: 4, degraded: 3, unknown: 2, sleeping: 1, healthy: 0 };
export const worst = (list: { status: HealthStatus }[]): HealthStatus => list.reduce<HealthStatus>((w, e) => (RANK[e.status] > RANK[w] ? e.status : w), "healthy");

/** 24 hourly latency points (gaps filled with the previous value) for the provider sparkline. */
function hourly(endpoints: Endpoint[]): number[] {
  const byHour = new Map<string, number[]>();
  for (const e of endpoints) for (const p of e.spark) if (p.latency !== null) byHour.set(p.t, [...(byHour.get(p.t) ?? []), p.latency]);
  const pts = [...byHour.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => Math.round(v.reduce((a, x) => a + x, 0) / v.length));
  return pts.length >= 2 ? pts : pts.length === 1 ? [pts[0]!, pts[0]!] : [0, 0];
}

/** One "Uptime HTTP" card for the endpoints in scope. */
export function uptimeProvider(endpoints: Endpoint[], siteId: string): ProviderSummary | null {
  if (!endpoints.length) return null;
  const down = endpoints.filter((e) => e.status === "down");
  const slow = endpoints.filter((e) => e.status === "degraded");
  const waiting = endpoints.filter((e) => e.status === "unknown");
  const online = endpoints.length - down.length - waiting.length;
  const fastest = Math.min(...endpoints.map((e) => e.intervalSec));
  return {
    id: "http",
    href: "/recursos?provedor=http",
    siteId,
    name: "Uptime HTTP",
    monogram: "UP",
    status: waiting.length === endpoints.length ? "unknown" : worst(endpoints.filter((e) => e.status !== "unknown")),
    resources: endpoints.length,
    issues: down.length + slow.length,
    headline: down.length
      ? `${down[0]!.name} · fora do ar${down[0]!.lastError ? ` (${down[0]!.lastError})` : ""}`
      : slow.length
        ? `${slow[0]!.name} · lento (${slow[0]!.lastLatencyMs} ms)`
        : waiting.length === endpoints.length
          ? "aguardando a primeira checagem"
          : `${online}/${endpoints.length} endereços online`,
    region: `a cada ${fastest < 60 ? `${fastest} s` : `${fastest / 60} min`}`,
    spark: hourly(endpoints),
  };
}

/** Availability for the orb (30 d, falling back to 24 h) and the worst p95 of the last 24 h. */
export function uptimeKpis(endpoints: Endpoint[]) {
  const ups = endpoints.map((e) => e.uptime30d ?? e.uptime24h).filter((v): v is number => v !== null);
  const p95s = endpoints.map((e) => e.p95).filter((v): v is number => v !== null);
  return {
    uptime: ups.length ? Math.round((ups.reduce((a, v) => a + v, 0) / ups.length) * 100) / 100 : null,
    p95: p95s.length ? Math.max(...p95s) : null,
  };
}

/** Hosts whose free plan turns the machine off after a while without visits. */
const SLEEPY_HOSTS: { suffix: string; name: string; minutes: number; quota: string }[] = [
  { suffix: ".onrender.com", name: "Render", minutes: 15, quota: "as 750 horas grátis do mês" },
  { suffix: ".herokuapp.com", name: "Heroku", minutes: 30, quota: "as horas do plano Eco" },
];

/**
 * An address on a host whose free plan sleeps (Render, Heroku Eco): checking it every few minutes wakes
 * the machine every time, so it never sleeps and burns the free hours. null = not one of those.
 */
export function sleepyHost(url: string): { name: string; minutes: number; quota: string } | null {
  let host: string;
  try {
    host = new URL(url.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
  return SLEEPY_HOSTS.find((h) => host.endsWith(h.suffix)) ?? null;
}
