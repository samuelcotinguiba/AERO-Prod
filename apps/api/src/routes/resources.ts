/**
 * Everything Aero watches, for people:
 *  - GET /api/me/resources      resources linked to the sites the person sees (cloud + uptime),
 *                               problems first; filter by site;
 *  - GET /api/me/resources/:id  one resource: facts, last 24 h charts, its incidents and state changes.
 * A resource is visible only through a site the person can see; numbers need metrics.view and
 * incidents need incidents.view on one of its sites (checked here, the screen only hides).
 */
import { and, desc, eq, gte, inArray, lte, ne, asc, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { STATUS_RANK, type HealthStatus } from "@aero/connectors";
import type { Auth } from "../auth";
import { kindLabel, resourceDetail, resourceStats } from "../cloud-view";
import { durationPt, metricFor, resourceFacts, thin, type MetricSpec } from "../incident-view";
import { memo } from "../memo";
import { sessionHelpers } from "../session";
import { shortId } from "./incidents";
import { accessFor, type SiteAccess } from "./me";

const { resources, integrations, siteResources, sites, incidents, metrics, events } = schema;

const listQuery = z.object({ site: z.string().uuid().optional() });

/** Charts on a resource page: the key metric, plus availability for HTTP endpoints. */
export function resourceCharts(kind: string): MetricSpec[] {
  const key = metricFor(null, kind);
  const up = kind === "http.endpoint" ? metricFor(null, kind, "down") : null;
  return [up, key].filter((x): x is MetricSpec => !!x);
}

export function registerResourceRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  /* ───────────── list ───────────── */
  app.get("/api/me/resources", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const q = listQuery.safeParse(request.query);
    if (!q.success) return reply.status(400).send({ error: "INVALID" });
    const access = (await accessFor(db, u.id)).filter((a) => !q.data.site || a.siteId === q.data.site);
    if (!access.length) return { resources: [] };
    const bySite = new Map(access.map((a) => [a.siteId, a]));

    const rows = await db
      .select({ r: resources, provider: integrations.provider, siteId: siteResources.siteId, site: sites.name })
      .from(siteResources)
      .innerJoin(resources, eq(resources.id, siteResources.resourceId))
      .innerJoin(integrations, eq(integrations.id, resources.integrationId))
      .innerJoin(sites, eq(sites.id, siteResources.siteId))
      .where(inArray(siteResources.siteId, [...bySite.keys()]));

    // One entry per resource, with every visible site it belongs to.
    const merged = new Map<string, { r: (typeof rows)[number]["r"]; provider: string; sites: { id: string; name: string }[]; perms: SiteAccess[] }>();
    for (const row of rows) {
      const m = merged.get(row.r.id) ?? { r: row.r, provider: row.provider, sites: [], perms: [] };
      m.sites.push({ id: row.siteId, name: row.site });
      m.perms.push(bySite.get(row.siteId)!);
      merged.set(row.r.id, m);
    }
    const list = [...merged.values()];
    const can = (m: (typeof list)[number], p: string) => m.perms.some((a) => a.permissions.includes(p as never));
    const numberIds = list.filter((m) => can(m, "metrics.view")).map((m) => m.r.id);
    const incidentIds = list.filter((m) => can(m, "incidents.view")).map((m) => m.r.id);

    const [stats, open] = await Promise.all([
      memo(`resstats:${[...numberIds].sort().join(",")}`, 60_000, () => resourceStats(db, numberIds)),
      incidentIds.length
        ? db
            .select({ id: incidents.resourceId, n: sql<number>`count(*)::int` })
            .from(incidents)
            .where(and(inArray(incidents.resourceId, incidentIds), ne(incidents.status, "resolved"), inArray(incidents.siteId, [...bySite.keys()])))
            .groupBy(incidents.resourceId)
        : Promise.resolve([]),
    ]);
    const openBy = new Map(open.map((o) => [o.id, o.n]));

    return {
      resources: list
        .map((m) => {
          const withNumbers = can(m, "metrics.view");
          const meta = (m.r.meta ?? {}) as { missingSince?: string };
          return {
            id: m.r.id,
            name: m.r.name,
            kind: m.r.kind,
            kindLabel: kindLabel(m.r.kind),
            provider: m.provider,
            region: m.r.region,
            status: m.r.status as HealthStatus,
            missing: !!meta.missingSince,
            detail: resourceDetail(m.r, stats.get(m.r.id), withNumbers),
            sites: m.sites.sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
            openIncidents: openBy.get(m.r.id) ?? 0,
            lastSeenAt: m.r.lastSeenAt.toISOString(),
          };
        })
        // Problems first (down, degraded…), then by name.
        .sort((a, b) => STATUS_RANK[b.status] - STATUS_RANK[a.status] || b.openIncidents - a.openIncidents || a.name.localeCompare(b.name, "pt-BR")),
    };
  });

  /* ───────────── detail ───────────── */
  app.get<{ Params: { id: string } }>("/api/me/resources/:id", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    if (!z.string().uuid().safeParse(request.params.id).success) return reply.status(404).send({ error: "NOT_FOUND" });
    const [access, [row], links] = await Promise.all([
      accessFor(db, u.id),
      db
        .select({ r: resources, provider: integrations.provider, integration: integrations.name, integrationSite: integrations.siteId })
        .from(resources)
        .innerJoin(integrations, eq(integrations.id, resources.integrationId))
        .where(eq(resources.id, request.params.id)),
      db.select({ siteId: siteResources.siteId, name: sites.name }).from(siteResources).innerJoin(sites, eq(sites.id, siteResources.siteId)).where(eq(siteResources.resourceId, request.params.id)),
    ]);
    // Visible only through a site the person sees (no leaking which ids exist).
    const mine = links.filter((l) => access.some((a) => a.siteId === l.siteId));
    if (!row || !mine.length) return reply.status(404).send({ error: "NOT_FOUND" });
    const perms = access.filter((a) => mine.some((l) => l.siteId === a.siteId));
    const can = (p: string) => perms.some((a) => a.permissions.includes(p as never));
    const withNumbers = can("metrics.view");
    const incidentSites = perms.filter((a) => a.permissions.includes("incidents.view")).map((a) => a.siteId);

    const now = new Date();
    const win = { start: new Date(now.getTime() - 24 * 3600_000), end: now };
    const specs = resourceCharts(row.r.kind);
    const [samples, incs, evs] = await Promise.all([
      withNumbers && specs.length
        ? db
            .select({ name: metrics.name, ts: metrics.ts, value: metrics.value })
            .from(metrics)
            .where(and(eq(metrics.resourceId, row.r.id), inArray(metrics.name, specs.map((s) => s.name)), gte(metrics.ts, win.start), lte(metrics.ts, win.end)))
            .orderBy(asc(metrics.ts))
            .limit(10_000)
        : Promise.resolve([]),
      incidentSites.length
        ? db
            .select({ id: incidents.id, title: incidents.title, severity: incidents.severity, status: incidents.status, openedAt: incidents.openedAt, resolvedAt: incidents.resolvedAt })
            .from(incidents)
            .where(and(eq(incidents.resourceId, row.r.id), inArray(incidents.siteId, incidentSites), gte(incidents.openedAt, new Date(now.getTime() - 30 * 86_400_000))))
            .orderBy(sql`${incidents.status} = 'resolved'`, desc(incidents.openedAt))
            .limit(20)
        : Promise.resolve([]),
      db
        .select({ ts: events.ts, summary: events.summary })
        .from(events)
        .where(and(eq(events.resourceId, row.r.id), gte(events.ts, new Date(now.getTime() - 7 * 86_400_000))))
        .orderBy(desc(events.ts))
        .limit(20),
    ]);

    const { facts, links: outLinks } = resourceFacts(row.r.kind, row.r.region, row.r.meta as Record<string, unknown> | null);
    const stats = withNumbers ? (await resourceStats(db, [row.r.id])).get(row.r.id) : undefined;
    const manageSite = perms.find((a) => a.permissions.includes("integrations.manage") && (a.isOrgOwner || a.siteId === row.integrationSite));
    return {
      id: row.r.id,
      name: row.r.name,
      kind: row.r.kind,
      kindLabel: kindLabel(row.r.kind),
      provider: row.provider,
      integration: row.integration,
      region: row.r.region,
      status: row.r.status as HealthStatus,
      missing: !!(row.r.meta as { missingSince?: string } | null)?.missingSince,
      detail: resourceDetail(row.r, stats, withNumbers),
      lastSeenAt: row.r.lastSeenAt.toISOString(),
      lastCheckAt: row.r.lastCheckAt?.toISOString() ?? null,
      sites: mine.map((l) => ({ id: l.siteId, name: l.name })),
      facts,
      links: outLinks,
      charts: specs.map((s) => ({
        metric: s.name,
        label: s.label,
        unit: s.unit,
        threshold: null,
        start: win.start.toISOString(),
        end: win.end.toISOString(),
        hidden: !withNumbers,
        points: thin(
          samples.filter((p) => p.name === s.name),
          win,
          s.mode,
        ).map((p) => ({ ts: p.ts.toISOString(), value: Math.round(p.value * (s.scale ?? 1) * 10) / 10 })),
      })),
      incidents: incidentSites.length
        ? incs.map((i) => ({
            id: i.id,
            shortId: shortId(i.id),
            title: i.title,
            severity: i.severity,
            status: i.status,
            openedAt: i.openedAt.toISOString(),
            duration: durationPt(i.openedAt.getTime(), (i.resolvedAt ?? now).getTime()),
          }))
        : null,
      events: evs.map((e) => ({ ts: e.ts.toISOString(), text: e.summary })),
      manageHref: manageSite ? `/integracoes?site=${manageSite.siteId}` : null,
    };
  });
}
