/**
 * Who may see what (shared by the worker's diagnosis loop and the API's /api/mcp endpoint):
 *  - `scopeFor`: the sites of one organization where a person may ask Claude, and where numbers/costs show;
 *  - `actionOptions`: the actions Claude may propose for an incident of a site right now (Parte 6c).
 * Both read permissions at call time, so revoking access takes effect on the next call.
 */
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { actionsFor } from "@aero/connectors/actions/catalog";
import type { HealthStatus } from "@aero/connectors";
import { schema, type Db } from "@aero/db";
import { ALL_PERMISSIONS, effectivePermissions, type Permission, type Role } from "@aero/permissions";
import type { ActionOption } from "./actions";
import type { Scope } from "./tools";

const { sites, siteMembers, member, resources, integrations, siteResources, organization } = schema;

/** Sites of this organization where the person has claude.ask, and which of them also allow metrics and costs. */
export async function scopeFor(db: Db, userId: string, organizationId: string, now = new Date()): Promise<Scope> {
  const [[owner], orgSites, memberships] = await Promise.all([
    db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, userId), eq(member.organizationId, organizationId), eq(member.role, "owner"))),
    db.select({ id: sites.id }).from(sites).where(eq(sites.organizationId, organizationId)),
    db
      .select({ siteId: siteMembers.siteId, role: siteMembers.role, grants: siteMembers.grants, revokes: siteMembers.revokes })
      .from(siteMembers)
      .innerJoin(sites, eq(sites.id, siteMembers.siteId))
      .where(and(eq(siteMembers.userId, userId), eq(sites.organizationId, organizationId))),
  ]);
  const perms = new Map<string, Set<Permission>>();
  if (owner) for (const s of orgSites) perms.set(s.id, new Set<Permission>(["claude.ask", "metrics.view", "costs.view"]));
  else for (const m of memberships) perms.set(m.siteId, effectivePermissions({ role: m.role as Role, grants: m.grants as Permission[], revokes: m.revokes as Permission[] }));
  const siteIds = [...perms].filter(([, p]) => p.has("claude.ask")).map(([id]) => id);
  return {
    organizationIds: [organizationId],
    siteIds,
    metricSiteIds: siteIds.filter((id) => perms.get(id)!.has("metrics.view")),
    costSiteIds: siteIds.filter((id) => perms.get(id)!.has("costs.view")),
    now,
  };
}

/** One site an MCP token can read, with the person's permissions on it. */
export interface McpSite {
  id: string;
  name: string;
  slug: string;
  url: string | null;
  organizationId: string;
  organizationName: string;
  isOrgOwner: boolean;
  permissions: readonly Permission[];
}

/** The scope of an MCP token: every site the person may ask Claude about, across organizations. */
export interface McpScope extends Scope {
  userId: string;
  sites: readonly McpSite[];
}

/**
 * Sites a person sees in any organization (owned orgs: every site, all permissions; elsewhere: their site
 * memberships), in one round trip. Same rule as the API's accessFor, without its cache: a token call must see
 * a removal at once.
 */
export async function sitesOfUser(db: Db, userId: string): Promise<McpSite[]> {
  const owned = db
    .select({ id: member.organizationId })
    .from(member)
    .where(and(eq(member.userId, userId), eq(member.role, "owner")));
  const rows = await db
    .select({ s: sites, m: siteMembers, orgName: organization.name, isOrgOwner: sql<boolean>`${sites.organizationId} in (${owned})` })
    .from(sites)
    .innerJoin(organization, eq(organization.id, sites.organizationId))
    .leftJoin(siteMembers, and(eq(siteMembers.siteId, sites.id), eq(siteMembers.userId, userId)))
    .where(or(inArray(sites.organizationId, owned), isNotNull(siteMembers.id)));
  return rows
    .map(({ s, m, orgName, isOrgOwner }) => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      url: s.url,
      organizationId: s.organizationId,
      organizationName: orgName,
      isOrgOwner: !!isOrgOwner,
      permissions: isOrgOwner ? [...ALL_PERMISSIONS] : m ? [...effectivePermissions({ role: m.role as Role, grants: m.grants as Permission[], revokes: m.revokes as Permission[] })] : [],
    }))
    .filter((a) => a.permissions.includes("site.view"))
    .sort((a, b) => a.organizationName.localeCompare(b.organizationName, "pt-BR") || a.name.localeCompare(b.name, "pt-BR"));
}

/**
 * What an MCP token may read now: the sites where its person has claude.ask, in the organizations the token
 * allows (null = all of them, including ones shared later).
 */
export function mcpScopeOf(userId: string, all: readonly McpSite[], organizationIds: readonly string[] | null, now = new Date()): McpScope {
  const list = all.filter((s) => s.permissions.includes("claude.ask") && (!organizationIds || organizationIds.includes(s.organizationId)));
  const ids = (p: Permission) => list.filter((s) => s.permissions.includes(p)).map((s) => s.id);
  return {
    userId,
    sites: list,
    organizationIds: [...new Set(list.map((s) => s.organizationId))],
    siteIds: list.map((s) => s.id),
    metricSiteIds: ids("metrics.view"),
    costSiteIds: ids("costs.view"),
    now,
  };
}

export interface OptionRow extends ActionOption {
  integrationId: string;
}

/** What Claude may propose for an incident of this site, right now. */
export async function actionOptions(db: Db, siteId: string): Promise<OptionRow[]> {
  const rows = await db
    .select({ id: resources.id, name: resources.name, kind: resources.kind, status: resources.status, meta: resources.meta, integrationId: integrations.id, provider: integrations.provider, integMeta: integrations.meta })
    .from(siteResources)
    .innerJoin(resources, eq(resources.id, siteResources.resourceId))
    .innerJoin(integrations, eq(integrations.id, resources.integrationId))
    .where(and(eq(siteResources.siteId, siteId), isNotNull(integrations.actionCredentials)));
  return rows.flatMap((r) => {
    if ((r.meta as { missingSince?: string } | null)?.missingSince) return [];
    const allowed = ((r.integMeta ?? {}) as { allowedActions?: string[] }).allowedActions ?? [];
    return actionsFor({ provider: r.provider, kind: r.kind, status: r.status as HealthStatus }, allowed).map((a) => ({
      actionId: a.id,
      resourceId: r.id,
      resourceName: r.name,
      label: a.label,
      effect: a.effect,
      integrationId: r.integrationId,
    }));
  });
}

