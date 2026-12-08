/**
 * Who hears about what. Pure functions — the worker feeds them rows from the database.
 *
 * Rule of thumb: a person is notified about an incident only if
 *   1. the incident's resource belongs to a site they can access,
 *   2. they hold `notifications.receive` on that site,
 *   3. their preference for that site has push on and the incident is at least their minimum severity.
 * If a resource belongs to several sites, the person is notified once.
 */
import { can, type Actor, type SiteMembership } from "@aero/permissions";

export type Severity = "info" | "warning" | "critical";
export type Digest = "off" | "daily" | "weekly";

const RANK: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };

export interface NotificationPref {
  push: boolean;
  minSeverity: Severity;
  emailDigest: Digest;
}

/** Defaults when a person never touched their preferences for a site. */
export const DEFAULT_PREF: NotificationPref = { push: true, minSeverity: "warning", emailDigest: "weekly" };

export interface Person {
  userId: string;
  /** Org owners of the site's organization (see everything, no membership row needed). */
  ownsOrgOf: ReadonlySet<string>;
  memberships: Readonly<Record<string, SiteMembership>>;
  prefs: Readonly<Record<string, NotificationPref>>;
}

export interface IncidentEvent {
  severity: Severity;
  /** Sites containing the incident's resource, each with its organization. */
  sites: readonly { siteId: string; organizationId: string }[];
}

function actorFor(p: Person, site: { siteId: string; organizationId: string }): Actor {
  return { isOrgOwner: p.ownsOrgOf.has(site.organizationId), sites: p.memberships };
}

export function shouldPush(p: Person, incident: IncidentEvent): boolean {
  return incident.sites.some((site) => {
    if (!can(actorFor(p, site), site.siteId, "notifications.receive")) return false;
    const pref = p.prefs[site.siteId] ?? DEFAULT_PREF;
    return pref.push && RANK[incident.severity] >= RANK[pref.minSeverity];
  });
}

export function pushRecipients(people: readonly Person[], incident: IncidentEvent): string[] {
  return people.filter((p) => shouldPush(p, incident)).map((p) => p.userId);
}

/**
 * "Claude sugere" (Parte 6c): only people who may approve actions on that site (claude.approve) and still
 * hear notifications from it, with push on. Severity preferences don't filter it: it is a question to them.
 */
export function approvalRecipients(people: readonly Person[], site: { siteId: string; organizationId: string }): string[] {
  return people
    .filter((p) => {
      const actor = actorFor(p, site);
      if (!can(actor, site.siteId, "claude.approve") || !can(actor, site.siteId, "notifications.receive")) return false;
      return (p.prefs[site.siteId] ?? DEFAULT_PREF).push;
    })
    .map((p) => p.userId);
}

/* ───────────── e-mail digest ───────────── */

export interface SiteStats {
  siteId: string;
  organizationId: string;
  name: string;
  uptime: number; // %
  incidentsOpened: number;
  incidentsResolved: number;
  worst?: { title: string; severity: Severity };
  cost?: { amountUsd: number; budgetUsd?: number };
}

export interface DigestEmail {
  subject: string;
  text: string;
  siteCount: number;
}

const fmtPct = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtUsd = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "USD" });

/**
 * Builds one e-mail for one person and one frequency. Sites are included only if the person
 * can see them and chose that frequency; cost lines only with `costs.view`. Null = nothing to send.
 */
export function buildDigest(p: Person & { name: string }, frequency: Exclude<Digest, "off">, stats: readonly SiteStats[]): DigestEmail | null {
  const sections: string[] = [];
  for (const s of stats) {
    const actor = actorFor(p, s);
    if (!can(actor, s.siteId, "site.view")) continue;
    if ((p.prefs[s.siteId] ?? DEFAULT_PREF).emailDigest !== frequency) continue;
    const lines = [`■ ${s.name}`, `  uptime ${fmtPct(s.uptime)}% · ${s.incidentsOpened} incidente(s) aberto(s), ${s.incidentsResolved} resolvido(s)`];
    if (s.worst) lines.push(`  mais grave: ${s.worst.title} (${s.worst.severity === "critical" ? "crítico" : s.worst.severity === "warning" ? "atenção" : "info"})`);
    if (s.cost && can(actor, s.siteId, "costs.view")) {
      const pct = s.cost.budgetUsd ? ` · ${Math.round((s.cost.amountUsd / s.cost.budgetUsd) * 100)}% do orçamento` : "";
      lines.push(`  custo no período: ${fmtUsd(s.cost.amountUsd)}${pct}`);
    }
    sections.push(lines.join("\n"));
  }
  if (!sections.length) return null;
  const period = frequency === "daily" ? "de hoje" : "da semana";
  return {
    siteCount: sections.length,
    subject: `Aero · resumo ${period} (${sections.length} ${sections.length === 1 ? "site" : "sites"})`,
    text: `Olá, ${p.name}.\n\nResumo ${period}:\n\n${sections.join("\n\n")}\n\nPara mudar a frequência deste e-mail: Conta → Notificações.`,
  };
}
