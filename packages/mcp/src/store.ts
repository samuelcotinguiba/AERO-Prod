/**
 * The Store behind aero-mcp, on Drizzle. Every list query filters by organization and by the scope's sites
 * in SQL; single-row reads return the row with its sites so the handlers can check them again.
 */
import { and, asc, desc, eq, gt, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { schema, type Db } from "@aero/db";
import type { SnippetRow } from "./docs";
import type { CostRow, EventRow, FactRow, HourlyRow, IncidentRow, ResourceRow, Scope, Store } from "./tools";

const { incidents, alertRules, resources, integrations, siteResources, metrics, metricsHourly, events, docSnippets, providerFacts } = schema;

/** Sites of each resource, as an array (empty when unlinked). */
const sitesOf = sql<string[]>`coalesce((select array_agg(${siteResources.siteId}::text) from ${siteResources} where ${siteResources.resourceId} = ${resources.id}), '{}')`;

const resourceCols = {
  id: resources.id,
  organizationId: resources.organizationId,
  name: resources.name,
  kind: resources.kind,
  provider: integrations.provider,
  region: resources.region,
  status: resources.status,
  meta: resources.meta,
  lastCheckAt: resources.lastCheckAt,
  syncedAt: integrations.lastSyncAt,
  syncError: integrations.lastError,
  siteIds: sitesOf,
};

export function drizzleStore(db: Db): Store {
  return {
    async incident(id) {
      const [row] = await db
        .select({
          id: incidents.id,
          organizationId: incidents.organizationId,
          siteId: incidents.siteId,
          fingerprint: incidents.fingerprint,
          title: incidents.title,
          detail: incidents.detail,
          severity: incidents.severity,
          status: incidents.status,
          openedAt: incidents.openedAt,
          resolvedAt: incidents.resolvedAt,
          resourceId: incidents.resourceId,
          ruleName: alertRules.name,
          ruleType: alertRules.type,
          ruleKey: alertRules.key,
          ruleSeverity: alertRules.severity,
          ruleConfig: alertRules.config,
        })
        .from(incidents)
        .leftJoin(alertRules, eq(alertRules.id, incidents.ruleId))
        .where(eq(incidents.id, id));
      if (!row) return null;
      const { ruleName, ruleType, ruleKey, ruleSeverity, ruleConfig, ...inc } = row;
      return { ...inc, rule: ruleName && ruleType && ruleSeverity ? { name: ruleName, type: ruleType, key: ruleKey, severity: ruleSeverity, config: ruleConfig } : null } satisfies IncidentRow;
    },

    async resource(id) {
      const [row] = await db.select(resourceCols).from(resources).innerJoin(integrations, eq(integrations.id, resources.integrationId)).where(eq(resources.id, id));
      return (row as ResourceRow | undefined) ?? null;
    },

    async resources(scope: Scope, filter, offset, limit) {
      if (!scope.siteIds.length || !scope.organizationIds.length) return [];
      const rows = await db
        .select(resourceCols)
        .from(resources)
        .innerJoin(integrations, eq(integrations.id, resources.integrationId))
        .where(
          and(
            inArray(resources.organizationId, [...scope.organizationIds]),
            sql`exists (select 1 from ${siteResources} where ${siteResources.resourceId} = ${resources.id} and ${inArray(siteResources.siteId, filter.siteId ? [filter.siteId] : [...scope.siteIds])})`,
            filter.name ? sql`${resources.name} ilike ${`%${filter.name.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}` : undefined,
            filter.provider ? sql`${integrations.provider}::text = ${filter.provider}` : undefined,
            filter.status ? sql`${resources.status}::text = ${filter.status}` : undefined,
            filter.kind ? eq(resources.kind, filter.kind) : undefined,
          ),
        )
        .orderBy(asc(resources.name), asc(resources.id))
        .offset(offset)
        .limit(limit);
      return rows as ResourceRow[];
    },

    raw(resourceId, metric, from, to) {
      return db
        .select({ ts: metrics.ts, value: metrics.value })
        .from(metrics)
        .where(and(eq(metrics.resourceId, resourceId), eq(metrics.name, metric), gte(metrics.ts, from), lt(metrics.ts, to)))
        .orderBy(asc(metrics.ts))
        .limit(20_000);
    },

    hourly(resourceId, metric, from, to): Promise<HourlyRow[]> {
      return db
        .select({ bucket: metricsHourly.bucket, avg: metricsHourly.avg, min: metricsHourly.min, max: metricsHourly.max, samples: metricsHourly.samples })
        .from(metricsHourly)
        .where(and(eq(metricsHourly.resourceId, resourceId), eq(metricsHourly.name, metric), gte(metricsHourly.bucket, from), lt(metricsHourly.bucket, to)))
        .orderBy(asc(metricsHourly.bucket));
    },

    async metricNames(resourceId) {
      const rows = await db
        .selectDistinct({ name: metricsHourly.name })
        .from(metricsHourly)
        .where(and(eq(metricsHourly.resourceId, resourceId), gte(metricsHourly.bucket, new Date(Date.now() - 7 * 86_400_000))));
      return rows.map((r) => r.name);
    },

    async events(scope, resourceId, since, limit): Promise<EventRow[]> {
      if (!scope.siteIds.length) return [];
      const rows = await db
        .select({
          ts: events.ts,
          type: events.type,
          summary: events.summary,
          resourceId: events.resourceId,
          organizationId: events.organizationId,
          siteIds: sql<string[]>`coalesce((select array_agg(${siteResources.siteId}::text) from ${siteResources} where ${siteResources.resourceId} = ${events.resourceId}), '{}')`,
        })
        .from(events)
        .where(
          and(
            inArray(events.organizationId, [...scope.organizationIds]),
            gte(events.ts, since),
            resourceId ? eq(events.resourceId, resourceId) : undefined,
            sql`exists (select 1 from ${siteResources} where ${siteResources.resourceId} = ${events.resourceId} and ${inArray(siteResources.siteId, [...scope.siteIds])})`,
          ),
        )
        .orderBy(desc(events.ts))
        .limit(limit);
      return rows;
    },

    async repeats(fingerprint, siteId, excludeId, since) {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(incidents)
        .where(and(eq(incidents.fingerprint, fingerprint), eq(incidents.siteId, siteId), ne(incidents.id, excludeId), gte(incidents.openedAt, since)));
      return row?.n ?? 0;
    },
  
    docSnippets(provider, now, limit): Promise<SnippetRow[]> {
      return db
        .select({ provider: docSnippets.provider, url: docSnippets.url, title: docSnippets.title, snippet: docSnippets.snippet, query: docSnippets.query, fetchedAt: docSnippets.fetchedAt })
        .from(docSnippets)
        .where(and(gt(docSnippets.expiresAt, now), provider ? eq(docSnippets.provider, provider) : undefined))
        .orderBy(desc(docSnippets.fetchedAt), asc(docSnippets.id))
        .limit(limit);
    },

    providerFacts(provider): Promise<FactRow[]> {
      return db
        .select({ provider: providerFacts.provider, plan: providerFacts.plan, topic: providerFacts.topic, fact: providerFacts.fact, sourceUrl: providerFacts.sourceUrl, checkedAt: providerFacts.checkedAt })
        .from(providerFacts)
        .where(eq(providerFacts.provider, provider));
    },

    async costs(scope: Scope): Promise<CostRow[]> {
      if (!scope.costSiteIds.length) return [];
      const rows = await db
        .select({
          organizationId: integrations.organizationId,
          provider: sql<string>`${integrations.provider}::text`,
          name: integrations.name,
          meta: integrations.meta,
          siteIds: sql<string[]>`coalesce((select array_agg(distinct ${siteResources.siteId}::text) from ${siteResources} inner join ${resources} on ${resources.id} = ${siteResources.resourceId} where ${resources.integrationId} = ${integrations.id}), '{}')`,
        })
        .from(integrations)
        .where(and(inArray(integrations.organizationId, [...scope.organizationIds]), sql`${integrations.meta} ? 'cost'`));
      return rows.map(({ meta, ...r }) => ({ ...r, cost: ((meta ?? {}) as { cost?: CostRow["cost"] }).cost ?? null }));
    },
  };
}
