import "server-only";
import { ROLES } from "@aero/permissions";
import type { SiteAlert } from "@/components/site-switcher";
import type { SiteAccess } from "./access";
import { mockFor } from "./mock";
import { uptimeProvider, type SiteUptime } from "./uptime";

/**
 * Does this site need a look? Critical (provider down / critical incident) wins and shows only
 * critical items; otherwise attention (degraded / warning incident); otherwise nothing.
 */
export function siteAlert(site: SiteAccess, uptime?: SiteUptime[] | null): SiteAlert | null {
  const { providers: sample, incidents: allIncidents } = mockFor([site], { realUptime: !!uptime });
  const real = uptimeProvider(uptime?.find((u) => u.siteId === site.siteId)?.endpoints ?? [], site.siteId);
  const allProviders = real ? [...sample, real] : sample;
  const provs = allProviders.filter((p) => p.siteId === site.siteId);
  const incs = site.permissions.includes("incidents.view") ? allIncidents.filter((i) => i.siteId === site.siteId && i.status !== "resolved") : [];
  const collect = (provStatus: "down" | "degraded", sev: "critical" | "warning", verb: string) => {
    const fromProviders = provs.filter((p) => p.status === provStatus);
    const covered = new Set(fromProviders.map((p) => p.name));
    return [...fromProviders.map((p) => (p.id === "http" ? `Uptime: ${p.headline}` : `${p.name} ${verb}`)), ...incs.filter((i) => i.severity === sev && !covered.has(i.provider)).map((i) => i.title)];
  };
  const critical = collect("down", "critical", "fora do ar");
  if (critical.length) return { level: "critical", items: critical };
  const warning = collect("degraded", "warning", "em atenção");
  return warning.length ? { level: "warning", items: warning } : null;
}


/** "seu", "operador", "desenvolvedor" or "acesso personalizado" — for the site switcher hint. */
export function roleLabel(s: SiteAccess): string {
  if (s.isOrgOwner) return "seu";
  const exact = Object.values(ROLES).find((r) => r.permissions.length === s.permissions.length && r.permissions.every((p) => s.permissions.includes(p)));
  return (exact?.label ?? "acesso personalizado").toLowerCase();
}
