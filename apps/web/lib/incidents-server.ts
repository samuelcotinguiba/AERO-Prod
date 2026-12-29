import "server-only";
import { cookies } from "next/headers";
import { isDemo } from "./access";
import type { Incident } from "./mock";

interface ApiIncident {
  id: string;
  shortId: string;
  siteId: string;
  site: string;
  title: string;
  detail: string;
  severity: Incident["severity"];
  status: Incident["status"];
  resource: string;
  provider: string;
  openedAt: string;
  resolvedAt: string | null;
  hasDiagnosis: boolean;
}

export const PROVIDER_NAME: Record<string, string> = { aws: "AWS", cloudflare: "Cloudflare", supabase: "Supabase", http: "Uptime HTTP", render: "Render", oracle: "Oracle Cloud", azure: "Azure", "mongodb-atlas": "MongoDB Atlas" };

export function duration(fromIso: string, toIso: string | null, now = Date.now()): string {
  const min = Math.max(0, Math.round(((toIso ? new Date(toIso).getTime() : now) - new Date(fromIso).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}

const api = () => process.env.API_URL ?? "http://localhost:4000";
const cookieHeader = async () => ({ cookie: (await cookies()).toString() });

/** "21:12" today, "29/11 21:12" before. */
function startedAt(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const tz = "America/Sao_Paulo";
  const day = (x: Date) => x.toLocaleDateString("pt-BR", { timeZone: tz });
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: tz });
  return day(d) === day(now) ? time : `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: tz })} ${time}`;
}

export interface IncidentFilter {
  status?: "live" | "open" | "resolved" | "all";
  days?: number;
  site?: string;
}

/** Real incidents for the sites the person can see; null in demo mode or if the API is down. Default: open + last 24 h. */
export async function getIncidents(filter: IncidentFilter = {}): Promise<Incident[] | null> {
  if (isDemo()) return null;
  const qs = new URLSearchParams({ status: filter.status ?? "live", days: String(filter.days ?? 1), ...(filter.site ? { site: filter.site } : {}) });
  try {
    const res = await fetch(`${api()}/api/me/incidents?${qs}`, { headers: await cookieHeader(), cache: "no-store" });
    if (!res.ok) return null;
    const { incidents } = (await res.json()) as { incidents: ApiIncident[] };
    return incidents.map((i) => ({
      id: i.shortId,
      siteId: i.siteId,
      site: i.site,
      title: i.title,
      detail: i.detail,
      provider: PROVIDER_NAME[i.provider] ?? i.provider,
      resource: i.resource,
      severity: i.severity,
      status: i.status,
      startedAt: startedAt(i.openedAt),
      duration: i.resolvedAt ? `durou ${duration(i.openedAt, i.resolvedAt)}` : duration(i.openedAt, null),
      hasDiagnosis: i.hasDiagnosis,
      href: `/incidentes/${i.id}`,
    }));
  } catch {
    return null;
  }
}

/** Claude's diagnosis as the API returns it (apps/api/src/routes/diagnosis.ts). */
export interface IncidentDiagnosis {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  /** auto = the worker asked for it when the critical incident opened (Parte 6b); mcp = made in Claude Code on the subscription. */
  kind: "manual" | "auto" | "mcp";
  result: {
    summary: string;
    probableCause: string;
    confidence: "low" | "medium" | "high";
    confidenceLowered: boolean;
    evidence: { kind: "metric" | "event" | "doc"; ref: string; note: string; verified: boolean | null }[];
    steps: string[];
    sources: { url: string; verified: boolean }[];
    unknowns: string[];
    searches: number;
    /** Set when an automatic diagnosis reused a recent answer to the same problem (no new cost). */
    reusedFrom?: { incidentId: string; at: string };
  } | null;
  error: string | null;
  model: string | null;
  requestedBy: string;
  mine: boolean;
  costUsd: number | null;
  createdAt: string;
  finishedAt: string | null;
}

/** An action Claude proposed (apps/api/src/routes/actions.ts actionOut). */
export interface IncidentAction {
  id: string;
  actionId: string;
  label: string;
  effect: string;
  provider: string | null;
  resource: string;
  rationale: string;
  status: "proposed" | "approved" | "rejected" | "running" | "succeeded" | "failed" | "expired";
  statusLabel: string;
  message: string | null;
  error: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  expiresAt: string | null;
  open: boolean;
}

export interface IncidentDetail {
  id: string;
  shortId: string;
  title: string;
  detail: string;
  severity: Incident["severity"];
  status: Incident["status"];
  openedAt: string;
  resolvedAt: string | null;
  duration: string;
  site: { id: string; name: string };
  rule: { name: string; sentence: string; severity: Incident["severity"]; enabled: boolean } | null;
  resource: {
    id: string;
    name: string;
    provider: string;
    status: "healthy" | "sleeping" | "degraded" | "down" | "unknown";
    facts: { label: string; value: string }[];
    links: { label: string; href: string }[];
  } | null;
  chart: {
    metric: string;
    label: string;
    unit: string;
    threshold: number | null;
    start: string;
    end: string;
    hidden: boolean;
    points: { ts: string; value: number }[];
  } | null;
  timeline: { ts: string; kind: "opened" | "acknowledged" | "resolved" | "reopened" | "card" | "state"; text: string }[];
  repeats: { id: string; openedAt: string; duration: string | null }[];
  card: { id: string; key: string; title: string; column: string; done: boolean } | null;
  diagnosis: IncidentDiagnosis | null;
  actions: IncidentAction[];
  can: { manage: boolean; comment: boolean; ask: boolean; approve: boolean; history: boolean };
  meId: string;
  /** How this person uses Claude: null = not chosen yet. */
  claude: { mode: "subscription" | "api" | "both" | null; hasKey: boolean };
}

/** One incident's page data; null when it doesn't exist or the person can't see it. */
export async function getIncident(id: string): Promise<IncidentDetail | null> {
  if (isDemo() || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  try {
    const res = await fetch(`${api()}/api/me/incidents/${id}`, { headers: await cookieHeader(), cache: "no-store" });
    return res.ok ? ((await res.json()) as IncidentDetail) : null;
  } catch {
    return null;
  }
}

/** Maintenance windows active now on the sites the person sees (overview: "Loja X em manutenção até 23:00"). */
export async function getActiveMaintenance(): Promise<{ siteId: string; site: string; endsAt: string; reason: string | null }[]> {
  if (isDemo()) return [];
  try {
    const res = await fetch(`${api()}/api/me/maintenance`, { headers: await cookieHeader(), cache: "no-store" });
    if (!res.ok) return [];
    return ((await res.json()) as { active: { siteId: string; site: string; endsAt: string; reason: string | null }[] }).active;
  } catch {
    return [];
  }
}
