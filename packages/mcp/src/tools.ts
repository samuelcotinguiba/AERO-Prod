/**
 * aero-mcp tools (Parte 6a): read-only, scoped to the requester's organizations and to the sites the requester may ask
 * Claude about. Each handler re-checks that what the store returned belongs to the scope (defense in
 * depth: the SQL filters by scope too), answers in deterministic, capped JSON, and never hands out raw
 * series, logs or provider payloads. Credentials never pass through here.
 *
 * The same definitions serve two transports: client-side tools in the worker's Claude loop (dev, no public
 * URL) and, in Parte 6d, a real MCP server for Claude Code / Claude Desktop.
 */
import { z } from "zod";
import { DOC_PROVIDERS, rankSnippets, type SnippetRow } from "./docs";
import { downsample, fit, minute, pickFields, round, safeMeta, stats, type Point } from "./format";

/* ───────────── scope + store ───────────── */

export interface Scope {
  /** Organizations the requester may read: one in the worker, possibly several for an MCP token (shared sites). */
  organizationIds: readonly string[];
  /** Sites where the requester has claude.ask: the only sites Claude may read about. */
  siteIds: readonly string[];
  /** Subset of siteIds where the requester also has metrics.view (numbers are hidden elsewhere). */
  metricSiteIds: readonly string[];
  /** Subset of siteIds where the requester also has costs.view (get_costs answers only for these). */
  costSiteIds: readonly string[];
  now: Date;
}

export interface IncidentRow {
  id: string;
  organizationId: string;
  siteId: string | null;
  fingerprint: string;
  title: string;
  detail: string | null;
  severity: string;
  status: string;
  openedAt: Date;
  resolvedAt: Date | null;
  resourceId: string | null;
  rule: { name: string; type: string; key: string | null; severity: string; config: unknown } | null;
}

export interface ResourceRow {
  id: string;
  organizationId: string;
  name: string;
  kind: string;
  provider: string;
  region: string | null;
  status: string;
  meta: unknown;
  lastCheckAt: Date | null;
  /** The integration's last successful sync and last error (null for none): how fresh the status is. */
  syncedAt?: Date | null;
  syncError?: string | null;
  siteIds: readonly string[];
}

export interface HourlyRow {
  bucket: Date;
  avg: number;
  min: number;
  max: number;
  samples: number;
}

export interface EventRow {
  ts: Date;
  type: string;
  summary: string;
  resourceId: string | null;
  organizationId: string;
  /** Sites the event's resource belongs to (checked against the scope). */
  siteIds: readonly string[];
}

export interface FactRow {
  provider: string;
  plan: string;
  topic: string;
  fact: string;
  sourceUrl: string;
  checkedAt: Date;
}

export interface CostRow {
  organizationId: string;
  provider: string;
  name: string;
  /** Sites the integration's resources belong to (checked against costSiteIds). */
  siteIds: readonly string[];
  /** CostSummary from the connector (integrations.meta.cost), or null when never fetched. */
  cost: {
    currency: string;
    monthToDate: number;
    forecast: number | null;
    byService: { name: string; amount: number }[];
    period: { start: string; end: string };
    fetchedAt: string;
  } | null;
}

/** Data access. The Drizzle implementation (store.ts) filters by scope in SQL; handlers check again. */
export interface Store {
  incident(id: string): Promise<IncidentRow | null>;
  resource(id: string): Promise<ResourceRow | null>;
  resources(scope: Scope, filter: { provider?: string; status?: string; kind?: string; siteId?: string; name?: string }, offset: number, limit: number): Promise<ResourceRow[]>;
  raw(resourceId: string, metric: string, from: Date, to: Date): Promise<Point[]>;
  hourly(resourceId: string, metric: string, from: Date, to: Date): Promise<HourlyRow[]>;
  metricNames(resourceId: string): Promise<string[]>;
  events(scope: Scope, resourceId: string | null, since: Date, limit: number): Promise<EventRow[]>;
  repeats(fingerprint: string, siteId: string, excludeId: string, since: Date): Promise<number>;
  /** Non-expired cached doc excerpts (optionally of one provider), newest first. Public docs: not per organization. */
  docSnippets(provider: string | null, now: Date, limit: number): Promise<SnippetRow[]>;
  providerFacts(provider: string): Promise<FactRow[]>;
  /** Integrations of the scope's organizations that carry a cost summary, with the sites they touch. */
  costs(scope: Scope): Promise<CostRow[]>;
}

const inScope = (scope: Scope, orgId: string, siteIds: readonly (string | null)[]) => scope.organizationIds.includes(orgId) && siteIds.some((s) => !!s && scope.siteIds.includes(s));
const metricsAllowed = (scope: Scope, siteIds: readonly (string | null)[]) => siteIds.some((s) => !!s && scope.metricSiteIds.includes(s));
const costsAllowed = (scope: Scope, siteIds: readonly (string | null)[]) => siteIds.some((s) => !!s && scope.costSiteIds.includes(s));

/* ───────────── which metrics tell a resource's story ───────────── */

/** The most telling metric per resource kind (same choice as the incident page, apps/api incident-view.ts). */
const KEY_METRIC: Record<string, string> = {
  "http.endpoint": "http.latency_ms",
  "ec2.instance": "cpu.percent",
  "oci.instance": "cpu.percent",
  "rds.instance": "cpu.percent",
  "lambda.function": "lambda.errors",
  "elb.alb": "http.5xx",
  "elb.nlb": "http.requests",
  "cloudflare.zone": "cf.requests",
  "cloudflare.r2_bucket": "r2.class_b",
  "supabase.project": "supabase.requests",
  "azure.vm": "cpu.percent",
  "azure.webapp": "http.5xx",
  "azure.function": "http.5xx",
  "atlas.cluster": "db.connections",
};

export function storyMetrics(ruleMetric: string | null, kind: string): string[] {
  const out = [ruleMetric, kind === "http.endpoint" ? "http.up" : null, KEY_METRIC[kind] ?? (kind.startsWith("render.") ? "render.requests" : null)];
  return [...new Set(out.filter((x): x is string => !!x))];
}

/* ───────────── tools ───────────── */

const fields = z.array(z.string().max(40)).max(20).optional();
const uuid = z.string().uuid();

export const RANGES = { "1h": 1, "6h": 6, "24h": 24, "7d": 168, "30d": 720 } as const;
type Range = keyof typeof RANGES;

const inputs = {
  get_incident_context: z.object({ incident_id: uuid, fields }).strict(),
  list_resources: z
    .object({
      provider: z.string().max(40).optional(),
      status: z.enum(["healthy", "degraded", "down", "sleeping", "unknown"]).optional(),
      kind: z.string().max(60).optional(),
      site_id: uuid.optional(),
      name: z.string().trim().min(1).max(60).optional(),
      cursor: z.number().int().min(0).max(10_000).optional(),
      fields,
    })
    .strict(),
  get_metrics: z.object({ resource_id: uuid, metric: z.string().max(60), range: z.enum(Object.keys(RANGES) as [Range, ...Range[]]), fields }).strict(),
  get_events: z.object({ resource_id: uuid.optional(), since_hours: z.number().int().min(1).max(720).optional(), fields }).strict(),
  get_costs: z.object({ provider: z.string().max(40).optional(), fields }).strict(),
  get_provider_limits: z.object({ provider: z.enum(DOC_PROVIDERS), plan: z.string().max(40).optional(), fields }).strict(),
  search_docs_cache: z.object({ query: z.string().min(3).max(300), provider: z.enum(DOC_PROVIDERS).optional(), fields }).strict(),
} as const;

export type ToolName = keyof typeof inputs;

/** Token ceilings per answer (docs/claude-integration.md §1). */
export const CEILINGS: Record<ToolName, number> = {
  get_incident_context: 1500,
  list_resources: 1500,
  get_metrics: 600,
  get_events: 800,
  get_costs: 400,
  get_provider_limits: 600,
  search_docs_cache: 900,
};
/** Cached excerpts considered per question (the newest non-expired ones) and returned (best 3). */
export const DOC_CANDIDATES = 300;
export const DOC_RESULTS = 3;
export const PAGE = 50;

/** Tool definitions in the Messages API shape (input_schema = JSON Schema). Order is fixed: it is part of the cached prefix. */
export const TOOL_DEFINITIONS = [
  {
    name: "get_incident_context",
    description:
      "Ready-made summary of one Aero incident: rule, resource (no secrets), timeline, stats of its key metrics in the hour before and during the incident (min/avg/p95/max + up to 24 points), recent state changes, and how often it repeated in 30 days. Start every diagnosis here.",
    input_schema: {
      type: "object",
      properties: {
        incident_id: { type: "string", description: "Incident UUID." },
        fields: { type: "array", items: { type: "string" }, description: "Optional: only these top-level fields." },
      },
      required: ["incident_id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_resources",
    description:
      "Compact list of the monitored resources the user can see (id, name, kind, provider, status; stale/collection_error when the status may be old), 50 per page. Filter by site_id or by part of the name. Use cursor from next_cursor to continue.",
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string", description: "aws | cloudflare | supabase | render | oracle | http | azure | mongodb-atlas" },
        status: { type: "string", enum: ["healthy", "degraded", "down", "sleeping", "unknown"] },
        kind: { type: "string", description: "e.g. http.endpoint, render.web_service, rds.instance" },
        site_id: { type: "string", description: "Optional: only resources of this site (UUID)." },
        name: { type: "string", description: "Optional: part of the resource name, case-insensitive." },
        cursor: { type: "integer" },
        fields: { type: "array", items: { type: "string" } },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_metrics",
    description:
      "Aggregated stats of one metric of one resource over a range (1h, 6h, 24h from raw samples; 7d, 30d from hourly rollups): min/avg/p95/max and up to 24 points (avg and peak per point). Never the raw series. If the metric name is unknown, returns the names available.",
    input_schema: {
      type: "object",
      properties: {
        resource_id: { type: "string" },
        metric: { type: "string", description: "e.g. http.latency_ms, http.up, cpu.percent, render.requests" },
        range: { type: "string", enum: Object.keys(RANGES) },
        fields: { type: "array", items: { type: "string" } },
      },
      required: ["resource_id", "metric", "range"],
      additionalProperties: false,
    },
  },
  {
    name: "get_events",
    description: "Up to 20 recent configuration/state changes (deploys, status changes, provider events), summaries only, newest first. Optionally for one resource.",
    input_schema: {
      type: "object",
      properties: {
        resource_id: { type: "string" },
        since_hours: { type: "integer", description: "Default 24, max 720." },
        fields: { type: "array", items: { type: "string" } },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_costs",
    description:
      "Month-to-date cloud cost per connected account (today only AWS Cost Explorer): total, straight-line forecast for the month, top services, period and when it was read. Only accounts on sites where the user can view costs.",
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string", description: "Optional: aws | azure | …" },
        fields: { type: "array", items: { type: "string" } },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_provider_limits",
    description:
      "Known limits and behaviors of a provider plan (e.g. Render free sleeps after 15 min), each with the official URL that states it and when it was checked. These URLs count as verified sources. Check here before searching the web.",
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["aws", "azure", "cloudflare", "supabase", "mongodb-atlas", "render", "oracle"] },
        plan: { type: "string", description: "Optional: free | any. Facts for plan any always come along." },
        fields: { type: "array", items: { type: "string" } },
      },
      required: ["provider"],
      additionalProperties: false,
    },
  },
  {
    name: "search_docs_cache",
    description:
      "Up to 3 excerpts of official provider documentation already found in earlier diagnoses (kept 7 days), each with its URL. These URLs count as verified sources. Always try this before web_search; search the web only if it returns nothing useful.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "The question, in a few keywords (English or Portuguese)." },
        provider: { type: "string", enum: ["aws", "azure", "cloudflare", "supabase", "mongodb-atlas", "render", "oracle"] },
        fields: { type: "array", items: { type: "string" } },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
] as const;

const NOT_FOUND = (what: string) => ({ error: "NOT_FOUND", message: `${what} not found or not visible to this user.` });
const ago = (now: Date, hours: number) => new Date(now.getTime() - hours * 3_600_000);

/** A status older than this is flagged stale: the collector should have refreshed it several times by then. */
export const STALE_AFTER_MIN = 30;

/**
 * How much the stored status can be trusted now. Only adds keys when something is off, so healthy answers stay
 * short: `stale` (no check for STALE_AFTER_MIN) and `collection_error` (the integration's last sync failed).
 */
export function freshness(r: Pick<ResourceRow, "lastCheckAt" | "syncedAt" | "syncError">, now: Date): { stale?: true; last_check_at?: string | null; collection_error?: string } {
  const seen = [r.lastCheckAt, r.syncedAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  const out: { stale?: true; last_check_at?: string | null; collection_error?: string } = {};
  if (!seen || now.getTime() - seen.getTime() > STALE_AFTER_MIN * 60_000) {
    out.stale = true;
    out.last_check_at = seen ? minute(seen) : null;
  }
  if (r.syncError) out.collection_error = r.syncError.replace(/\s+/g, " ").slice(0, 160);
  return out;
}

function resourceOut(r: ResourceRow, now: Date) {
  return { id: r.id, kind: r.kind, name: r.name, provider: r.provider, region: r.region, status: r.status, ...freshness(r, now) };
}

/** Stats + points of one metric over [from, to) (raw ≤ 24 h; hourly beyond). */
async function metricWindow(store: Store, resourceId: string, metric: string, from: Date, to: Date) {
  const hours = (to.getTime() - from.getTime()) / 3_600_000;
  if (hours <= 48) {
    const pts = await store.raw(resourceId, metric, from, to);
    return { stats: stats(pts.map((p) => p.value)), points: downsample(pts, from, to) };
  }
  const rows = await store.hourly(resourceId, metric, from, to);
  const s = rows.length
    ? {
        avg: round(rows.reduce((a, r) => a + r.avg * r.samples, 0) / Math.max(1, rows.reduce((a, r) => a + r.samples, 0))),
        max: round(Math.max(...rows.map((r) => r.max))),
        min: round(Math.min(...rows.map((r) => r.min))),
        n: rows.reduce((a, r) => a + r.samples, 0),
        // Hourly rollups keep no percentiles: p95 of the hourly peaks is the honest approximation.
        p95: stats(rows.map((r) => r.max))!.p95,
      }
    : null;
  return { stats: s, points: downsample(rows.map((r) => ({ ts: r.bucket, value: r.max })), from, to) };
}

export interface ToolCall {
  name: string;
  input: unknown;
}

export interface ToolResult {
  content: string;
  isError: boolean;
  /** Official URLs this answer handed to Claude (docs cache, provider facts): they count as verified sources. */
  sources?: string[];
}

/** Runs one tool call and returns the JSON string for the tool_result (errors are answers, not throws). */
export async function runTool(store: Store, scope: Scope, call: ToolCall): Promise<ToolResult> {
  const schema = inputs[call.name as ToolName];
  if (!schema) return { content: JSON.stringify({ error: "UNKNOWN_TOOL", message: `No tool named ${call.name}.` }), isError: true };
  const parsed = schema.safeParse(call.input ?? {});
  if (!parsed.success) return { content: JSON.stringify({ error: "INVALID_INPUT", message: parsed.error.issues[0]?.message ?? "Invalid input." }), isError: true };
  try {
    const out = await handlers[call.name as ToolName](store, scope, parsed.data as never);
    if (typeof out === "string") return { content: out, isError: false };
    // Only URLs that survived the ceiling (field selection or truncation may drop some) were really seen.
    return { content: out.json, isError: false, sources: out.sources.filter((u) => out.json.includes(JSON.stringify(u))) };
  } catch {
    // Never leak a stack or SQL to the model; the worker logs the real error.
    return { content: JSON.stringify({ error: "TOOL_FAILED", message: "This data is unavailable right now." }), isError: true };
  }
}

type Answer = string | { json: string; sources: string[] };
const handlers: { [K in ToolName]: (store: Store, scope: Scope, input: z.infer<(typeof inputs)[K]>) => Promise<Answer> } = {
  async get_incident_context(store, scope, input) {
    const inc = await store.incident(input.incident_id);
    if (!inc || !inScope(scope, inc.organizationId, [inc.siteId])) return JSON.stringify(NOT_FOUND("Incident"));
    const res = inc.resourceId ? await store.resource(inc.resourceId) : null;
    const resource = res && inScope(scope, res.organizationId, res.siteIds) ? res : null;
    const end = inc.resolvedAt ?? scope.now;
    const before = ago(inc.openedAt, 1);
    const ruleMetric = inc.rule?.type === "threshold" ? ((inc.rule.config as { metric?: string } | null)?.metric ?? null) : null;
    const showNumbers = metricsAllowed(scope, [inc.siteId]);

    const [repeats, events, metricBlocks] = await Promise.all([
      inc.siteId ? store.repeats(inc.fingerprint, inc.siteId, inc.id, ago(scope.now, 720)) : Promise.resolve(0),
      resource ? store.events(scope, resource.id, ago(inc.openedAt, 6), 10).then((rows) => rows.filter((e) => inScope(scope, e.organizationId, e.siteIds))) : Promise.resolve([]),
      resource && showNumbers
        ? Promise.all(
            storyMetrics(ruleMetric, resource.kind)
              .slice(0, 3)
              .map(async (m) => {
                const [pre, during] = await Promise.all([metricWindow(store, resource.id, m, before, inc.openedAt), metricWindow(store, resource.id, m, inc.openedAt, end)]);
                return { metric: m, before: pre.stats, during: during.stats, points: (await metricWindow(store, resource.id, m, before, end)).points };
              }),
          )
        : Promise.resolve(null),
    ]);

    const out = {
      incident: {
        id: inc.id,
        title: inc.title,
        detail: inc.detail ?? "",
        severity: inc.severity,
        status: inc.status,
        opened_at: minute(inc.openedAt),
        resolved_at: inc.resolvedAt ? minute(inc.resolvedAt) : null,
        minutes_open: Math.round((end.getTime() - inc.openedAt.getTime()) / 60_000),
        repeats_30d: repeats,
      },
      rule: inc.rule ? { config: inc.rule.config, key: inc.rule.key, name: inc.rule.name, severity: inc.rule.severity, type: inc.rule.type } : null,
      resource: resource ? { ...resourceOut(resource, scope.now), facts: safeMeta(resource.meta), last_check_at: resource.lastCheckAt ? minute(resource.lastCheckAt) : null } : null,
      metrics: metricBlocks ?? (resource ? "hidden: the user cannot view metrics of this site" : null),
      events: events.map((e) => ({ summary: e.summary, ts: minute(e.ts), type: e.type })),
    };
    return fit(pickFields(out, input.fields), CEILINGS.get_incident_context);
  },

  async list_resources(store, scope, input) {
    const offset = input.cursor ?? 0;
    if (input.site_id && !scope.siteIds.includes(input.site_id)) return JSON.stringify(NOT_FOUND("Site"));
    const rows = await store.resources(scope, { provider: input.provider, status: input.status, kind: input.kind, siteId: input.site_id, name: input.name }, offset, PAGE + 1);
    const visible = rows.filter((r) => inScope(scope, r.organizationId, r.siteIds) && (!input.site_id || r.siteIds.includes(input.site_id)));
    const page = visible.slice(0, PAGE).map((r) => resourceOut(r, scope.now));
    const out: Record<string, unknown> = { items: page, next_cursor: visible.length > PAGE ? offset + PAGE : null };
    return fit(pickFields(out, input.fields), CEILINGS.list_resources, { listKey: "items", offset });
  },

  async get_metrics(store, scope, input) {
    const res = await store.resource(input.resource_id);
    if (!res || !inScope(scope, res.organizationId, res.siteIds)) return JSON.stringify(NOT_FOUND("Resource"));
    if (!metricsAllowed(scope, res.siteIds)) return JSON.stringify({ error: "FORBIDDEN", message: "The user cannot view metrics of this resource." });
    const hours = RANGES[input.range];
    const w = await metricWindow(store, res.id, input.metric, ago(scope.now, hours), scope.now);
    if (!w.stats) {
      const names = (await store.metricNames(res.id)).sort().slice(0, 30);
      return fit({ available_metrics: names, error: "NO_DATA", message: `No ${input.metric} data in ${input.range}.` }, CEILINGS.get_metrics);
    }
    const out = { metric: input.metric, points: w.points, range: input.range, resource: res.name, stats: w.stats };
    return fit(pickFields(out, input.fields), CEILINGS.get_metrics, { listKey: "points" });
  },

  async get_events(store, scope, input) {
    if (input.resource_id) {
      const res = await store.resource(input.resource_id);
      if (!res || !inScope(scope, res.organizationId, res.siteIds)) return JSON.stringify(NOT_FOUND("Resource"));
    }
    const rows = (await store.events(scope, input.resource_id ?? null, ago(scope.now, input.since_hours ?? 24), 20)).filter((e) => inScope(scope, e.organizationId, e.siteIds));
    const out = { items: rows.map((e) => ({ resource_id: e.resourceId, summary: e.summary, ts: minute(e.ts), type: e.type })) };
    return fit(pickFields(out, input.fields), CEILINGS.get_events, { listKey: "items" });
  },

  async get_costs(store, scope, input) {
    if (!scope.costSiteIds.length) return JSON.stringify({ error: "FORBIDDEN", message: "The user cannot view costs on any site." });
    const rows = (await store.costs(scope)).filter((r) => scope.organizationIds.includes(r.organizationId) && costsAllowed(scope, r.siteIds) && (!input.provider || r.provider === input.provider));
    const accounts = rows
      .filter((r) => r.cost)
      .map((r) => ({
        currency: r.cost!.currency,
        fetched_at: r.cost!.fetchedAt.slice(0, 16) + "Z",
        forecast_month: r.cost!.forecast,
        month_to_date: r.cost!.monthToDate,
        name: r.name,
        period: `${r.cost!.period.start}..${r.cost!.period.end}`,
        provider: r.provider,
        top_services: r.cost!.byService.slice(0, 8).map((s) => ({ amount: s.amount, name: s.name })),
      }))
      .sort((a, b) => a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name));
    const out: Record<string, unknown> = accounts.length
      ? { accounts, note: "No previous-month comparison is stored yet." }
      : { accounts: [], note: rows.length ? "Cost not read yet (AWS Cost Explorer refreshes twice a day)." : "No connected account with cost data." };
    return fit(pickFields(out, input.fields), CEILINGS.get_costs, { listKey: "accounts" });
  },

  async get_provider_limits(store, _scope, input) {
    const plan = input.plan?.toLowerCase();
    const rows = (await store.providerFacts(input.provider))
      .filter((f) => f.provider === input.provider && (!plan || f.plan === plan || f.plan === "any"))
      .sort((a, b) => a.plan.localeCompare(b.plan) || a.topic.localeCompare(b.topic));
    const facts = rows.map((f) => ({ checked_on: f.checkedAt.toISOString().slice(0, 10), fact: f.fact, plan: f.plan, source: f.sourceUrl, topic: f.topic }));
    const out: Record<string, unknown> = { facts, ...(facts.length ? {} : { note: "No stored facts for this provider/plan: search the official docs if needed." }) };
    const json = fit(pickFields(out, input.fields), CEILINGS.get_provider_limits, { listKey: "facts" });
    return { json, sources: rows.map((f) => f.sourceUrl) };
  },

  async search_docs_cache(store, scope, input) {
    const rows = await store.docSnippets(input.provider ?? null, scope.now, DOC_CANDIDATES);
    const best = rankSnippets(input.query, input.provider ? rows.filter((r) => r.provider === input.provider) : rows, DOC_RESULTS);
    const items = best.map((r) => ({ fetched_on: r.fetchedAt.toISOString().slice(0, 10), provider: r.provider, snippet: r.snippet, title: r.title, url: r.url }));
    const out: Record<string, unknown> = { items, ...(items.length ? {} : { note: "Nothing cached for this question: use web_search if it is enabled, or list it in unknowns." }) };
    const json = fit(pickFields(out, input.fields), CEILINGS.search_docs_cache, { listKey: "items" });
    return { json, sources: best.map((r) => r.url) };
  },
};
