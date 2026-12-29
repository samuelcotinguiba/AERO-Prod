/**
 * The overview's real data (no samples):
 *  - GET /api/me/traffic?range=24h|7d|30d&site=   requests (Render, Supabase, Cloudflare, AWS) + uptime latency p95;
 *  - GET /api/me/search?q=                         sites, cards, incidents and resources the person can see;
 *  - GET /api/me/summary                           account name, counts and the collector's last real run (sidebar).
 * Every list is cut by the person's permissions on the server (metrics.view, board.view, incidents.view).
 */
import { and, desc, eq, gte, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import type { Auth } from "../auth";
import { kindLabel } from "../cloud-view";
import { LATENCY_METRIC, RANGE_SPEC, REQUEST_METRICS, UP_METRIC, TRAFFIC_RANGES, bucketStarts, buildTraffic, likePattern, parseCardCode } from "../overview-view";
import { sessionHelpers } from "../session";
import { shortId } from "./incidents";
import { accessFor } from "./me";

const { siteResources, resources, integrations, metrics, metricsHourly, boards, cards, incidents, member, organization } = schema;

const PROVIDER_LABEL: Record<string, string> = { render: "Render", supabase: "Supabase", cloudflare: "Cloudflare", aws: "AWS", oracle: "Oracle Cloud", azure: "Azure", "mongodb-atlas": "MongoDB Atlas", http: "Uptime HTTP" };

/** Providers whose metrics include requests (Uptime HTTP gives latency, not requests). */
const REQUEST_PROVIDERS = new Set(["render", "supabase", "cloudflare", "aws", "azure"]);

const trafficQuery = z.object({ range: z.enum(TRAFFIC_RANGES).default("24h"), site: z.string().uuid().optional() });
const searchQuery = z.object({ q: z.string().trim().min(2).max(80) });

export function registerOverviewRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  app.get("/api/me/traffic", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const q = trafficQuery.safeParse(request.query);
    if (!q.success) return reply.status(400).send({ error: "INVALID" });
    const now = new Date();
    const sites = (await accessFor(db, u.id)).filter((a) => a.permissions.includes("metrics.view") && (!q.data.site || a.siteId === q.data.site));
    const empty = { range: q.data.range, sources: [] as string[], available: [] as string[], endpoints: 0, slowMs: null as number | null, points: buildTraffic([], q.data.range, now) };
    if (!sites.length) return empty;

    const linked = await db
      .selectDistinct({ id: resources.id, kind: resources.kind, meta: resources.meta, provider: integrations.provider })
      .from(siteResources)
      .innerJoin(resources, eq(resources.id, siteResources.resourceId))
      .innerJoin(integrations, eq(integrations.id, resources.integrationId))
      .where(inArray(siteResources.siteId, sites.map((s) => s.siteId)));
    if (!linked.length) return empty;

    const start = new Date(bucketStarts(q.data.range, now)[0]!);
    const fine = q.data.range === "24h";
    const endpointIds = linked.filter((r) => r.kind === "http.endpoint").map((r) => r.id);
    const [rows, raw] = await Promise.all([
      db
        .select({ id: metricsHourly.resourceId, bucket: metricsHourly.bucket, name: metricsHourly.name, total: sql<number>`${metricsHourly.avg} * ${metricsHourly.samples}`, p95: metricsHourly.p95, min: metricsHourly.min })
        .from(metricsHourly)
        .where(
          and(
            inArray(metricsHourly.resourceId, linked.map((r) => r.id)),
            // 24 h takes latency and failures from the raw probes (below); the hourly rollup only for requests.
            inArray(metricsHourly.name, fine ? [...REQUEST_METRICS] : [...REQUEST_METRICS, LATENCY_METRIC, UP_METRIC]),
            gte(metricsHourly.bucket, new Date(start.getTime() - (start.getTime() % 3600_000))),
          ),
        )
        .limit(50_000),
      // Raw probes, 24 h only: a spike or failure at 2:30 lands in the 2:30 block.
      fine && endpointIds.length
        ? db
            .select({ ts: metrics.ts, name: metrics.name, value: metrics.value })
            .from(metrics)
            .where(and(inArray(metrics.resourceId, endpointIds), inArray(metrics.name, [LATENCY_METRIC, UP_METRIC]), gte(metrics.ts, start)))
            .limit(100_000)
        : Promise.resolve([]),
    ]);

    const byId = new Map(linked.map((r) => [r.id, r]));
    const sources = [...new Set(rows.filter((r) => (REQUEST_METRICS as readonly string[]).includes(r.name)).map((r): string | undefined => byId.get(r.id)?.provider).filter((p): p is string => !!p))];
    const endpoints = linked.filter((r) => r.kind === "http.endpoint");
    const slows = endpoints.map((e) => (e.meta as { slowMs?: number } | null)?.slowMs).filter((v): v is number => typeof v === "number");
    return {
      range: q.data.range,
      stepMinutes: RANGE_SPEC[q.data.range].stepMs / 60_000,
      sources: sources.map((p) => PROVIDER_LABEL[p] ?? p).sort(),
      endpoints: endpoints.length,
      // The reference line: the strictest "slow" limit among the endpoints in scope.
      slowMs: slows.length ? Math.min(...slows) : null,
      // Services connected here that report requests (even with nothing yet), for the chart's on/off buttons.
      available: [...new Set(linked.map((r) => r.provider).filter((p) => REQUEST_PROVIDERS.has(p)).map((p) => PROVIDER_LABEL[p] ?? p))].sort(),
      points: buildTraffic(
        rows.map((r) => {
          const prov = byId.get(r.id)?.provider;
          return { bucket: r.bucket, name: r.name, total: Number(r.total), p95: r.p95, min: r.min, source: prov ? (PROVIDER_LABEL[prov] ?? prov) : undefined };
        }),
        q.data.range,
        now,
        raw,
      ),
    };
  });

  app.get("/api/me/search", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const q = searchQuery.safeParse(request.query);
    if (!q.success) return { results: [] };
    const text = q.data.q;
    const like = likePattern(text);
    const access = await accessFor(db, u.id);
    const siteIds = access.map((a) => a.siteId);
    const boardSites = access.filter((a) => a.permissions.includes("board.view")).map((a) => a.siteId);
    const incidentSites = access.filter((a) => a.permissions.includes("incidents.view")).map((a) => a.siteId);
    const siteName = new Map(access.map((a) => [a.siteId, a.name]));
    const code = parseCardCode(text);

    const [cardRows, incRows, resRows] = await Promise.all([
      boardSites.length
        ? db
            .select({ id: cards.id, number: cards.number, title: cards.title, prefix: boards.prefix, siteId: boards.siteId })
            .from(cards)
            .innerJoin(boards, eq(boards.id, cards.boardId))
            .where(
              and(
                inArray(boards.siteId, boardSites),
                isNull(cards.archivedAt),
                or(ilike(cards.title, like), code ? and(eq(cards.number, code.n), or(eq(boards.prefix, code.prefix), sql`${boards.prefixHistory} ? ${code.prefix}`)) : sql`false`),
              ),
            )
            .orderBy(desc(cards.updatedAt))
            .limit(6)
        : Promise.resolve([]),
      incidentSites.length
        ? db
            .select({ id: incidents.id, title: incidents.title, status: incidents.status, siteId: incidents.siteId })
            .from(incidents)
            .where(and(inArray(incidents.siteId, incidentSites), gte(incidents.openedAt, new Date(Date.now() - 90 * 86_400_000)), ilike(incidents.title, like)))
            .orderBy(desc(incidents.openedAt))
            .limit(5)
        : Promise.resolve([]),
      siteIds.length
        ? db
            .selectDistinct({ id: resources.id, name: resources.name, kind: resources.kind })
            .from(siteResources)
            .innerJoin(resources, eq(resources.id, siteResources.resourceId))
            .where(and(inArray(siteResources.siteId, siteIds), ilike(resources.name, like)))
            .limit(5)
        : Promise.resolve([]),
    ]);

    const lower = text.toLowerCase();
    // A card whose code was typed comes first.
    const exact = (c: (typeof cardRows)[number]) => !!code && c.number === code.n;
    return {
      results: [
        ...[...cardRows]
          .sort((a, b) => Number(exact(b)) - Number(exact(a)))
          .map((c) => ({ type: "card" as const, title: c.title, subtitle: `${siteName.get(c.siteId) ?? ""} · ${c.prefix}-${c.number}`, href: `/quadro?site=${c.siteId}&cartao=${c.id}` })),
        ...incRows.map((i) => ({
          type: "incident" as const,
          title: i.title,
          subtitle: `${siteName.get(i.siteId!) ?? ""} · ${shortId(i.id)} · ${i.status === "resolved" ? "resolvido" : i.status === "acknowledged" ? "visto" : "aberto"}`,
          href: `/incidentes/${i.id}`,
        })),
        ...resRows.map((r) => ({ type: "resource" as const, title: r.name, subtitle: kindLabel(r.kind), href: `/recursos/${r.id}` })),
        ...access.filter((a) => a.name.toLowerCase().includes(lower)).slice(0, 4).map((a) => ({ type: "site" as const, title: a.name, subtitle: "site", href: `/?site=${a.siteId}` })),
      ],
    };
  });

  app.get("/api/me/summary", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const access = await accessFor(db, u.id);
    const orgIds = [...new Set(access.map((a) => a.organizationId))];
    const ownedOrgs = [...new Set(access.filter((a) => a.isOrgOwner).map((a) => a.organizationId))];
    const [owned, [counts], [last]] = await Promise.all([
      db.select({ name: organization.name }).from(member).innerJoin(organization, eq(organization.id, member.organizationId)).where(and(eq(member.userId, u.id), eq(member.role, "owner"))),
      ownedOrgs.length
        ? db.select({ n: sql<number>`count(*)::int` }).from(integrations).where(inArray(integrations.organizationId, ownedOrgs))
        : Promise.resolve([{ n: 0 }]),
      orgIds.length
        ? (db.execute(sql`select greatest(
            (select max(${integrations.lastSyncAt}) from ${integrations} where ${integrations.organizationId} = any(${`{${orgIds.join(",")}}`}::text[])),
            (select max(${resources.lastCheckAt}) from ${resources} where ${resources.organizationId} = any(${`{${orgIds.join(",")}}`}::text[]))) as at`) as unknown as Promise<{ at: Date | string | null }[]>)
        : Promise.resolve([{ at: null }]),
    ]);
    const lastAt = last?.at ? new Date(last.at) : null;
    return {
      account: owned[0]?.name ?? (access.length ? "Convidado" : "Sem conta"),
      sites: access.length,
      // Only for accounts the person owns (a guest doesn't see the owner's integrations).
      integrations: ownedOrgs.length ? (counts?.n ?? 0) : null,
      collector: { lastRunAt: lastAt?.toISOString() ?? null },
    };
  });
}
