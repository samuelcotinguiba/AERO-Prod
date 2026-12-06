import "server-only";
import { cookies } from "next/headers";
import { isDemo } from "./access";

export interface SiteReport {
  site: { id: string; name: string };
  month: string;
  label: string;
  partial: boolean;
  until: string;
  prev: string;
  next: string | null;
  uptime: { overall: { pct: number | null; downMinutes: number; hoursWithData: number }; endpoints: { name: string; pct: number | null; down: string }[] } | null;
  incidents: {
    total: number;
    critical: number;
    warning: number;
    info: number;
    open: number;
    mttr: string | null;
    longest: string | null;
    list: { id: string; shortId: string; title: string; severity: "info" | "warning" | "critical"; openedAt: string; duration: string | null }[];
  } | null;
  cards: { created: number; completed: number; overdue: number } | null;
  maintenance: { windows: number; hours: number } | null;
}

/** GET /api/sites/:id/report with the person's cookies. null in demo mode or on error. */
export async function getReport(siteId: string, month?: string): Promise<SiteReport | { error: string } | null> {
  if (isDemo()) return null;
  try {
    const qs = month ? `?month=${encodeURIComponent(month)}` : "";
    const res = await fetch(`${process.env.API_URL ?? "http://localhost:4000"}/api/sites/${siteId}/report${qs}`, { headers: { cookie: (await cookies()).toString() }, cache: "no-store" });
    if (res.status === 400) return { error: ((await res.json()) as { message?: string }).message ?? "Mês inválido." };
    if (!res.ok) return null;
    return (await res.json()) as SiteReport;
  } catch {
    return null;
  }
}

type Compare = { cur: number | null; prev: number | null; change: number | null };

/** GET /api/me/report: every site the person sees, side by side, with the previous month. */
export interface GeneralReport {
  month: string;
  label: string;
  prevLabel: string;
  partial: boolean;
  until: string;
  prev: string;
  next: string | null;
  empty?: true;
  summary: {
    sites: number;
    uptime: (Compare & { downtime: string | null }) | null;
    incidents: (Compare & { critical: number; open: number }) | null;
    mttr: (Compare & { text: string | null }) | null;
    cardsDone: Compare | null;
  };
  sites: {
    id: string;
    name: string;
    uptimePct: number | null;
    downtime: string | null;
    incidents: number | null;
    critical: number | null;
    mttr: string | null;
    prevIncidents: number | null;
    cardsDone: number | null;
    cardsCreated: number | null;
    maintenanceHours: number | null;
    requests: number | null;
    allowed: { uptime: boolean; incidents: boolean; board: boolean };
  }[];
  traffic: {
    requests: Compare;
    byProvider: ({ name: string } & Compare)[];
    peak: { at: string; requests: number } | null;
    latency: { avgMs: Compare; worstP95Ms: number | null } | null;
  } | null;
  costs: {
    cloud: ({ name: string; provider: string; forecast: number | null; currency: string; approx: boolean; services: { name: string; amount: number }[] } & Compare)[];
    cloudAllowed: boolean;
    claude: Compare & { diagnoses: number; auto: number; byModel: { model: string; cost: number }[] };
  };
  providers: {
    integrations: { id: string; name: string; provider: string; status: "healthy" | "sleeping" | "degraded" | "down" | "unknown"; failing: boolean; lastError: string | null; sync: { ok: number; failed: number } | null; resources: number }[];
    resources: { total: number; new: string[]; missing: string[]; removed: string[] };
    unstable: { id: string; name: string; provider: string; down: number; degraded: number; sleeping: number }[];
  };
}

export async function getGeneralReport(month?: string): Promise<GeneralReport | { error: string } | null> {
  if (isDemo()) return null;
  try {
    const qs = month ? `?month=${encodeURIComponent(month)}` : "";
    const res = await fetch(`${process.env.API_URL ?? "http://localhost:4000"}/api/me/report${qs}`, { headers: { cookie: (await cookies()).toString() }, cache: "no-store" });
    if (res.status === 400) return { error: ((await res.json()) as { message?: string }).message ?? "Mês inválido." };
    if (!res.ok) return null;
    return (await res.json()) as GeneralReport;
  } catch {
    return null;
  }
}
