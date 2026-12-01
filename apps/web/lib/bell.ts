import type { Incident } from "./mock";

const SEV = { critical: 0, warning: 1, info: 2 } as const;
const STATE = { open: 0, acknowledged: 1, resolved: 2 } as const;

/** The bell's list: up to `max` incidents, most urgent first (open → seen → resolved; then critical first). */
export function bellItems(list: readonly Incident[], max = 4): Incident[] {
  return [...list].sort((a, b) => STATE[a.status] - STATE[b.status] || SEV[a.severity] - SEV[b.severity]).slice(0, max);
}

/** One row of GET /api/me/incidents, as the bell needs it. */
export interface ApiIncidentRow {
  id: string;
  shortId: string;
  siteId: string;
  site: string;
  title: string;
  severity: Incident["severity"];
  status: Incident["status"];
  resource: string;
  provider: string;
  openedAt: string;
  resolvedAt: string | null;
}

function minutes(fromIso: string, toIso: string | null, now: number): string {
  const min = Math.max(0, Math.round(((toIso ? new Date(toIso).getTime() : now) - new Date(fromIso).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}

/** API rows → the bell's items (same wording as the overview: "durou 12 min" or just the time open). */
export function fromApi(rows: readonly ApiIncidentRow[], now = Date.now()): Incident[] {
  return rows.map((i) => ({
    id: i.shortId,
    siteId: i.siteId,
    site: i.site,
    title: i.title,
    detail: "",
    provider: i.provider,
    resource: i.resource,
    severity: i.severity,
    status: i.status,
    startedAt: i.openedAt,
    duration: i.resolvedAt ? `durou ${minutes(i.openedAt, i.resolvedAt, now)}` : minutes(i.openedAt, null, now),
    href: `/incidentes/${i.id}`,
  }));
}
