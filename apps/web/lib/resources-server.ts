import "server-only";
import { cookies } from "next/headers";
import { isDemo } from "./access";
import type { ChartData } from "@/components/incidents/incident-chart";

export type Health = "healthy" | "sleeping" | "degraded" | "down" | "unknown";

export interface ResourceRow {
  id: string;
  name: string;
  kind: string;
  kindLabel: string;
  provider: string;
  region: string | null;
  status: Health;
  missing: boolean;
  detail: string;
  sites: { id: string; name: string }[];
  openIncidents: number;
  lastSeenAt: string;
}

export interface ResourceDetail extends Omit<ResourceRow, "openIncidents"> {
  integration: string;
  lastCheckAt: string | null;
  facts: { label: string; value: string }[];
  links: { label: string; href: string }[];
  charts: ChartData[];
  incidents: { id: string; shortId: string; title: string; severity: "info" | "warning" | "critical"; status: "open" | "acknowledged" | "resolved"; openedAt: string; duration: string }[] | null;
  events: { ts: string; text: string }[];
  manageHref: string | null;
}

const api = () => process.env.API_URL ?? "http://localhost:4000";

async function get<T>(path: string): Promise<T | null> {
  if (isDemo()) return null;
  try {
    const res = await fetch(`${api()}${path}`, { headers: { cookie: (await cookies()).toString() }, cache: "no-store" });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Resources of the sites the person sees (one site with `site`); null in demo mode or if the API is down. */
export async function getResources(site?: string): Promise<ResourceRow[] | null> {
  const r = await get<{ resources: ResourceRow[] }>(`/api/me/resources${site ? `?site=${site}` : ""}`);
  return r?.resources ?? null;
}

/** One resource's page; null when it doesn't exist or the person can't see it. */
export async function getResource(id: string): Promise<ResourceDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return get<ResourceDetail>(`/api/me/resources/${id}`);
}
