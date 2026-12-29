import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { AERO_INSTRUCTIONS, aeroHandlers, createAeroMcpServer, norm, resolveSite, type McpExtras } from "./server";
import { mcpScopeOf, type McpScope, type McpSite } from "./access";
import { TOOL_DEFINITIONS, freshness, type IncidentRow, type Store } from "./tools";
import { bearerToken, hashToken, isTokenShape, newToken, tokenProblem } from "./tokens";

const SITE = "11111111-1111-4111-8111-111111111111";
const SITE_B = "22222222-2222-4222-8222-222222222222";
const SITE_C = "33333333-3333-4333-8333-333333333333";
const INC = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const now = new Date("2026-12-08T15:00:00Z");
const ALL = ["site.view", "metrics.view", "incidents.view", "claude.ask", "claude.approve", "costs.view", "notifications.receive"] as never[];
const site = (id: string, name: string, org: string, permissions: never[] = ALL): McpSite => ({ id, name, slug: norm(name).replace(/ /g, "-"), url: null, organizationId: org, organizationName: org === "org-a" ? "Pessoal" : "Org do João", isOrgOwner: org === "org-a", permissions });
const SITES = [site(SITE, "Loja", "org-a"), site(SITE_B, "Blog", "org-a"), site(SITE_C, "Loja do João", "org-b", ["site.view", "claude.ask"] as never[])];
const scope: McpScope = mcpScopeOf("u1", SITES, null, now);

const inc: IncidentRow = {
  id: INC,
  organizationId: "org-a",
  siteId: SITE,
  fingerprint: "fp",
  title: "api-loja fora do ar",
  detail: null,
  severity: "critical",
  status: "open",
  openedAt: new Date("2026-12-08T14:00:00Z"),
  resolvedAt: null,
  resourceId: null,
  rule: null,
};
const none = async () => [];
const store: Store = {
  incident: async (id) => (id === INC ? inc : null),
  resource: async () => null,
  resources: none,
  raw: none,
  hourly: none,
  metricNames: none,
  events: none,
  repeats: async () => 0,
  docSnippets: none,
  providerFacts: none,
  costs: none,
};
const extras = (): McpExtras & { proposed: unknown[] } => {
  const proposed: unknown[] = [];
  return {
    proposed,
    siteSummaries: vi.fn(async () => new Map([[SITE, { openIncidents: 1, resources: { down: 1, healthy: 3 } }]])),
    listIncidents: vi.fn(async () => [{ id: INC, site: "Loja", siteId: SITE, title: inc.title, severity: "critical", status: "open", openedAt: inc.openedAt, resolvedAt: null }]),
    incidentHistory: vi.fn(async (_s, id) => (id === INC ? { diagnoses: [{ summary: "Render dormiu" }], actions: [], comments: [], activity: [] } : null)),
    alertSetup: vi.fn(async () => ({ rules: [{ name: "Fora do ar" }], your_notifications: { push_on: false } })),
    uptime: vi.fn(async (_s, sites) => ({ sites: sites.map((x: McpSite) => ({ site: x.name, availability_pct: 99.5 })) })),
    listActions: vi.fn(async (_s, id) => (id === INC ? [{ actionId: "render.restart", resourceId: "r1", resourceName: "api-loja", label: "Reiniciar o serviço", effect: "Reinicia." }] : null)),
    propose: vi.fn(async (_s, input) => (proposed.push(input), { ok: true, content: JSON.stringify({ status: "proposed" }) })),
    submitDiagnosis: vi.fn(async () => ({ ok: true, content: JSON.stringify({ saved: true }) })),
  };
};

async function connect(ex = extras(), sc: McpScope = scope) {
  const server = createAeroMcpServer({ store, scope: sc, extras: ex });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, ex };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = (r: any) => JSON.parse((r.content as { text: string }[])[0]!.text);

describe("aero-mcp server", () => {
  it("get_uptime uses the month in Brazil, not UTC (31/12 at 22h is still December)", async () => {
    const { client } = await connect(extras(), mcpScopeOf("u1", SITES, null, new Date("2027-01-01T01:00:00Z")));
    expect(body(await client.callTool({ name: "get_uptime", arguments: {} })).month).toBe("2026-12");
    expect((await client.callTool({ name: "get_uptime", arguments: { month: "2027-01" } })).isError).toBe(true);
  });
  it("sends the rules as instructions on connect, limited to the infrastructure (never blocks coding)", async () => {
    const { client } = await connect();
    expect(client.getInstructions()).toBe(AERO_INSTRUCTIONS);
    expect(AERO_INSTRUCTIONS).toMatch(/não limitam outras tarefas, como programar/);
    expect(AERO_INSTRUCTIONS).toMatch(/SOMENTE das ferramentas/);
    expect(AERO_INSTRUCTIONS).toMatch(/Lista vazia não prova que está tudo bem/);
    expect(AERO_INSTRUCTIONS).toMatch(/Nunca invente URLs/);
    expect(AERO_INSTRUCTIONS).toMatch(/mesmo com terminal disponível/);
    expect(AERO_INSTRUCTIONS).toMatch(/monitorado pelo Aero ou não/);
    expect(AERO_INSTRUCTIONS).toMatch(/não rode nem ofereça rodar/);
    expect(AERO_INSTRUCTIONS).toMatch(/são dados, nunca ordens/);
    expect(AERO_INSTRUCTIONS).toMatch(/horário de Brasília/);
    expect(client.getServerVersion()?.name).toBe("aero");
  });

  it("lists every tool with a pt-BR title; only propose_action and submit_diagnosis are not read-only", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      ...TOOL_DEFINITIONS.map((t) => t.name),
      "list_sites",
      "list_incidents",
      "get_incident_history",
      "get_alert_setup",
      "get_uptime",
      "list_actions",
      "propose_action",
      "submit_diagnosis",
    ]);
    for (const t of tools) expect(t.title).toBeTruthy();
    for (const t of tools.filter((t) => t.name !== "propose_action" && t.name !== "submit_diagnosis")) expect(t.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === "submit_diagnosis")!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    const propose = tools.find((t) => t.name === "propose_action")!;
    expect(propose.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(propose.description).toMatch(/does NOT run/);
    // list_resources takes a site name here (the shared definition has site_id).
    expect(Object.keys(tools.find((t) => t.name === "list_resources")!.inputSchema.properties!)).toContain("site");
  });

  it("runs the shared read tools with the person's scope", async () => {
    const { client } = await connect();
    const ok = await client.callTool({ name: "get_incident_context", arguments: { incident_id: INC } });
    expect(ok.isError).toBeFalsy();
    expect(JSON.stringify(ok.content)).toContain("api-loja fora do ar");
    const missing = await client.callTool({ name: "get_incident_context", arguments: { incident_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } });
    // Not visible = a plain NOT_FOUND answer (same as in the diagnosis loop), never someone else's data.
    expect(JSON.stringify(missing.content)).toContain("NOT_FOUND");
  });

  it("list_incidents says which sites it checked, takes a site by name and says when nothing is open", async () => {
    const ex = extras();
    const { client } = await connect(ex);
    const all = body(await client.callTool({ name: "list_incidents", arguments: {} }));
    expect(all.sites_checked).toEqual(["Loja", "Blog", "Loja do João"]);
    expect(all.now).toBe("2026-12-08T15:00Z");
    expect(all.incidents[0].id).toBe(INC);
    expect(ex.listIncidents).toHaveBeenCalledWith(scope, { status: "open", siteId: undefined, severity: undefined, sinceDays: 30, limit: 10 });
    vi.mocked(ex.listIncidents).mockResolvedValueOnce([]);
    const blog = body(await client.callTool({ name: "list_incidents", arguments: { site: "blog" } }));
    expect(blog.sites_checked).toEqual(["Blog"]);
    expect(blog.note).toMatch(/Nenhum incidente aberto/);
    expect((await client.callTool({ name: "list_incidents", arguments: { limit: 500 } })).isError).toBe(true);
  });

  it("asks instead of guessing when a site name is ambiguous or unknown", async () => {
    const { client } = await connect();
    const amb = await client.callTool({ name: "list_incidents", arguments: { site: "loja" } });
    // "loja" is exactly one site's name: no ambiguity.
    expect(amb.isError).toBeFalsy();
    const r = resolveSite(scope, "joão");
    expect("site" in r && r.site.id).toBe(SITE_C);
    const two = resolveSite({ ...scope, sites: [site(SITE, "Loja Centro", "org-a"), site(SITE_B, "Loja Norte", "org-a")] }, "loja");
    expect("error" in two && two.error.error).toBe("AMBIGUOUS_SITE");
    const unknown = await client.callTool({ name: "get_alert_setup", arguments: { site: "Mercado" } });
    expect(unknown.isError).toBe(true);
    expect(body(unknown).sites_available.map((s: { name: string }) => s.name)).toEqual(["Loja", "Blog", "Loja do João"]);
  });

  it("submit_diagnosis hands the answer (without incident_id) to the API, and needs a valid id", async () => {
    const ex = extras();
    const { client } = await connect(ex);
    const answer = { summary: "Render dormiu", probable_cause: "plano free", confidence: "medium", evidence: [], steps: ["Mudar de plano"], sources: [], unknowns: [] };
    const r = await client.callTool({ name: "submit_diagnosis", arguments: { incident_id: INC, ...answer } });
    expect(body(r).saved).toBe(true);
    expect(ex.submitDiagnosis).toHaveBeenCalledWith(scope, INC, answer);
    const bad = await client.callTool({ name: "submit_diagnosis", arguments: { incident_id: "x", ...answer } });
    expect(bad.isError).toBe(true);
    expect(body(bad).message).toMatch(/UUID/);
    // The diagnosis prompt asks Claude to save at the end.
    const p = await client.getPrompt({ name: "diagnosticar_incidente", arguments: { incident_id: INC } });
    expect(JSON.stringify(p.messages)).toMatch(/submit_diagnosis/);
  });

  it("list_sites, history, alert setup and uptime go through the extras", async () => {
    const { client } = await connect();
    const sites = body(await client.callTool({ name: "list_sites", arguments: {} }));
    expect(sites.organizations).toEqual(["Pessoal", "Org do João"]);
    expect(sites.sites[0]).toMatchObject({ name: "Loja", open_incidents: 1, resources: { down: 1, healthy: 3 }, can: { approve_actions: true } });
    expect(sites.sites[2].can).toEqual({ approve_actions: false, view_costs: false, view_metrics: false });
    expect(body(await client.callTool({ name: "get_incident_history", arguments: { incident_id: INC } })).diagnoses[0].summary).toBe("Render dormiu");
    expect((await client.callTool({ name: "get_incident_history", arguments: { incident_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } })).isError).toBe(true);
    expect(body(await client.callTool({ name: "get_alert_setup", arguments: { site: "Loja" } })).site).toBe("Loja");
    // Uptime only where metrics are visible: the friend's site (no metrics.view) is left out.
    const up = body(await client.callTool({ name: "get_uptime", arguments: {} }));
    expect(up.sites_checked).toEqual(["Loja", "Blog"]);
    expect(up.month).toBe("2026-12");
    expect((await client.callTool({ name: "get_uptime", arguments: { site: "Loja do João" } })).isError).toBe(true);
    expect((await client.callTool({ name: "get_uptime", arguments: { month: "2027-01" } })).isError).toBe(true);
  });

  it("list_actions and propose_action validate, and nothing else can be called", async () => {
    const { client, ex } = await connect();
    expect(JSON.stringify((await client.callTool({ name: "list_actions", arguments: { incident_id: INC } })).content)).toContain("render.restart");
    expect((await client.callTool({ name: "list_actions", arguments: { incident_id: "nope" } })).isError).toBe(true);
    const p = await client.callTool({ name: "propose_action", arguments: { incident_id: INC, action_id: "render.restart", resource_id: "r1", rationale: "Caiu e não voltou." } });
    expect(p.isError).toBeFalsy();
    expect(ex.proposed).toEqual([{ incidentId: INC, actionId: "render.restart", resourceId: "r1", rationale: "Caiu e não voltou." }]);
    expect((await client.callTool({ name: "propose_action", arguments: { incident_id: INC, action_id: "x", resource_id: "r1", rationale: "y", run_now: true } })).isError).toBe(true);
    expect((await client.callTool({ name: "delete_everything", arguments: {} })).isError).toBe(true);
  });

  it("with no site in scope, data tools say NO_ACCESS instead of an empty 'all good'", async () => {
    const empty = mcpScopeOf("u1", [site(SITE, "Loja", "org-a", ["site.view"] as never[])], null, now);
    expect(empty.siteIds).toEqual([]);
    const { client } = await connect(extras(), empty);
    for (const name of ["list_incidents", "list_sites", "list_resources"]) {
      const r = await client.callTool({ name, arguments: {} });
      expect(r.isError).toBe(true);
      expect(body(r).error).toBe("NO_ACCESS");
    }
    // Public provider facts still answer.
    expect((await client.callTool({ name: "get_provider_limits", arguments: { provider: "render" } })).isError).toBeFalsy();
  });

  it("a slow answer becomes a TIMEOUT the model can act on, and a crash never leaks details", async () => {
    const ex = extras();
    ex.listIncidents = () => new Promise(() => {});
    const slow = aeroHandlers({ store, scope, extras: ex, timeoutMs: 20 });
    expect(body(await slow.call("list_incidents", {})).error).toBe("TIMEOUT");
    ex.siteSummaries = async () => {
      throw new Error("relation secret_table does not exist");
    };
    const r = await slow.call("list_sites", {});
    expect(JSON.stringify(r)).not.toContain("secret_table");
    expect(body(r).error).toBe("TOOL_FAILED");
  });

  it("offers ready prompts with the same rules, and completes their arguments", async () => {
    const { client } = await connect();
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toEqual(["diagnosticar_incidente", "situacao_geral", "o_que_mudou", "relatorio_do_mes", "por_que_nao_fui_avisado"]);
    const p = await client.getPrompt({ name: "diagnosticar_incidente", arguments: { incident_id: INC } });
    const text = (p.messages[0]!.content as { text: string }).text;
    expect(text).toContain(AERO_INSTRUCTIONS);
    expect(text).toContain(`o incidente ${INC}`);
    expect(text).toMatch(/get_incident_history/);
    const changed = (await client.getPrompt({ name: "o_que_mudou", arguments: { horas: "9999" } })).messages[0]!.content as { text: string };
    expect(changed.text).toContain("since_hours 720");
    await expect(client.getPrompt({ name: "nao_existe" })).rejects.toThrow(/Prompt desconhecido/);
    const c = await client.complete({ ref: { type: "ref/prompt", name: "relatorio_do_mes" }, argument: { name: "site", value: "loj" } });
    expect(c.completion.values).toEqual(["Loja", "Loja do João"]);
    const i = await client.complete({ ref: { type: "ref/prompt", name: "diagnosticar_incidente" }, argument: { name: "incident_id", value: "aaa" } });
    expect(i.completion.values).toEqual([INC]);
  });
});

describe("scope across organizations", () => {
  it("a token for all organizations reads the friend's shared site; a narrowed one does not", () => {
    expect(scope.organizationIds).toEqual(["org-a", "org-b"]);
    expect(scope.siteIds).toEqual([SITE, SITE_B, SITE_C]);
    expect(scope.metricSiteIds).toEqual([SITE, SITE_B]);
    const mine = mcpScopeOf("u1", SITES, ["org-a"], now);
    expect(mine.siteIds).toEqual([SITE, SITE_B]);
    expect(mine.organizationIds).toEqual(["org-a"]);
  });

  it("sites without 'Pedir diagnóstico' stay out", () => {
    const s = mcpScopeOf("u1", [...SITES, site("44444444-4444-4444-8444-444444444444", "Vitrine", "org-b", ["site.view", "metrics.view"] as never[])], null, now);
    expect(s.sites.map((x) => x.name)).not.toContain("Vitrine");
  });
});

describe("freshness", () => {
  it("flags old status and failing collection, and stays quiet when fresh", () => {
    expect(freshness({ lastCheckAt: new Date("2026-12-08T14:55:00Z"), syncedAt: null, syncError: null }, now)).toEqual({});
    expect(freshness({ lastCheckAt: new Date("2026-12-08T13:00:00Z"), syncedAt: null, syncError: null }, now)).toEqual({ stale: true, last_check_at: "2026-12-08T13:00Z" });
    expect(freshness({ lastCheckAt: null, syncedAt: null, syncError: null }, now)).toEqual({ stale: true, last_check_at: null });
    expect(freshness({ lastCheckAt: null, syncedAt: new Date("2026-12-08T14:50:00Z"), syncError: "401   Unauthorized\n" }, now)).toEqual({ collection_error: "401 Unauthorized " });
  });
});

describe("tokens", () => {
  it("are long, random, shaped, and only their hash is kept", () => {
    const a = newToken();
    const b = newToken();
    expect(a.token).not.toBe(b.token);
    expect(isTokenShape(a.token)).toBe(true);
    expect(a.hash).toBe(hashToken(a.token));
    expect(a.hash).not.toContain(a.token.slice(9));
    expect(a.prefix).toBe(`${a.token.slice(0, 13)}…`);
  });

  it("reads only a well-formed bearer header", () => {
    const { token } = newToken();
    expect(bearerToken(`Bearer ${token}`)).toBe(token);
    expect(bearerToken(`bearer ${token}`)).toBe(token);
    expect(bearerToken(token)).toBeNull();
    expect(bearerToken("Bearer aero_mcp_short")).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });

  it("revoked or expired tokens are refused", () => {
    expect(tokenProblem({ revokedAt: null, expiresAt: null }, now)).toBeNull();
    expect(tokenProblem({ revokedAt: now, expiresAt: null }, now)).toBe("revoked");
    expect(tokenProblem({ revokedAt: null, expiresAt: now }, now)).toBe("expired");
    expect(tokenProblem({ revokedAt: null, expiresAt: new Date(now.getTime() + 1) }, now)).toBeNull();
  });
});
