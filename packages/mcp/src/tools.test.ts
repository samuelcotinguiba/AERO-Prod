import { describe, expect, it } from "vitest";
import { CEILINGS, TOOL_DEFINITIONS, runTool, storyMetrics, type EventRow, type IncidentRow, type ResourceRow, type Scope, type Store } from "./tools";
import { estimateTokens } from "./format";

const ORG = "org-a";
const SITE = "11111111-1111-4111-8111-111111111111";
const OTHER_SITE = "22222222-2222-4222-8222-222222222222";
const now = new Date("2026-12-03T15:00:00Z");
const scope: Scope = { organizationIds: [ORG], siteIds: [SITE], metricSiteIds: [SITE], costSiteIds: [SITE], now };

const INC = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INC_OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const INC_OTHER_SITE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const RES = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const RES_OTHER_ORG = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const incident = (over: Partial<IncidentRow>): IncidentRow => ({
  id: INC,
  organizationId: ORG,
  siteId: SITE,
  fingerprint: "fp",
  title: "API local fora do ar",
  detail: "3 checagens sem resposta",
  severity: "critical",
  status: "open",
  openedAt: new Date("2026-12-03T14:00:00Z"),
  resolvedAt: null,
  resourceId: RES,
  rule: { name: "Fora do ar", type: "uptime", key: "down", severity: "critical", config: { failures: 3 } },
  ...over,
});
const resource = (over: Partial<ResourceRow>): ResourceRow => ({
  id: RES,
  organizationId: ORG,
  name: "API local",
  kind: "http.endpoint",
  provider: "http",
  region: null,
  status: "down",
  meta: { url: "http://localhost:4000/health", headers: { sealed: true } },
  lastCheckAt: new Date("2026-12-03T14:59:30Z"),
  siteIds: [SITE],
  ...over,
});

/** A store that returns rows from everywhere: the handlers must filter out what is not in scope. */
function leakyStore(): Store & { calls: string[] } {
  const calls: string[] = [];
  const incidents: Record<string, IncidentRow> = {
    [INC]: incident({}),
    [INC_OTHER_ORG]: incident({ id: INC_OTHER_ORG, organizationId: "org-b" }),
    [INC_OTHER_SITE]: incident({ id: INC_OTHER_SITE, siteId: OTHER_SITE }),
  };
  const resources: Record<string, ResourceRow> = {
    [RES]: resource({}),
    [RES_OTHER_ORG]: resource({ id: RES_OTHER_ORG, organizationId: "org-b", name: "Banco do vizinho" }),
  };
  const events: EventRow[] = [
    { ts: new Date("2026-12-03T13:59:00Z"), type: "deploy", summary: "Deploy #42 publicado", resourceId: RES, organizationId: ORG, siteIds: [SITE] },
    { ts: new Date("2026-12-03T13:50:00Z"), type: "deploy", summary: "Segredo do vizinho", resourceId: RES_OTHER_ORG, organizationId: "org-b", siteIds: ["x"] },
  ];
  return {
    calls,
    incident: async (id) => incidents[id] ?? null,
    resource: async (id) => resources[id] ?? null,
    resources: async () => Object.values(resources),
    raw: async (_r, metric, from, to) => {
      calls.push(`raw:${metric}`);
      const out = [];
      for (let t = from.getTime(); t < to.getTime(); t += 60_000) out.push({ ts: new Date(t), value: metric === "http.up" ? (t >= incidents[INC]!.openedAt.getTime() ? 0 : 1) : 120 });
      return out;
    },
    hourly: async () => [],
    metricNames: async () => ["http.up", "http.latency_ms"],
    events: async () => events,
    repeats: async () => 2,
    docSnippets: async () => snippets,
    // Leaky on purpose: facts of another provider come along, and the handler must drop them.
    providerFacts: async () => facts,
    costs: async () => costRows,
  };
}

const facts = [
  { provider: "render", plan: "free", topic: "spin_down", fact: "Dorme após 15 min sem tráfego.", sourceUrl: "https://render.com/docs/free", checkedAt: new Date("2026-12-06T00:00:00Z") },
  { provider: "aws", plan: "any", topic: "cost_explorer_price", fact: "US$ 0,01 por chamada.", sourceUrl: "https://aws.amazon.com/aws-cost-management/aws-cost-explorer/pricing/", checkedAt: new Date("2026-12-06T00:00:00Z") },
];
const snippets = [
  { provider: "render", url: "https://render.com/docs/free", title: "Deploy for Free", snippet: "Render spins down a Free web service that goes 15 minutes without receiving inbound traffic.", query: "render free spin down", fetchedAt: new Date("2026-12-05T10:00:00Z") },
  { provider: "supabase", url: "https://supabase.com/pricing", title: "Pricing", snippet: "Free projects are paused after 1 week of inactivity.", query: "supabase pause", fetchedAt: new Date("2026-12-05T10:00:00Z") },
];
const cost = { currency: "USD", monthToDate: 12.5, forecast: 60, byService: [{ name: "Amazon EC2", amount: 10 }, { name: "Amazon S3", amount: 2.5 }], period: { start: "2026-12-01", end: "2026-12-04" }, fetchedAt: "2026-12-03T12:00:00.000Z" };
const costRows = [
  { organizationId: ORG, provider: "aws", name: "AWS pessoal", siteIds: [SITE], cost },
  { organizationId: ORG, provider: "aws", name: "AWS de outro site", siteIds: [OTHER_SITE], cost: { ...cost, monthToDate: 999 } },
  { organizationId: "org-b", provider: "aws", name: "AWS do vizinho", siteIds: [SITE], cost: { ...cost, monthToDate: 777 } },
];

const run = async (name: string, input: unknown, s: Scope = scope, store = leakyStore()) => {
  const r = await runTool(store, s, { name, input });
  return { ...r, json: JSON.parse(r.content) };
};

describe("isolation", () => {
  it("an incident of another organization or another site is NOT_FOUND", async () => {
    expect((await run("get_incident_context", { incident_id: INC_OTHER_ORG })).json.error).toBe("NOT_FOUND");
    expect((await run("get_incident_context", { incident_id: INC_OTHER_SITE })).json.error).toBe("NOT_FOUND");
  });
  it("a resource of another organization is NOT_FOUND for metrics and events", async () => {
    expect((await run("get_metrics", { resource_id: RES_OTHER_ORG, metric: "http.up", range: "1h" })).json.error).toBe("NOT_FOUND");
    expect((await run("get_events", { resource_id: RES_OTHER_ORG })).json.error).toBe("NOT_FOUND");
  });
  it("lists and events drop rows the store returned from outside the scope", async () => {
    const list = (await run("list_resources", {})).json;
    expect(list.items.map((r: { name: string }) => r.name)).toEqual(["API local"]);
    const ev = (await run("get_events", {})).json;
    expect(ev.items.map((e: { summary: string }) => e.summary)).toEqual(["Deploy #42 publicado"]);
  });
  it("without metrics.view the numbers stay hidden", async () => {
    const noMetrics = { ...scope, metricSiteIds: [] };
    expect((await run("get_metrics", { resource_id: RES, metric: "http.up", range: "1h" }, noMetrics)).json.error).toBe("FORBIDDEN");
    const ctx = (await run("get_incident_context", { incident_id: INC }, noMetrics)).json;
    expect(ctx.metrics).toMatch(/hidden/);
  });
});

describe("get_incident_context", () => {
  it("summarizes without secrets, under its ceiling, deterministically", async () => {
    const a = await run("get_incident_context", { incident_id: INC });
    const b = await run("get_incident_context", { incident_id: INC });
    expect(a.content).toBe(b.content);
    expect(estimateTokens(a.content)).toBeLessThanOrEqual(CEILINGS.get_incident_context);
    expect(a.content).not.toMatch(/sealed|headers/);
    expect(a.json.incident).toMatchObject({ minutes_open: 60, repeats_30d: 2, severity: "critical" });
    expect(a.json.resource.facts).toEqual({ url: "http://localhost:4000/health" });
    const up = a.json.metrics.find((m: { metric: string }) => m.metric === "http.up");
    expect(up.before.avg).toBe(1);
    expect(up.during.avg).toBe(0);
    expect(up.points.length).toBeLessThanOrEqual(24);
  });
  it("fields selects only what was asked", async () => {
    const r = await run("get_incident_context", { incident_id: INC, fields: ["incident"] });
    expect(Object.keys(r.json)).toEqual(["incident"]);
  });
});

describe("get_metrics", () => {
  it("unknown metric answers with the names available", async () => {
    const store = leakyStore();
    store.raw = async () => [];
    const r = await run("get_metrics", { resource_id: RES, metric: "cpu.percent", range: "24h" }, scope, store);
    expect(r.json).toMatchObject({ error: "NO_DATA", available_metrics: ["http.latency_ms", "http.up"] });
  });
});

describe("input handling", () => {
  it("invalid input and unknown tools are errors, not throws", async () => {
    expect((await run("get_incident_context", { incident_id: "nope" })).isError).toBe(true);
    expect((await run("drop_database", {})).json.error).toBe("UNKNOWN_TOOL");
    expect((await run("list_resources", { extra: 1 })).isError).toBe(true);
  });
  it("a store failure does not leak details to the model", async () => {
    const store = leakyStore();
    store.incident = async () => {
      throw new Error('relation "secret_table" does not exist');
    };
    const r = await run("get_incident_context", { incident_id: INC }, scope, store);
    expect(r.isError).toBe(true);
    expect(r.content).not.toMatch(/secret_table/);
  });
});

describe("get_costs", () => {
  it("only accounts of sites where the user sees costs, from their own organization", async () => {
    const r = await run("get_costs", {});
    expect(r.json.accounts.map((a: { name: string }) => a.name)).toEqual(["AWS pessoal"]);
    expect(r.json.accounts[0]).toMatchObject({ month_to_date: 12.5, forecast_month: 60, period: "2026-12-01..2026-12-04" });
    expect(r.content).not.toContain("999");
    expect(r.content).not.toContain("777");
  });
  it("without costs.view anywhere it is forbidden", async () => {
    const r = await run("get_costs", {}, { ...scope, costSiteIds: [] });
    expect(r.json.error).toBe("FORBIDDEN");
  });
});

describe("get_provider_limits", () => {
  it("returns the provider's facts with their official URL, which count as sources", async () => {
    const r = await run("get_provider_limits", { provider: "render", plan: "free" });
    expect(r.json.facts).toEqual([{ checked_on: "2026-12-06", fact: "Dorme após 15 min sem tráfego.", plan: "free", source: "https://render.com/docs/free", topic: "spin_down" }]);
    expect(r.sources).toEqual(["https://render.com/docs/free"]);
  });
  it("an unknown provider is an input error", async () => {
    const r = await run("get_provider_limits", { provider: "heroku" });
    expect(r.isError).toBe(true);
  });
});

describe("search_docs_cache", () => {
  it("finds a cached excerpt and hands its URL as a verified source", async () => {
    const r = await run("search_docs_cache", { query: "render web service spins down inbound traffic", provider: "render" });
    expect(r.json.items).toHaveLength(1);
    expect(r.json.items[0]).toMatchObject({ url: "https://render.com/docs/free", fetched_on: "2026-12-05" });
    expect(r.content).not.toContain("query"); // the original search query is never returned
    expect(r.sources).toEqual(["https://render.com/docs/free"]);
  });
  it("nothing close enough: empty, with a hint to search the web, and no sources", async () => {
    const r = await run("search_docs_cache", { query: "mongodb atlas backup snapshot retention" });
    expect(r.json.items).toEqual([]);
    expect(r.json.note).toMatch(/web_search/);
    expect(r.sources).toEqual([]);
  });
});

describe("definitions", () => {
  it("every definition has a handler and a closed schema", async () => {
    for (const d of TOOL_DEFINITIONS) {
      expect(d.input_schema.additionalProperties).toBe(false);
      const r = await run(d.name, {});
      expect(r.json.error).not.toBe("UNKNOWN_TOOL");
    }
  });
  it("story metrics: rule metric first, uptime gets http.up", () => {
    expect(storyMetrics(null, "http.endpoint")).toEqual(["http.up", "http.latency_ms"]);
    expect(storyMetrics("cpu.percent", "rds.instance")).toEqual(["cpu.percent"]);
    expect(storyMetrics(null, "render.web_service")).toEqual(["render.requests"]);
  });
});
