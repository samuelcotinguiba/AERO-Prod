import { describe, expect, it } from "vitest";
import { atlasConnector, clusterHosts, mapCluster, parseAtlasCreds, type AtlasCluster, type AtlasProcess } from "./atlas";
import { azureConnector, mapAzureCosts, mapSite, mapVm, parseAzureCreds } from "./azure";

const now = new Date("2026-12-28T12:10:00Z");
const window = { start: new Date("2026-12-28T12:00:00Z"), end: new Date("2026-12-28T12:05:00Z") };
type Call = { url: string; init: RequestInit };
type Route = unknown | ((c: Call) => { status: number; body: unknown });

function fake(routes: [string, Route][]) {
  const calls: Call[] = [];
  const impl = (async (u: string, init: RequestInit) => {
    const c = { url: String(u), init };
    calls.push(c);
    const hit = routes.find(([k]) => c.url.includes(k));
    if (!hit) return new Response("{}", { status: 404 });
    const { status, body } = typeof hit[1] === "function" ? (hit[1] as (c: Call) => { status: number; body: unknown })(c) : { status: 200, body: hit[1] };
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

/* ───────────── Azure ───────────── */

const SUB = "11111111-2222-3333-4444-555555555555";
const creds = { tenantId: "aaaaaaaa-0000-0000-0000-000000000001", clientId: "aaaaaaaa-0000-0000-0000-000000000002", clientSecret: "s3cr3t~value", subscriptionId: SUB };
const vmId = `/subscriptions/${SUB}/resourceGroups/Prod/providers/Microsoft.Compute/virtualMachines/api`;
const siteId = `/subscriptions/${SUB}/resourceGroups/Prod/providers/Microsoft.Web/sites/loja`;
const power = (code: string) => ({ id: vmId.toUpperCase(), name: "api", properties: { instanceView: { statuses: [{ code: "ProvisioningState/succeeded" }, { code }] } } });
const vm = { id: vmId, name: "api", location: "brazilsouth", properties: { hardwareProfile: { vmSize: "Standard_B1s" }, provisioningState: "Succeeded" } };
const site = { id: siteId, name: "loja", kind: "app,linux", location: "brazilsouth", properties: { state: "Running", enabled: true, availabilityState: "Normal", usageState: "Normal", defaultHostName: "loja.azurewebsites.net" } };
const point = (over: object) => ({ timeStamp: "2026-12-28T12:00:00Z", ...over });
const costs = { properties: { columns: [{ name: "Cost", type: "Number" }, { name: "ServiceName", type: "String" }, { name: "Currency", type: "String" }], rows: [[40, "Virtual Machines", "BRL"], [14, "Storage", "BRL"]] } };
const azureRoutes = (over: [string, Route][] = []): [string, Route][] => [
  ...over,
  ["oauth2/v2.0/token", { access_token: "tok" }],
  ["Microsoft.Insights/metrics", (c: Call) => ({ status: 200, body: { value: c.url.includes("microsoft.web") ? [{ name: { value: "Requests" }, timeseries: [{ data: [point({ total: 30 })] }] }, { name: { value: "HttpResponseTime" }, timeseries: [{ data: [point({ average: 0.25 })] }] }] : [{ name: { value: "Percentage CPU" }, timeseries: [{ data: [point({ average: 12.5 }), point({ timeStamp: "2026-12-28T12:05:00Z", average: 99 }), { timeStamp: "2026-12-28T12:00:00Z" }] }] }, { name: { value: "Available Memory Percentage" }, timeseries: [{ data: [point({ average: 30 })] }] }] } })],
  ["CostManagement/query", costs],
  ["statusOnly=true", { value: [power("PowerState/running")] }],
  ["virtualMachines?", { value: [vm] }],
  ["Microsoft.Web/sites?", { value: [site] }],
  [`subscriptions/${SUB}?`, { displayName: "Pay-As-You-Go" }],
];

describe("Azure", () => {
  it("checks the typed key before any network call", () => {
    expect(parseAzureCreds({ ...creds, clientId: ` ${creds.clientId} ` })).toEqual({ ok: true, value: creds });
    expect(parseAzureCreds({ ...creds, clientSecret: creds.clientId })).toMatchObject({ ok: false, error: expect.stringContaining("Valor") });
    expect(parseAzureCreds({ ...creds, subscriptionId: "minha" })).toMatchObject({ ok: false });
  });

  it("reads VMs, apps, metrics and cost, joining ids whatever their case", async () => {
    const f = fake(azureRoutes());
    const r = await azureConnector(f.impl).sync(creds, { window, wantCost: true, now });
    expect(r.account).toBe("Pay-As-You-Go");
    expect(r.resources.map((x) => [x.kind, x.name, x.status])).toEqual([["azure.vm", "api", "healthy"], ["azure.webapp", "loja", "healthy"]]);
    expect(r.metrics.map((m) => [m.name, m.value]).sort()).toEqual([["cpu.percent", 12.5], ["http.requests", 30], ["http.response_ms", 250], ["mem.percent", 70]]);
    expect(r.metrics.every((m) => r.resources.some((x) => x.externalId === m.externalId))).toBe(true);
    expect(r.cost).toMatchObject({ currency: "BRL", monthToDate: 54, byService: [{ name: "Virtual Machines", amount: 40 }, { name: "Storage", amount: 14 }] });
    expect(r.usage).toEqual({ azureMetricCalls: 2 });
    expect(r.warnings).toEqual([]);
    // Only reads: the POSTs are the login and the cost query.
    expect(f.calls.filter((c) => c.init.method === "POST").map((c) => new URL(c.url).pathname.split("/").at(-1))).toEqual(["token", "query"]);
  });

  it("stopped machines sleep without alert; one stopped but still billed says so", () => {
    expect(mapVm(vm, power("PowerState/deallocated"))).toMatchObject({ status: "sleeping", meta: { billedWhileStopped: undefined } });
    expect(mapVm(vm, power("PowerState/stopped"))).toMatchObject({ status: "sleeping", meta: { billedWhileStopped: true } });
    expect(mapVm(vm, undefined).status).toBe("unknown");
  });

  it("app states", () => {
    const s = (p: object) => mapSite({ ...site, properties: { ...site.properties, ...p } });
    expect(s({ state: "Stopped" }).status).toBe("sleeping");
    expect(s({ usageState: "Exceeded", state: "Stopped" })).toMatchObject({ status: "down", meta: { lastError: expect.stringContaining("cota") } });
    expect(s({ availabilityState: "Limited" }).status).toBe("degraded");
    expect(mapSite({ ...site, kind: "functionapp,linux" }).kind).toBe("azure.function");
  });

  it("a failed listing never makes resources look deleted", async () => {
    const f = fake(azureRoutes([["Microsoft.Web/sites?", () => ({ status: 500, body: {} })]]));
    const r = await azureConnector(f.impl).sync(creds, { window: null, now });
    expect(r.incomplete).toBe(true);
    expect(r.resources).toHaveLength(1);
  });

  it("no cost permission is a warning; no role on the subscription or a bad secret stops with the fix", async () => {
    const noCost = await azureConnector(fake(azureRoutes([["CostManagement", () => ({ status: 403, body: {} })]])).impl).sync(creds, { window: null, wantCost: true, now });
    expect(noCost.cost).toBeNull();
    expect(noCost.warnings[0]).toContain("Cost Management Reader");
    await expect(azureConnector(fake(azureRoutes([[`subscriptions/${SUB}?`, () => ({ status: 403, body: {} })]])).impl).sync(creds, { window: null, now })).rejects.toThrow(/função Leitor/);
    const bad = azureConnector(fake([["token", () => ({ status: 401, body: { error: "invalid_client" } })]]).impl).sync(creds, { window: null, now });
    await expect(bad).rejects.toMatchObject({ kind: "auth" });
    await expect(bad).rejects.not.toThrow(creds.clientSecret);
  });

  it("never sends the token to another host through nextLink", async () => {
    const f = fake(azureRoutes([["virtualMachines?api-version=2024-07-01", { value: [vm], nextLink: "https://evil.test/next" }]]));
    await azureConnector(f.impl).sync(creds, { window: null, now });
    expect(f.calls.some((c) => c.url.includes("evil.test"))).toBe(false);
  });

  it("cost columns are found by name, in any order", () => {
    const r = mapAzureCosts([{ properties: { columns: [{ name: "Currency", type: "String" }, { name: "ServiceName", type: "String" }, { name: "PreTaxCost", type: "Number" }], rows: [["USD", "", 2]] } }], now);
    expect(r).toMatchObject({ currency: "USD", monthToDate: 2, byService: [{ name: "Outros", amount: 2 }] });
  });
});

/* ───────────── Atlas ───────────── */

const atlasCreds = { clientId: "mdb_sa_id_1234567890", clientSecret: "mdb_sa_sk_abcdefghij" };
const project = { id: "p1", name: "Loja" };
const dedicated: AtlasCluster = {
  id: "c1",
  name: "Prod",
  stateName: "IDLE",
  paused: false,
  mongoDBVersion: "8.0.4",
  connectionStrings: { standard: "mongodb://prod-shard-00-00.abc.mongodb.net:27017,prod-shard-00-01.abc.mongodb.net:27017/?ssl=true" },
  replicationSpecs: [{ regionConfigs: [{ providerName: "AWS", regionName: "SA_EAST_1", electableSpecs: { instanceSize: "M10", diskSizeGB: 10 } }] }],
};
const free: AtlasCluster = { ...dedicated, id: "c2", name: "Dev", connectionStrings: { standard: "mongodb://ac-x-shard-00-00.zzz.mongodb.net:27017/" }, replicationSpecs: [{ regionConfigs: [{ providerName: "TENANT", backingProviderName: "AWS", regionName: "US_EAST_1", electableSpecs: { instanceSize: "M0" } }] }] };
const node = (host: string, typeName: string, lastPing = "2026-12-28T12:09:00Z"): AtlasProcess => ({ id: `atlas-${host}:27017`, hostname: `atlas-${host}`, port: 27017, userAlias: host, typeName, lastPing });
const primary = node("prod-shard-00-00.abc.mongodb.net", "REPLICA_PRIMARY");
const secondary = node("prod-shard-00-01.abc.mongodb.net", "REPLICA_SECONDARY");
const atlasRoutes = (over: [string, Route][] = []): [string, Route][] => [
  ...over,
  ["/oauth/token", { access_token: "tok" }],
  ["/measurements", { measurements: [["CONNECTIONS", 14], ["OPCOUNTER_QUERY", 3], ["OPCOUNTER_INSERT", 1.5], ["SYSTEM_NORMALIZED_CPU_USER", 20], ["SYSTEM_NORMALIZED_CPU_KERNEL", 5]].map(([name, value]) => ({ name, dataPoints: [{ timestamp: "2026-12-28T12:00:00Z", value }, { timestamp: "2026-12-28T12:01:00Z", value: null }] })) }],
  ["/processes", { results: [primary, secondary, node("ac-x-shard-00-00.zzz.mongodb.net", "REPLICA_PRIMARY")] }],
  ["/flexClusters", { results: [] }],
  ["/clusters", { results: [dedicated, free] }],
  ["/groups?", { results: [project] }],
];

describe("MongoDB Atlas", () => {
  it("refuses a connection string or an old API key, with the way out", () => {
    expect(parseAtlasCreds(atlasCreds)).toEqual({ ok: true, value: atlasCreds });
    expect(parseAtlasCreds({ clientId: "mongodb+srv://u:p@x.mongodb.net", clientSecret: "x" })).toMatchObject({ ok: false, error: expect.stringContaining("não entra no seu banco") });
    expect(parseAtlasCreds({ clientId: "abcdefgh", clientSecret: "x".repeat(36) })).toMatchObject({ ok: false, error: expect.stringContaining("conta de serviço") });
  });

  it("reads clusters and the primary's metrics; CPU only on dedicated clusters", async () => {
    const f = fake(atlasRoutes());
    const r = await atlasConnector(f.impl).sync(atlasCreds, { window, now });
    expect(r.account).toBe("projeto Loja");
    expect(r.resources.map((x) => [x.name, x.status, x.meta?.type])).toEqual([["Prod", "healthy", "M10"], ["Dev", "healthy", "M0"]]);
    expect(r.metrics.filter((m) => m.externalId === "c1").map((m) => [m.name, m.value])).toEqual([["db.connections", 14], ["db.ops_per_sec", 4.5], ["cpu.percent", 25]]);
    const asked = f.calls.filter((c) => c.url.includes("/measurements"));
    expect(asked).toHaveLength(2);
    expect(asked.filter((c) => c.url.includes("CPU"))).toHaveLength(1);
    // Each endpoint has its own version, and nothing is written.
    expect((f.calls.find((c) => c.url.includes("/clusters?"))!.init.headers as Record<string, string>).accept).toBe("application/vnd.atlas.2024-08-05+json");
    expect(f.calls.filter((c) => c.init.method === "POST")).toHaveLength(1);
  });

  it("a dedicated cluster that stops sending metrics needs attention; a quiet free one doesn't", () => {
    const old = [{ ...primary, lastPing: "2026-12-28T11:30:00Z" }];
    expect(mapCluster(dedicated, old, project, false, now)).toMatchObject({ status: "degraded", meta: { lastError: "o cluster não envia métricas há 40 min" } });
    expect(mapCluster(free, old, project, false, now)).toMatchObject({ status: "healthy", meta: { quiet: true, lastError: null } });
  });

  it("paused sleeps; without a primary or repairing needs attention", () => {
    expect(mapCluster({ ...dedicated, paused: true }, [], project, false, now).status).toBe("sleeping");
    expect(mapCluster(dedicated, [secondary], project, false, now)).toMatchObject({ status: "degraded", meta: { lastError: expect.stringContaining("primário") } });
    expect(mapCluster({ ...dedicated, stateName: "REPAIRING" }, [primary], project, false, now).status).toBe("degraded");
    expect(mapCluster({ ...dedicated, stateName: "UPDATING" }, [primary], project, false, now).status).toBe("healthy");
  });

  it("an IP block says what to do; a failed listing never deletes", async () => {
    const blocked = atlasConnector(fake(atlasRoutes([["/groups?", () => ({ status: 403, body: { errorCode: "IP_ADDRESS_NOT_ON_ACCESS_LIST" } })]])).impl).sync(atlasCreds, { window: null, now });
    await expect(blocked).rejects.toThrow(/lista de acesso da API/);
    const partial = await atlasConnector(fake(atlasRoutes([["/flexClusters", () => ({ status: 500, body: {} })]])).impl).sync(atlasCreds, { window: null, now });
    expect(partial).toMatchObject({ incomplete: true, resources: [{ name: "Prod" }, { name: "Dev" }] });
  });

  it("reads hosts from the connection string", () => {
    expect([...clusterHosts(dedicated)]).toEqual(["prod-shard-00-00.abc.mongodb.net:27017", "prod-shard-00-01.abc.mongodb.net:27017"]);
    expect(clusterHosts({})).toEqual(new Set());
  });
});
