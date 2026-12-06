import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { crossesHour, freeTierUsage, mapOciBuckets, mapOciMetrics, mapOciVolumes, mapOracle, ociError, ociInstanceStatus, ociVolumeStatus, oracleConnector, parseOracleCreds, type OciApi, type OracleCreds } from "./oracle";

// A throwaway key made for the test (never a real one).
const { privateKey: pem } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

const TENANCY = "ocid1.tenancy.oc1..aaaaaaaatenancy";
const USER = "ocid1.user.oc1..aaaaaaaauser";
const FP = "12:34:56:78:9a:bc:de:f0:12:34:56:78:9a:bc:de:f0";
const COMP = "ocid1.compartment.oc1..aaaaaaaaprod";
const VM1 = "ocid1.instance.oc1.sa-saopaulo-1.aaaaaaaavm1";
const VM2 = "ocid1.instance.oc1.sa-saopaulo-1.aaaaaaaavm2";
const VM3 = "ocid1.instance.oc1.sa-saopaulo-1.aaaaaaaavm3";

const input = { tenancyOcid: TENANCY, userOcid: USER, fingerprint: FP, region: "sa-saopaulo-1", privateKey: pem };

const inst = (over: Record<string, unknown>) =>
  ({ id: VM1, displayName: "aero", lifecycleState: "RUNNING", shape: "VM.Standard.A1.Flex", shapeConfig: { ocpus: 2, memoryInGBs: 12 }, compartmentId: COMP, region: "sa-saopaulo-1", availabilityDomain: "AD-1", ...over }) as never;

describe("parseOracleCreds", () => {
  it("accepts a valid set and rebuilds a PEM whose line breaks became spaces", () => {
    const flat = pem.replace(/\n/g, " ");
    const r = parseOracleCreds({ ...input, privateKey: flat, fingerprint: FP.toUpperCase() });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.fingerprint).toBe(FP);
      expect(r.value.privateKey.startsWith("-----BEGIN PRIVATE KEY-----\n")).toBe(true);
    }
  });
  it("explains each wrong field in Portuguese", () => {
    const err = (over: Record<string, unknown>) => {
      const r = parseOracleCreds({ ...input, ...over });
      return r.ok ? null : r.error;
    };
    expect(err({ tenancyOcid: "abc" })).toMatch(/tenancy/);
    expect(err({ userOcid: TENANCY })).toMatch(/usuário/);
    expect(err({ fingerprint: "12:34" })).toMatch(/fingerprint/);
    expect(err({ region: "São Paulo" })).toMatch(/sa-saopaulo-1/);
    expect(err({ privateKey: "ssh-rsa AAAA" })).toMatch(/BEGIN PRIVATE KEY/);
    expect(err({ privateKey: "-----BEGIN ENCRYPTED PRIVATE KEY-----\nabc\n-----END ENCRYPTED PRIVATE KEY-----" })).toMatch(/senha/);
    expect(err({ privateKey: "-----BEGIN PRIVATE KEY-----\nnotakey\n-----END PRIVATE KEY-----" })).toMatch(/Não consegui ler/);
  });
});

describe("mapping", () => {
  it("instance states: stopped is sleeping (no alert), terminated is dropped", () => {
    expect(ociInstanceStatus("RUNNING")).toBe("healthy");
    expect(ociInstanceStatus("STOPPED")).toBe("sleeping");
    expect(ociInstanceStatus("TERMINATING")).toBe("degraded");
    expect(ociInstanceStatus("PROVISIONING")).toBe("unknown");
    const out = mapOracle("sa-saopaulo-1", [inst({}), inst({ id: VM2, lifecycleState: "TERMINATED" }), inst({ id: VM3, displayName: "", shape: "VM.Standard3.Flex", lifecycleState: "STOPPED" })], new Map([[COMP, "prod"]]));
    expect(out.map((r) => [r.name, r.status])).toEqual([
      ["aero", "healthy"],
      [`instância …${VM3.slice(-6)}`, "sleeping"], // no display name: the tail of the OCID
    ]);
    expect(out[0]!.meta).toMatchObject({ shape: "VM.Standard.A1.Flex", ocpus: 2, memoryGb: 12, compartment: "prod", alwaysFreeShape: true });
    expect(out[1]!.meta).toMatchObject({ alwaysFreeShape: false });
  });
  it("metrics: only known instances, rounded", () => {
    const data = [
      { dimensions: { resourceId: VM1 }, aggregatedDatapoints: [{ timestamp: new Date("2026-12-06T12:00:00Z"), value: 3.14159 }] },
      { dimensions: { resourceId: "ocid1.instance.oc1..other" }, aggregatedDatapoints: [{ timestamp: new Date("2026-12-06T12:00:00Z"), value: 99 }] },
    ] as never;
    expect(mapOciMetrics("cpu.percent", data, new Set([VM1]))).toEqual([{ externalId: VM1, name: "cpu.percent", value: 3.142, ts: new Date("2026-12-06T12:00:00Z") }]);
  });
  it("errors become actionable Portuguese messages", () => {
    expect(ociError({ statusCode: 401, serviceCode: "NotAuthenticated" }, "x").kind).toBe("auth");
    expect(ociError({ statusCode: 404, serviceCode: "NotAuthorizedOrNotFound" }, "listar instâncias").message).toMatch(/política/);
    expect(ociError({ code: "ENOTFOUND" }, "x").kind).toBe("network");
    expect(ociError({ statusCode: 503 }, "x").kind).toBe("network");
  });
});

const BOOT = "ocid1.bootvolume.oc1.sa-saopaulo-1.aaaaaaaaboot1";
const VOL = "ocid1.volume.oc1.sa-saopaulo-1.aaaaaaaavol1";
const vol = (over: Record<string, unknown>) => ({ id: VOL, displayName: "dados", sizeInGBs: 50, lifecycleState: "AVAILABLE", compartmentId: COMP, availabilityDomain: "AD-1", vpusPerGB: 10, ...over }) as never;
const bucket = (over: Record<string, unknown>) => ({ id: "ocid1.bucket.oc1.sa-saopaulo-1.b1", namespace: "ns", name: "aero-backups", compartmentId: COMP, publicAccessType: "NoPublicAccess", storageTier: "Standard", approximateSize: 2 * 1024 ** 3, approximateCount: 31, ...over }) as never;

function fakeApi(over: Partial<OciApi> = {}): OciApi & { queries: string[]; storageCalls: number } {
  const queries: string[] = [];
  const api = {
    queries,
    storageCalls: 0,
    tenancyName: async () => "samuel",
    compartments: async () => [{ id: COMP, name: "prod" }] as never,
    instances: async (c) => (c === COMP ? [inst({}), inst({ id: VM2, displayName: "parada", lifecycleState: "STOPPED" })] : []),
    metrics: async (_ns: string, q: string) => {
      queries.push(q);
      return [{ dimensions: { resourceId: VM1 }, aggregatedDatapoints: [{ timestamp: new Date("2026-12-06T12:00:00Z"), value: 12 }] }] as never;
    },
    volumes: async (c: string) => (c === COMP ? [vol({})] : []),
    bootVolumes: async (c: string) => (c === COMP ? [vol({ id: BOOT, displayName: "aero (Boot Volume)", sizeInGBs: 47 })] : []),
    backups: async (c: string) => (c === COMP ? [{ id: "bk1", lifecycleState: "AVAILABLE" }] : []),
    namespace: async () => {
      api.storageCalls++;
      return "ns";
    },
    buckets: async (_ns: string, c: string) => {
      api.storageCalls++;
      return c === COMP ? ([{ name: "aero-backups", namespace: "ns", compartmentId: COMP }] as never) : [];
    },
    bucket: async () => {
      api.storageCalls++;
      return bucket({});
    },
    ...over,
  } as OciApi & { queries: string[]; storageCalls: number };
  return api;
}

describe("volumes, buckets and Always Free usage", () => {
  it("volume states; terminated dropped; boot volumes first", () => {
    expect(ociVolumeStatus("AVAILABLE")).toBe("healthy");
    expect(ociVolumeStatus("FAULTY")).toBe("down");
    expect(ociVolumeStatus("RESTORING")).toBe("unknown");
    const out = mapOciVolumes("sa-saopaulo-1", [vol({}), vol({ id: "ocid1.volume.oc1..old", lifecycleState: "TERMINATED" })], [vol({ id: BOOT, displayName: "", sizeInGBs: 47 })], new Map([[COMP, "prod"]]));
    expect(out.map((r) => [r.kind, r.name, r.status])).toEqual([
      ["oci.boot_volume", `boot volume …${BOOT.slice(-6)}`, "healthy"],
      ["oci.volume", "dados", "healthy"],
    ]);
    expect(out[1]!.meta).toMatchObject({ sizeGb: 50, compartment: "prod" });
  });
  it("a public bucket asks for attention", () => {
    const [priv, pub] = mapOciBuckets("sa-saopaulo-1", [bucket({}), bucket({ id: "b2", name: "site", publicAccessType: "ObjectRead" })], new Map([[COMP, "prod"]]));
    expect(priv).toMatchObject({ status: "healthy", meta: { sizeBytes: 2 * 1024 ** 3, objects: 31, public: false } });
    expect(pub).toMatchObject({ status: "degraded", meta: { public: true } });
    expect(String(pub!.meta!.note)).toMatch(/público/);
  });
  it("usage: allocated A1 (stopped counts, terminated not), disks, backups and storage against the free limits", () => {
    const disks = mapOciVolumes("r", [vol({ sizeInGBs: 100 })], [vol({ id: BOOT, sizeInGBs: 47 })], new Map());
    const u = freeTierUsage({
      instances: [inst({}), inst({ id: VM2, lifecycleState: "STOPPED", shapeConfig: { ocpus: 0, memoryInGBs: 0 } }), inst({ id: VM3, lifecycleState: "TERMINATED" }), inst({ id: "m1", shape: "VM.Standard.E2.1.Micro", shapeConfig: { ocpus: 1, memoryInGBs: 1 } })],
      volumes: disks,
      backups: [{ id: "a", lifecycleState: "AVAILABLE" }, { id: "b", lifecycleState: "TERMINATED" }],
      buckets: [bucket({})],
    });
    expect(Object.fromEntries(u.items.map((i) => [i.key, `${i.used}/${i.limit}`]))).toEqual({ a1Ocpus: "2/2", a1MemoryGb: "12/12", microVms: "1/2", volumeGb: "147/200", backups: "1/5", objectGb: "2/20" });
    expect(u).toMatchObject({ status: "healthy", note: null }); // the whole A1 in use is the normal free setup
    const disksNear = freeTierUsage({ instances: [], volumes: mapOciVolumes("r", [vol({ sizeInGBs: 185 })], [], new Map()), backups: [], buckets: [] });
    expect(disksNear.note).toMatch(/Discos .* perto do limite grátis \(185 de 200 GB\)/);
    const a1Over = freeTierUsage({ instances: [inst({}), inst({ id: VM2 })], volumes: [], backups: [], buckets: [] });
    expect(a1Over.note).toMatch(/OCPUs Ampere A1 passou do grátis \(4 de 2 OCPU\)/);
    const over = freeTierUsage({ instances: [], volumes: mapOciVolumes("r", [vol({ sizeInGBs: 250 })], [], new Map()), backups: [], buckets: [] });
    expect(over.note).toMatch(/Discos .* passou do grátis \(250 de 200 GB\)/);
    expect(freeTierUsage({ instances: [], volumes: [], backups: [], buckets: [] })).toMatchObject({ status: "healthy", note: null });
    // a stopped A1 uses no free OCPU-hours; a listing that failed is left out instead of showing 0
    const stopped = freeTierUsage({ instances: [inst({ lifecycleState: "STOPPED" })], volumes: [], backups: [], buckets: [], unknown: ["objectGb"] });
    expect(stopped.items.find((i) => i.key === "a1Ocpus")!.used).toBe(0);
    expect(stopped.items.map((i) => i.key)).not.toContain("objectGb");
  });
  it("an hour boundary is crossed exactly once by contiguous windows", () => {
    const w = (a: string, b: string) => ({ start: new Date(`2026-12-06T${a}:00Z`), end: new Date(`2026-12-06T${b}:00Z`) });
    expect([w("11:50", "11:55"), w("11:55", "12:00"), w("12:00", "12:05"), w("12:05", "12:10")].map(crossesHour)).toEqual([false, true, false, false]);
  });
});

describe("oracleConnector.sync", () => {
  const creds = (parseOracleCreds(input) as { ok: true; value: OracleCreds }).value;
  const window = { start: new Date("2026-12-06T11:55:00Z"), end: new Date("2026-12-06T12:05:00Z") };

  it("discovers instances in every compartment and reads 4 metrics for running ones", async () => {
    const api = fakeApi();
    const r = await oracleConnector(() => api).sync(creds, { window });
    expect(r.account).toBe("tenancy samuel");
    expect(r.resources.map((x) => `${x.kind}:${x.name}`)).toEqual([
      "oci.instance:aero",
      "oci.instance:parada",
      "oci.boot_volume:aero (Boot Volume)",
      "oci.volume:dados",
      "oci.bucket:aero-backups",
      "oci.free_tier:Uso do Always Free",
    ]); // 11:55→12:05 crosses 12:00: the hourly part runs
    expect(r.unreadKinds).toBeUndefined();
    expect(api.queries).toEqual(["CpuUtilization[5m].mean()", "MemoryUtilization[5m].mean()", "NetworksBytesIn[5m].sum()", "NetworksBytesOut[5m].sum()"]);
    expect(r.metrics.map((m) => m.name)).toEqual(["cpu.percent", "mem.percent", "net.in_bytes", "net.out_bytes"]);
    expect(r.warnings).toEqual([]);
    expect(r.incomplete).toBe(false);
  });
  it("discovery only (connect screen): no metric reads, but buckets and usage are read", async () => {
    const api = fakeApi();
    const r = await oracleConnector(() => api).sync(creds, { window: null, discovery: true });
    expect(api.queries).toEqual([]);
    expect(api.storageCalls).toBe(4); // namespace + buckets in 2 compartments + 1 bucket
    expect(r.usage).toEqual({ objectStorageRequests: 4 }); // the estimate counts the same requests
    expect(r.resources.some((x) => x.kind === "oci.free_tier")).toBe(true);
  });
  it("Object Storage only once an hour: other syncs keep buckets and usage untouched", async () => {
    const api = fakeApi();
    const r = await oracleConnector(() => api).sync(creds, { window: { start: new Date("2026-12-06T12:05:00Z"), end: new Date("2026-12-06T12:10:00Z") } });
    expect(api.storageCalls).toBe(0);
    expect(r.unreadKinds).toEqual(["oci.bucket", "oci.free_tier"]);
    expect(r.resources.map((x) => x.kind)).not.toContain("oci.bucket");
    expect(r.usage).toBeUndefined(); // not an hourly sync: the last measured value stays
    const idle = await oracleConnector(() => api).sync(creds, { window: null }); // worker, nothing new to read
    expect(api.storageCalls).toBe(0);
    expect(idle.unreadKinds).toEqual(["oci.bucket", "oci.free_tier"]);
  });
  it("a refused key stops everything; a missing permission is a warning", async () => {
    await expect(oracleConnector(() => fakeApi({ tenancyName: async () => Promise.reject({ statusCode: 401, serviceCode: "NotAuthenticated" }) })).sync(creds, { window })).rejects.toMatchObject({ kind: "auth" });
    const r = await oracleConnector(() =>
      fakeApi({
        compartments: async () => Promise.reject({ statusCode: 404, serviceCode: "NotAuthorizedOrNotFound" }),
        instances: async () => [inst({})], // the tenancy root still answers
        metrics: async () => Promise.reject({ statusCode: 404, serviceCode: "NotAuthorizedOrNotFound" }),
      }),
    ).sync(creds, { window });
    expect(r.warnings.join(" ")).toMatch(/compartimentos/);
    expect(r.warnings.join(" ")).toMatch(/métricas/);
    expect(r.incomplete).toBe(true); // VMs of unread compartments must not look deleted
    expect(r.unreadKinds).toEqual(["oci.free_tier"]); // a total of the root alone would be wrong: keep the last one
    expect(r.resources.some((x) => x.kind === "oci.free_tier")).toBe(false);
  });
  it("disks and backups without permission: one warning, and usage leaves them out", async () => {
    const no = async () => Promise.reject({ statusCode: 404, serviceCode: "NotAuthorizedOrNotFound" });
    const r = await oracleConnector(() => fakeApi({ volumes: no, backups: no })).sync(creds, { window });
    expect(r.warnings).toEqual(["Sem permissão para listar discos e backups em 2 compartimentos (inspect volume-family in tenancy)."]);
    const usage = r.resources.find((x) => x.kind === "oci.free_tier")!;
    expect((usage.meta!.items as { key: string }[]).map((i) => i.key)).toEqual(["a1Ocpus", "a1MemoryGb", "microVms", "objectGb"]);
  });
  it("a provider hiccup while listing: one warning, and nothing is taken as deleted", async () => {
    const r = await oracleConnector(() =>
      fakeApi({
        compartments: async () => [{ id: COMP, name: "prod" }, { id: "ocid1.compartment.oc1..aaaaaaaadev", name: "dev" }] as never,
        instances: async () => Promise.reject({ statusCode: 500, serviceCode: "InternalError" }),
      }),
    ).sync(creds, { window });
    expect(r.resources.filter((x) => x.kind === "oci.instance")).toEqual([]);
    expect(r.resources.some((x) => x.kind === "oci.volume")).toBe(true); // the rest still works
    expect(r.warnings).toEqual(["Sem resposta da Oracle Cloud. Tentaremos de novo na próxima coleta."]);
    expect(r.incomplete).toBe(true);
  });
});
