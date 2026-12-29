import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, effectivePermissions } from "@aero/permissions";
import { compact, providerCard, resourceDetail, sparkline, type HourlyMap, type StatsMap } from "./cloud-view";
import { canManageIntegration } from "./routes/integrations";

const stat = (total: number, last = total) => ({ total, avg: total, last });

describe("who manages a cloud integration", () => {
  const integ = { organizationId: "org1", siteId: "loja" };
  const owner = { siteId: "blog", organizationId: "org1", isOrgOwner: true, permissions: [...ALL_PERMISSIONS] };
  const dev = (siteId: string, extra: "integrations.manage"[] = []) => ({
    siteId,
    organizationId: "org1",
    isOrgOwner: false,
    permissions: [...effectivePermissions({ role: "developer", grants: extra })],
  });

  it("the organization owner, from any site", () => expect(canManageIntegration(owner, integ)).toBe(true));
  it("someone with integrations.manage on the site it was connected from", () => expect(canManageIntegration(dev("loja", ["integrations.manage"]), integ)).toBe(true));
  it("not the same person from another site (can't pull resources across sites)", () => expect(canManageIntegration(dev("blog", ["integrations.manage"]), integ)).toBe(false));
  it("not a developer without integrations.manage", () => expect(canManageIntegration(dev("loja"), integ)).toBe(false));
  it("never across organizations, even as owner", () => expect(canManageIntegration({ ...owner, organizationId: "org2" }, integ)).toBe(false));
});

describe("resource line", () => {
  const ec2 = { kind: "ec2.instance", name: "api-prod", status: "healthy" as const, meta: { type: "t3.small" } };
  it("shows numbers only with metrics.view", () => {
    const s = new Map([["cpu.percent", stat(0, 41.6)]]);
    expect(resourceDetail(ec2, s, true)).toBe("CPU 42%");
    expect(resourceDetail(ec2, s, false)).toBe("t3.small");
  });
  it("Cloudflare: requests and cache hit over 24 h", () => {
    const s = new Map([
      ["cf.requests", stat(12_400)],
      ["cf.cached_requests", stat(8_060)],
      ["cf.errors_5xx", stat(0)],
    ]);
    expect(resourceDetail({ kind: "cloudflare.zone", name: "loja", status: "healthy", meta: {} }, s, true)).toBe("12,4 mil req/24 h · cache 65%");
  });
  it("HTTP endpoint: availability over 24 h and the latest answer (or the error)", () => {
    const s = new Map([["http.up", { total: 287, avg: 0.9965, last: 1 }]]);
    expect(resourceDetail({ kind: "http.endpoint", name: "loja", status: "healthy", meta: { lastLatencyMs: 812 } }, s, true)).toBe("99,6% no ar em 24 h · 812 ms");
    expect(resourceDetail({ kind: "http.endpoint", name: "loja", status: "down", meta: { lastError: "conexão recusada" } }, s, true)).toBe("99,6% no ar em 24 h · conexão recusada");
    expect(resourceDetail({ kind: "http.endpoint", name: "loja", status: "down", meta: { lastError: "conexão recusada" } }, s, false)).toBe("conexão recusada");
  });
  it("paused Supabase explains the free plan instead of alarming", () => {
    expect(resourceDetail({ kind: "supabase.project", name: "staging", status: "sleeping", meta: {} }, undefined, true)).toContain("plano free");
  });
  it("Azure: numbers for a running VM, and a warning when a stopped one is still billed", () => {
    const vm = { kind: "azure.vm", name: "api", status: "healthy" as const, meta: { type: "Standard_B2s" } };
    expect(resourceDetail(vm, new Map([["cpu.percent", stat(0, 12.4)], ["mem.percent", stat(0, 61)]]), true)).toBe("CPU 12% · memória 61%");
    expect(resourceDetail(vm, undefined, false)).toBe("Standard_B2s");
    expect(resourceDetail({ ...vm, status: "sleeping", meta: { billedWhileStopped: true } }, undefined, true)).toContain("continua cobrando");
    expect(resourceDetail({ kind: "azure.webapp", name: "site", status: "healthy", meta: {} }, new Map([["http.requests", stat(1_250)], ["http.5xx", stat(3)]]), true)).toBe("1,3 mil req/24 h · 3 erros 5xx");
  });
  it("Atlas: connections and operations; numbers hidden without metrics.view", () => {
    const c = { kind: "atlas.cluster", name: "catalogo", status: "healthy" as const, meta: { type: "M0", version: "8.0.4" } };
    const s = new Map([["db.connections", stat(0, 14)], ["db.ops_per_sec", stat(0, 2.5)]]);
    expect(resourceDetail(c, s, true)).toBe("14 conexões · 2,5 op/s");
    expect(resourceDetail(c, s, false)).toBe("M0 · MongoDB 8.0.4");
    expect(resourceDetail({ ...c, status: "sleeping", meta: { free: true } }, undefined, true)).toContain("30 dias sem conexão");
  });
  it("resources gone from the provider say so", () => {
    expect(resourceDetail({ ...ec2, status: "unknown", meta: { missingSince: "2026-11-27" } }, undefined, true)).toContain("não encontrado");
  });
  it("compact numbers in Portuguese", () => {
    expect(compact(950)).toBe("950");
    expect(compact(1_250)).toBe("1,3 mil");
    expect(compact(2_400_000)).toBe("2,4 mi");
  });
});

describe("provider card", () => {
  const base = { provider: "aws", integrationStatus: "healthy" as const, lastError: null, failing: false, lastSyncAt: new Date(), stats: new Map() as StatsMap, withNumbers: true };
  const r = (id: string, kind: string, status: "healthy" | "down" | "degraded" | "sleeping", region = "us-east-1") => ({ id, kind, name: id, status, region, meta: {} });

  it("all fine: counts per kind", () => {
    const c = providerCard({ ...base, resources: [r("a", "ec2.instance", "healthy"), r("b", "ec2.instance", "healthy"), r("c", "rds.instance", "healthy")] });
    expect(c).toMatchObject({ status: "healthy", headline: "2 EC2 · 1 RDS", issues: 0, region: "us-east-1" });
  });
  it("a problem leads the headline", () => {
    const c = providerCard({ ...base, resources: [r("a", "ec2.instance", "healthy"), r("loja-db", "rds.instance", "down")] });
    expect(c).toMatchObject({ status: "down", headline: "loja-db · fora do ar", issues: 1 });
  });
  it("Cloudflare with R2: buckets and total size next to the zones (only buckets: no '0 zonas')", () => {
    const b = (id: string, sizeBytes: number) => ({ ...r(id, "cloudflare.r2_bucket", "healthy", "América do Sul"), meta: { sizeBytes, objects: 3 } });
    const cf = { ...base, provider: "cloudflare" };
    expect(providerCard({ ...cf, resources: [b("fotos", 1024 ** 3), b("backup", 512 * 1024 ** 2)] }).headline).toBe("2 buckets R2 · 1,5 GB");
    expect(providerCard({ ...cf, resources: [r("loja.com", "cloudflare.zone", "healthy", "global"), b("fotos", 1024)] }).headline).toBe("1 zona · 0 req/24 h · 1 bucket R2 · 1 KB");
    expect(providerCard({ ...cf, withNumbers: false, resources: [b("fotos", 1024)] }).headline).toBe("1 bucket R2");
    const s = new Map([["r2.class_b", stat(1500)], ["r2.class_a", stat(20)]]);
    expect(resourceDetail({ kind: "cloudflare.r2_bucket", name: "fotos", status: "healthy", meta: { sizeBytes: 2048, objects: 1 } }, s, true)).toBe("2 KB · 1 objeto · 1,5 mil operações/24 h");
    expect(resourceDetail({ kind: "cloudflare.r2_bucket", name: "fotos", status: "healthy", meta: { sizeBytes: 2048 } }, s, false)).toBe("bucket R2");
  });
  it("Render: the problem first, else deploy + requests + free plan; card counts services", () => {
    const line = (meta: Record<string, unknown>, st?: Map<string, ReturnType<typeof stat>>, withNumbers = true) =>
      resourceDetail({ kind: "render.web_service", name: "loja", status: "healthy", meta }, st, withNumbers);
    expect(line({ lastError: "o servidor caiu (OOM)", deploy: { status: "live" } })).toBe("o servidor caiu (OOM)");
    expect(line({ deploy: { status: "live" }, free: true }, new Map([["render.requests", stat(2400)]]))).toBe("deploy no ar · 2,4 mil req/24 h · plano free (dorme sem acesso)");
    expect(line({ deploy: { status: "live" } }, new Map([["render.requests", stat(2400)]]), false)).toBe("deploy no ar");
    expect(resourceDetail({ kind: "render.web_service", name: "x", status: "sleeping", meta: {} }, undefined, true)).toBe("suspenso por você no Render");
    const rn = { ...base, provider: "render" };
    const svc = (id: string, status: "healthy" | "sleeping") => r(id, "render.web_service", status, "oregon");
    expect(providerCard({ ...rn, resources: [svc("loja", "healthy"), svc("velho", "sleeping")] })).toMatchObject({ headline: "2 serviços", note: "1 suspenso por você, sem alerta" });
    const asleep = { ...svc("ourives", "sleeping"), meta: { asleep: true } };
    expect(providerCard({ ...rn, resources: [asleep, svc("velho", "sleeping")] }).note).toBe("1 dormindo (plano free) · 1 suspenso por você, sem alerta");
    expect(resourceDetail({ kind: "render.web_service", name: "ourives", status: "sleeping", meta: { asleep: true } }, undefined, true)).toBe("dormindo · plano free, acorda no próximo acesso");
  });
  it("refused credentials show the reason on the card", () => {
    const c = providerCard({
      ...base,
      integrationStatus: "down",
      failing: true,
      lastError: "A AWS recusou a chave.",
      // Resources still show their last known state: the failure must win anyway.
      resources: [r("a", "ec2.instance", "healthy")],
    });
    expect(c).toMatchObject({ status: "down", headline: "A AWS recusou a chave." });
  });
  it("a resource down plus partial warnings is not a failed key", () => {
    const c = providerCard({ ...base, integrationStatus: "down", lastError: "Sem permissão para ver custos.", resources: [r("db", "rds.instance", "down")] });
    expect(c).toMatchObject({ status: "down", headline: "db · fora do ar", note: "aviso: Sem permissão para ver custos." });
  });
  it("stopped on purpose = sleeping note, no alarm", () => {
    const c = providerCard({ ...base, resources: [r("a", "ec2.instance", "healthy"), r("b", "ec2.instance", "sleeping")] });
    expect(c.status).toBe("healthy");
    expect(c.note).toContain("sem alerta");
  });
  it("partial permission problems surface as a note", () => {
    const c = providerCard({ ...base, lastError: "Sem permissão para ver custos (ce:GetCostAndUsage). · outra", resources: [r("a", "ec2.instance", "healthy")] });
    expect(c.note).toBe("aviso: Sem permissão para ver custos (ce:GetCostAndUsage).");
  });
  it("before the first sync it says so", () => {
    expect(providerCard({ ...base, lastSyncAt: null, resources: [r("a", "ec2.instance", "healthy")] }).headline).toContain("primeira coleta");
  });
});

describe("sparkline", () => {
  const series = (vals: (number | null)[]) => ({ sum: vals, avg: vals });
  const pad = (v: (number | null)[]) => [...Array<number | null>(24 - v.length).fill(null), ...v];
  it("adds counters across zones and fills gaps with zero", () => {
    const h: HourlyMap = new Map([
      ["z1", new Map([["cf.requests", series(pad([10, null, 30]))]])],
      ["z2", new Map([["cf.requests", series(pad([5, 5, 5]))]])],
    ]);
    expect(sparkline("cloudflare", ["z1", "z2"], h).slice(-3)).toEqual([15, 5, 35]);
  });
  it("averages gauges (CPU) and carries the last value over gaps", () => {
    const h: HourlyMap = new Map([
      ["a", new Map([["cpu.percent", series(pad([40, null, 60]))]])],
      ["b", new Map([["cpu.percent", series(pad([20, null, 20]))]])],
    ]);
    expect(sparkline("aws", ["a", "b"], h).slice(-3)).toEqual([30, 30, 40]);
  });
  it("AWS without CPU falls back to Lambda invocations; nothing at all = flat line", () => {
    const h: HourlyMap = new Map([["f", new Map([["lambda.invocations", series(pad([3]))]])]]);
    expect(sparkline("aws", ["f"], h).at(-1)).toBe(3);
    expect(sparkline("aws", ["x"], new Map())).toEqual([0, 0]);
  });
});

describe("resourceDetail · Oracle storage and Always Free", () => {
  const r = (kind: string, meta: Record<string, unknown>, status: "healthy" | "degraded" = "healthy") => resourceDetail({ kind, name: "x", status, meta }, undefined, false);
  it("disks and buckets show their size even without metrics.view", () => {
    expect(r("oci.boot_volume", { sizeGb: 47, compartment: "prod" })).toBe("47 GB · compartimento prod");
    expect(r("oci.bucket", { sizeBytes: 3.5 * 1024 ** 3, objects: 1, public: false })).toBe("3,5 GB · 1 objeto · privado");
    expect(r("oci.bucket", { sizeBytes: 5 * 1024 ** 2, objects: 1200, public: false })).toBe("5 MB · 1.200 objetos · privado");
    expect(r("oci.bucket", { public: true, note: "bucket público: qualquer pessoa com o endereço lê os arquivos" }, "degraded")).toMatch(/público/);
  });
  it("Always Free: the problem first, else each item used/limit", () => {
    const items = [
      { key: "a1Ocpus", used: 2, limit: 2, unit: "OCPU" },
      { key: "volumeGb", used: 144, limit: 200, unit: "GB" },
      { key: "objectGb", used: 3.5, limit: 20, unit: "GB" },
    ];
    expect(r("oci.free_tier", { items })).toBe("A1 2/2 · discos 144/200 GB · Object Storage 3,5/20 GB");
    expect(r("oci.free_tier", { items, note: "Discos perto do limite grátis (185 de 200 GB)" }, "degraded")).toMatch(/^Discos perto/);
  });
});

