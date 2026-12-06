/**
 * Oracle Cloud (OCI), read-only, in every compartment of the tenancy:
 *  - compute instances + their Monitoring metrics (CPU, memory, network; namespace oci_computeagent);
 *  - boot and block volumes, and how many volume backups exist;
 *  - Object Storage buckets (approximate size and object count), read once an hour only;
 *  - "Uso do Always Free": what all of that uses of the free allotment (checked 06/12 on docs.oracle.com).
 * Minimum IAM policy in docs/conectores.md. Auth is an API signing key (tenancy, user, fingerprint,
 * private key); the official SDK signs each request.
 *
 * Every SDK call goes through `OciApi`, so tests replay recorded responses without network.
 * Always Free: Monitoring is included (500 mi ingestion + 1 bi retrieval data points), so reading it costs nothing.
 * Object Storage is not: 50,000 API requests a month, hence buckets once an hour (~7 requests).
 */
import { createPrivateKey } from "node:crypto";
import type { models as coreModels } from "oci-core";
import type { models as identityModels } from "oci-identity";
import type { models as monitoringModels } from "oci-monitoring";
import type { models as storageModels } from "oci-objectstorage";
import type { HealthStatus, MetricPoint, Resource } from "../types";
import { ConnectorError, MAX_BACKFILL_SEC, fail, ok, type CloudConnector, type SyncWindow } from "./types";

type Instance = coreModels.Instance;
type Compartment = identityModels.Compartment;
type MetricData = monitoringModels.MetricData;
type Volume = coreModels.Volume;
type BootVolume = coreModels.BootVolume;
type Bucket = storageModels.Bucket;
type BucketSummary = storageModels.BucketSummary;
/** A volume or boot volume backup: only the state matters (the Always Free limit counts them). */
export interface OciBackup {
  id: string;
  lifecycleState: string;
}

export interface OracleCreds {
  tenancyOcid: string;
  userOcid: string;
  fingerprint: string;
  privateKey: string;
  /** Home region, e.g. sa-saopaulo-1 (Always Free lives only there). */
  region: string;
}

export interface OciApi {
  tenancyName(): Promise<string>;
  /** Active compartments below the tenancy (the tenancy itself is added by the caller). */
  compartments(): Promise<Compartment[]>;
  instances(compartmentId: string): Promise<Instance[]>;
  volumes(compartmentId: string): Promise<Volume[]>;
  bootVolumes(compartmentId: string): Promise<BootVolume[]>;
  /** Volume + boot volume backups of a compartment. */
  backups(compartmentId: string): Promise<OciBackup[]>;
  /** Object Storage namespace of the tenancy (needed by every bucket call). */
  namespace(): Promise<string>;
  buckets(namespace: string, compartmentId: string): Promise<BucketSummary[]>;
  /** One bucket with its approximate size and object count. */
  bucket(namespace: string, name: string): Promise<Bucket>;
  /** One Monitoring query across the whole tenancy (compartmentIdInSubtree). */
  metrics(namespace: string, query: string, window: SyncWindow): Promise<MetricData[]>;
}

const MAX_PAGES = 10;

/**
 * The real thing: the official OCI TypeScript SDK (oracle/oci-typescript-sdk), loaded on demand.
 * `endpoint` exists only for local end-to-end tests against a fake OCI server; production never passes it.
 */
export function sdkOciApi(creds: OracleCreds, endpoint?: string): OciApi {
  const load = async () => {
    const [common, identity, core, monitoring, storage] = await Promise.all([import("oci-common"), import("oci-identity"), import("oci-core"), import("oci-monitoring"), import("oci-objectstorage")]);
    const auth = new common.SimpleAuthenticationDetailsProvider(creds.tenancyOcid, creds.userOcid, creds.fingerprint, creds.privateKey, null, common.Region.fromRegionId(creds.region));
    const make = <T extends { regionId: string; endpoint: string }>(c: T) => {
      c.regionId = creds.region;
      if (endpoint) c.endpoint = endpoint;
      return c;
    };
    return {
      identity: make(new identity.IdentityClient({ authenticationDetailsProvider: auth })),
      compute: make(new core.ComputeClient({ authenticationDetailsProvider: auth })),
      monitoring: make(new monitoring.MonitoringClient({ authenticationDetailsProvider: auth })),
      blocks: make(new core.BlockstorageClient({ authenticationDetailsProvider: auth })),
      storage: make(new storage.ObjectStorageClient({ authenticationDetailsProvider: auth })),
      bucketFields: [storage.requests.GetBucketRequest.Fields.ApproximateCount, storage.requests.GetBucketRequest.Fields.ApproximateSize],
    };
  };
  let clients: ReturnType<typeof load> | null = null;
  const c = () => (clients ??= load());
  /** Every page of a list call (at most MAX_PAGES). */
  const all = async <T>(call: (page: string | undefined) => Promise<{ items: T[]; opcNextPage?: string }>): Promise<T[]> => {
    const out: T[] = [];
    let page: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const r = await call(page);
      out.push(...r.items);
      page = r.opcNextPage;
      if (!page) break;
    }
    return out;
  };
  return {
    async tenancyName() {
      const r = await (await c()).identity.getTenancy({ tenancyId: creds.tenancyOcid });
      return r.tenancy.name ?? "";
    },
    async compartments() {
      const { identity } = await c();
      return all((page) => identity.listCompartments({ compartmentId: creds.tenancyOcid, compartmentIdInSubtree: true, accessLevel: "ANY" as never, lifecycleState: "ACTIVE", limit: 1000, page }));
    },
    async instances(compartmentId) {
      const { compute } = await c();
      return all((page) => compute.listInstances({ compartmentId, limit: 100, page }));
    },
    async volumes(compartmentId) {
      const { blocks } = await c();
      return all((page) => blocks.listVolumes({ compartmentId, limit: 100, page }));
    },
    async bootVolumes(compartmentId) {
      const { blocks } = await c();
      return all((page) => blocks.listBootVolumes({ compartmentId, limit: 100, page }));
    },
    async backups(compartmentId) {
      const { blocks } = await c();
      const [v, b] = await Promise.all([all((page) => blocks.listVolumeBackups({ compartmentId, limit: 100, page })), all((page) => blocks.listBootVolumeBackups({ compartmentId, limit: 100, page }))]);
      return [...v, ...b].map((x) => ({ id: x.id, lifecycleState: String(x.lifecycleState) }));
    },
    async namespace() {
      return (await (await c()).storage.getNamespace({})).value;
    },
    async buckets(namespaceName, compartmentId) {
      const { storage } = await c();
      return all((page) => storage.listBuckets({ namespaceName, compartmentId, limit: 1000, page }));
    },
    async bucket(namespaceName, bucketName) {
      const { storage, bucketFields } = await c();
      return (await storage.getBucket({ namespaceName, bucketName, fields: bucketFields })).bucket;
    },
    async metrics(namespace, query, window) {
      const r = await (await c()).monitoring.summarizeMetricsData({
        compartmentId: creds.tenancyOcid,
        compartmentIdInSubtree: true,
        summarizeMetricsDataDetails: { namespace, query, startTime: window.start, endTime: window.end },
      });
      return r.items;
    },
  };
}

/* ───────────── errors ───────────── */

/** SDK error → Portuguese message that says what to fix. */
export function ociError(err: unknown, action: string): ConnectorError {
  const e = err as { statusCode?: number; serviceCode?: string; code?: string; message?: string; cause?: { code?: string } };
  const status = e?.statusCode;
  const code = e?.code ?? e?.cause?.code;
  if (status === 401 || e?.serviceCode === "NotAuthenticated")
    return new ConnectorError("A Oracle recusou a chave. Confira o OCID da tenancy e do usuário, a impressão digital (fingerprint) e a chave privada, e se a chave pública foi adicionada ao usuário.", "auth");
  if (status === 404 || status === 403 || e?.serviceCode === "NotAuthorizedOrNotFound")
    return new ConnectorError(`A política da Oracle não permite ${action}. Acrescente a regra que falta ao grupo do Aero (veja docs/conectores.md).`, "permission");
  if (status === 429) return new ConnectorError("A Oracle pediu para ir mais devagar (429). Tentaremos de novo na próxima coleta.", "network");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ECONNREFUSED" || code === "ETIMEDOUT" || (status !== undefined && status >= 500) || status === -1)
    return new ConnectorError("Sem resposta da Oracle Cloud. Tentaremos de novo na próxima coleta.", "network");
  return new ConnectorError(`Erro da Oracle em ${action}: ${e?.serviceCode || e?.message || "desconhecido"}.`, "provider");
}

/* ───────────── mapping (pure, tested with fixtures) ───────────── */

export function ociInstanceStatus(state?: string): HealthStatus {
  switch (state) {
    case "RUNNING":
      return "healthy";
    case "STOPPED":
    case "STOPPING":
      return "sleeping"; // stopped on purpose; never alerts by itself
    case "TERMINATING":
      return "degraded";
    default:
      return "unknown"; // PROVISIONING, STARTING, MOVING, CREATING_IMAGE…
  }
}

/** Shapes the Always Free offer covers (within its limits): Ampere A1 Flex and the AMD micro VM. */
export const ALWAYS_FREE_SHAPES = new Set(["VM.Standard.A1.Flex", "VM.Standard.E2.1.Micro"]);

export function mapOracle(region: string, instances: readonly Instance[], compartmentNames: ReadonlyMap<string, string>): Resource[] {
  const out: Resource[] = [];
  for (const i of instances) {
    if (!i.id || i.lifecycleState === "TERMINATED") continue;
    out.push({
      externalId: i.id,
      kind: "oci.instance",
      name: i.displayName || `instância …${i.id.slice(-6)}`,
      region: i.region || region,
      status: ociInstanceStatus(i.lifecycleState),
      meta: {
        id: i.id,
        shape: i.shape,
        ocpus: i.shapeConfig?.ocpus,
        memoryGb: i.shapeConfig?.memoryInGBs,
        state: i.lifecycleState,
        compartment: compartmentNames.get(i.compartmentId) ?? null,
        ad: i.availabilityDomain,
        alwaysFreeShape: ALWAYS_FREE_SHAPES.has(i.shape),
      },
    });
  }
  return out;
}

export function ociVolumeStatus(state?: string): HealthStatus {
  switch (state) {
    case "AVAILABLE":
      return "healthy";
    case "FAULTY":
      return "down";
    case "TERMINATING":
      return "degraded";
    default:
      return "unknown"; // PROVISIONING, RESTORING
  }
}

/** Boot and block volumes (terminated ones dropped). Boot volumes count toward the same 200 GB. */
export function mapOciVolumes(region: string, volumes: readonly Volume[], boots: readonly BootVolume[], compartmentNames: ReadonlyMap<string, string>): Resource[] {
  const out: Resource[] = [];
  const add = (v: Volume | BootVolume, kind: "oci.volume" | "oci.boot_volume") => {
    if (!v.id || v.lifecycleState === "TERMINATED") return;
    out.push({
      externalId: v.id,
      kind,
      name: v.displayName || `${kind === "oci.boot_volume" ? "boot volume" : "volume"} …${v.id.slice(-6)}`,
      region,
      status: ociVolumeStatus(v.lifecycleState),
      meta: { id: v.id, sizeGb: v.sizeInGBs ?? null, state: v.lifecycleState, compartment: compartmentNames.get(v.compartmentId) ?? null, ad: v.availabilityDomain, vpusPerGB: v.vpusPerGB ?? null },
    });
  };
  for (const v of boots) add(v, "oci.boot_volume");
  for (const v of volumes) add(v, "oci.volume");
  return out;
}

/** Buckets: size and object count are approximate (Oracle updates them a few times an hour). A public bucket asks for attention. */
export function mapOciBuckets(region: string, buckets: readonly Bucket[], compartmentNames: ReadonlyMap<string, string>): Resource[] {
  return buckets.map((b) => {
    const isPublic = !!b.publicAccessType && b.publicAccessType !== "NoPublicAccess";
    return {
      externalId: b.id ?? `${b.namespace}/${b.name}`,
      kind: "oci.bucket",
      name: b.name,
      region,
      status: isPublic ? "degraded" : "healthy",
      meta: {
        sizeBytes: b.approximateSize ?? null,
        objects: b.approximateCount ?? null,
        public: isPublic,
        access: b.publicAccessType ?? null,
        tier: b.storageTier ?? null,
        compartment: compartmentNames.get(b.compartmentId) ?? null,
        ...(isPublic ? { note: "bucket público: qualquer pessoa com o endereço lê os arquivos" } : {}),
      },
    };
  });
}

/**
 * Always Free allotment (docs.oracle.com "Always Free Resources", checked 06/12): A1 2 OCPUs + 12 GB in
 * total, 2 VM.Standard.E2.1.Micro, 200 GB of boot + block volumes, 5 volume backups, 20 GB of Object
 * Storage (accounts in the Always Free state; paid accounts get 10 GB per tier instead).
 */
export const ALWAYS_FREE = { a1Ocpus: 2, a1MemoryGb: 12, microVms: 2, volumeGb: 200, backups: 5, objectGb: 20 } as const;

export interface FreeTierItem {
  key: "a1Ocpus" | "a1MemoryGb" | "microVms" | "volumeGb" | "backups" | "objectGb";
  label: string;
  used: number;
  limit: number;
  unit: string;
}

const GIB = 1024 ** 3;

/**
 * What the tenancy uses of the Always Free allotment. A1 is free by OCPU-hours and GB-hours, so only
 * instances that run count there (a stopped A1 uses none); the E2.1.Micro limit is a count of VMs, so
 * every non-terminated one counts. Items whose listing failed (`unknown`) are left out, never shown as 0.
 * Status: attention when anything passes its limit. Using all of the A1 or both micro VMs is the normal
 * free setup, so those never warn at 100 %; only what grows by itself (disks, Object Storage) warns from 90 %.
 */
export function freeTierUsage(input: { instances: readonly Instance[]; volumes: readonly Resource[]; backups: readonly OciBackup[]; buckets: readonly Bucket[]; unknown?: readonly FreeTierItem["key"][] }): { items: FreeTierItem[]; status: HealthStatus; note: string | null } {
  const live = input.instances.filter((i) => i.lifecycleState !== "TERMINATED" && i.lifecycleState !== "TERMINATING");
  const a1 = live.filter((i) => i.shape === "VM.Standard.A1.Flex" && (i.lifecycleState === "RUNNING" || i.lifecycleState === "STARTING" || i.lifecycleState === "PROVISIONING"));
  const round = (n: number) => Math.round(n * 10) / 10;
  const all: FreeTierItem[] = [
    { key: "a1Ocpus", label: "OCPUs Ampere A1", used: round(a1.reduce((s, i) => s + (i.shapeConfig?.ocpus ?? 0), 0)), limit: ALWAYS_FREE.a1Ocpus, unit: "OCPU" },
    { key: "a1MemoryGb", label: "Memória Ampere A1", used: round(a1.reduce((s, i) => s + (i.shapeConfig?.memoryInGBs ?? 0), 0)), limit: ALWAYS_FREE.a1MemoryGb, unit: "GB" },
    { key: "microVms", label: "VMs E2.1.Micro", used: live.filter((i) => i.shape === "VM.Standard.E2.1.Micro").length, limit: ALWAYS_FREE.microVms, unit: "VM" },
    { key: "volumeGb", label: "Discos (boot + block)", used: round(input.volumes.reduce((s, v) => s + (Number((v.meta as { sizeGb?: number } | undefined)?.sizeGb) || 0), 0)), limit: ALWAYS_FREE.volumeGb, unit: "GB" },
    { key: "backups", label: "Backups de volume", used: input.backups.filter((b) => b.lifecycleState !== "TERMINATED" && b.lifecycleState !== "TERMINATING").length, limit: ALWAYS_FREE.backups, unit: "backup" },
    { key: "objectGb", label: "Object Storage", used: round(input.buckets.reduce((s, b) => s + (b.approximateSize ?? 0), 0) / GIB), limit: ALWAYS_FREE.objectGb, unit: "GB" },
  ];
  const items = all.filter((i) => !input.unknown?.includes(i.key));
  if (!items.length) return { items, status: "unknown", note: null };
  const over = items.find((i) => i.used > i.limit);
  if (over) return { items, status: "degraded", note: `${over.label} passou do grátis (${over.used} de ${over.limit} ${over.unit}): numa conta paga o excedente é cobrado; numa conta só grátis, a Oracle recusa criar mais` };
  const near = items.find((i) => (i.key === "volumeGb" || i.key === "objectGb") && i.used >= i.limit * 0.9);
  if (near) return { items, status: "degraded", note: `${near.label} perto do limite grátis (${near.used} de ${near.limit} ${near.unit})` };
  return { items, status: "healthy", note: null };
}

/** Windows are contiguous, so "this window crosses an hour boundary" happens exactly once an hour. */
export const crossesHour = (w: SyncWindow) => Math.floor(w.start.getTime() / 3_600_000) !== Math.floor(w.end.getTime() / 3_600_000);

/** What we read from Monitoring: our metric name ← oci_computeagent query (5-minute windows). */
export const OCI_METRICS = [
  { name: "cpu.percent", query: "CpuUtilization[5m].mean()" },
  { name: "mem.percent", query: "MemoryUtilization[5m].mean()" },
  { name: "net.in_bytes", query: "NetworksBytesIn[5m].sum()" },
  { name: "net.out_bytes", query: "NetworksBytesOut[5m].sum()" },
] as const;
export const OCI_NAMESPACE = "oci_computeagent";
export const OCI_PERIOD_SEC = 300;

/** Monitoring series → our points, only for instances we know (resourceId dimension = instance OCID). */
export function mapOciMetrics(name: string, data: readonly MetricData[], known: ReadonlySet<string>): MetricPoint[] {
  const out: MetricPoint[] = [];
  for (const series of data) {
    const id = series.dimensions?.resourceId;
    if (!id || !known.has(id)) continue;
    for (const p of series.aggregatedDatapoints ?? []) {
      if (!Number.isFinite(p.value)) continue;
      out.push({ externalId: id, name, value: Math.round(p.value * 1000) / 1000, ts: new Date(p.timestamp) });
    }
  }
  return out;
}

/* ───────────── credentials ───────────── */

const OCID = (type: string) => new RegExp(`^ocid1\\.${type}\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$`);
const FINGERPRINT = /^([0-9a-f]{2}:){15}[0-9a-f]{2}$/;
const OCI_REGION = /^[a-z]{2}-[a-z]+-\d$/;

export function parseOracleCreds(input: unknown): ReturnType<CloudConnector<OracleCreds>["parseCredentials"]> {
  const i = (input ?? {}) as Record<string, unknown>;
  const tenancyOcid = String(i.tenancyOcid ?? "").trim();
  const userOcid = String(i.userOcid ?? "").trim();
  const fingerprint = String(i.fingerprint ?? "")
    .trim()
    .toLowerCase();
  const region = String(i.region ?? "")
    .trim()
    .toLowerCase();
  // Pasting into a field may turn line breaks into spaces: rebuild the PEM body.
  const raw = String(i.privateKey ?? "").trim();
  const m = /-----BEGIN ([A-Z ]*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/.exec(raw);
  if (!OCID("tenancy").test(tenancyOcid)) return fail("O OCID da tenancy começa com ocid1.tenancy.oc1.. (Perfil → Tenancy).");
  if (!OCID("user").test(userOcid)) return fail("O OCID do usuário começa com ocid1.user.oc1.. (Perfil → Meu perfil).");
  if (!FINGERPRINT.test(fingerprint)) return fail("A impressão digital (fingerprint) tem 16 pares, como 12:ab:34:…, e aparece ao lado da chave de API.");
  if (!OCI_REGION.test(region)) return fail("Informe a região de origem, por exemplo sa-saopaulo-1.");
  if (!m) return fail("Cole a chave privada inteira, de -----BEGIN PRIVATE KEY----- até -----END PRIVATE KEY-----.");
  if (m[1]!.includes("ENCRYPTED")) return fail("Esta chave privada tem senha. Gere a chave pelo console da Oracle (Adicionar chave de API → Gerar par de chaves), que vem sem senha.");
  const body = m[2]!.replace(/\s+/g, "");
  const privateKey = `-----BEGIN ${m[1]}-----\n${body.match(/.{1,64}/g)?.join("\n") ?? ""}\n-----END ${m[1]}-----\n`;
  try {
    const k = createPrivateKey(privateKey);
    if (k.asymmetricKeyType !== "rsa") return fail("A Oracle usa chave RSA. Gere o par de chaves pelo console da Oracle.");
  } catch {
    return fail("Não consegui ler a chave privada. Copie o arquivo .pem inteiro de novo.");
  }
  return ok({ tenancyOcid, userOcid, fingerprint, privateKey, region });
}

/* ───────────── connector ───────────── */

export function oracleConnector(apiFor: (c: OracleCreds) => OciApi = sdkOciApi): CloudConnector<OracleCreds> {
  return {
    id: "oracle",
    displayName: "Oracle Cloud",
    pollIntervalSec: 300,
    stepSec: OCI_PERIOD_SEC,
    lagSec: 300,
    maxBackfillSec: MAX_BACKFILL_SEC,
    parseCredentials: parseOracleCreds,

    async sync(creds, { window, discovery }) {
      const api = apiFor(creds);
      let tenancy: string;
      try {
        tenancy = await api.tenancyName();
      } catch (err) {
        throw ociError(err, "ler a tenancy (inspect tenancies)");
      }

      const warnings: string[] = [];
      let incomplete = false;
      let compartmentsUnread = false;
      let compartments: Compartment[] = [];
      try {
        compartments = await api.compartments();
      } catch (err) {
        const e = ociError(err, "listar compartimentos (inspect compartments in tenancy)");
        if (e.kind === "auth") throw e;
        incomplete = true;
        compartmentsUnread = true;
        warnings.push(e.kind === "permission" ? "Sem permissão para listar compartimentos: só a raiz da tenancy foi lida (inspect compartments in tenancy)." : e.message);
      }
      const names = new Map<string, string>([[creds.tenancyOcid, "raiz"], ...compartments.map((c): [string, string] => [c.id, c.name])]);

      /** Always Free items that cannot be trusted this time (their listing failed somewhere). */
      const unknown = new Set<FreeTierItem["key"]>();
      /** One list call in every compartment; a missing permission is one warning naming the policy line. */
      const everywhere = async <T>(what: string, policy: string, call: (compartmentId: string) => Promise<T[]>, feeds: FreeTierItem["key"][]): Promise<T[]> => {
        const out: T[] = [];
        let denied = 0;
        for (const id of names.keys()) {
          try {
            out.push(...(await call(id)));
          } catch (err) {
            const e = ociError(err, `listar ${what} (${policy})`);
            if (e.kind === "auth") throw e;
            incomplete = true;
            feeds.forEach((k) => unknown.add(k));
            if (e.kind === "permission") denied++;
            else warnings.push(e.message);
          }
        }
        if (denied) warnings.push(`Sem permissão para listar ${what} em ${denied} ${denied === 1 ? "compartimento" : "compartimentos"} (${policy}).`);
        return out;
      };

      const instances = await everywhere("instâncias", "read instances in tenancy", (id) => api.instances(id), ["a1Ocpus", "a1MemoryGb", "microVms"]);
      // Disks and backups share one policy line: one call per compartment, one warning if it is missing.
      const perCompartment = await everywhere("discos e backups", "inspect volume-family in tenancy", async (id) => [await Promise.all([api.volumes(id), api.bootVolumes(id), api.backups(id)])], ["volumeGb", "backups"]);
      const volumes = perCompartment.flatMap((x) => x[0]);
      const boots = perCompartment.flatMap((x) => x[1]);
      const backups = perCompartment.flatMap((x) => x[2]);
      const vms = mapOracle(creds.region, instances, names);
      const disks = mapOciVolumes(creds.region, volumes, boots, names);
      const resources = [...vms, ...disks];

      // Object Storage costs API requests (50,000 a month free): buckets and the Always Free summary only
      // on the connect screen and once an hour; in between, the worker keeps what it has.
      const hourly = discovery || (window !== null && crossesHour(window));
      let unreadKinds: string[] | undefined;
      let objectStorageRequests = 0;
      if (hourly) {
        const buckets: Bucket[] = [];
        try {
          objectStorageRequests++;
          const ns = await api.namespace();
          const summaries = await everywhere("buckets", "read buckets in tenancy", (id) => (objectStorageRequests++, api.buckets(ns, id)), ["objectGb"]);
          for (const b of summaries) {
            try {
              objectStorageRequests++;
              buckets.push(await api.bucket(ns, b.name));
            } catch (err) {
              const e = ociError(err, "ler o tamanho dos buckets (read buckets in tenancy)");
              if (e.kind === "auth") throw e;
              buckets.push({ ...b, approximateSize: undefined, approximateCount: undefined } as unknown as Bucket);
              unknown.add("objectGb");
              warnings.push(e.kind === "permission" ? "Sem permissão para ver o tamanho dos buckets (read buckets in tenancy)." : e.message);
            }
          }
        } catch (err) {
          if (err instanceof ConnectorError) throw err;
          const e = ociError(err, "ler o Object Storage (read buckets in tenancy)");
          if (e.kind === "auth") throw e;
          incomplete = true;
          unknown.add("objectGb");
          warnings.push(e.kind === "permission" ? "Sem permissão para o Object Storage (read buckets in tenancy)." : e.message);
        }
        resources.push(...mapOciBuckets(creds.region, buckets, names));
        // Without the compartment list only the root was read: a total would be wrong, so keep the last one.
        const usage = freeTierUsage({ instances, volumes: disks, backups, buckets, unknown: [...unknown] });
        if (compartmentsUnread || !usage.items.length) unreadKinds = ["oci.free_tier"];
        else resources.push({
          externalId: `free-tier:${creds.tenancyOcid}`,
          kind: "oci.free_tier",
          name: "Uso do Always Free",
          region: creds.region,
          status: usage.status,
          meta: { items: usage.items, ...(usage.note ? { note: usage.note } : {}) },
        });
      } else unreadKinds = ["oci.bucket", "oci.free_tier"];

      const metrics: MetricPoint[] = [];
      const known = new Set(vms.filter((r) => r.status === "healthy" || r.status === "degraded").map((r) => r.externalId));
      if (window && known.size) {
        for (const m of OCI_METRICS) {
          try {
            metrics.push(...mapOciMetrics(m.name, await api.metrics(OCI_NAMESPACE, m.query, window), known));
          } catch (err) {
            const e = ociError(err, "ler métricas (read metrics in tenancy)");
            warnings.push(e.kind === "permission" ? "Sem permissão para ler métricas do Monitoring (read metrics in tenancy)." : e.message);
            break;
          }
        }
      }

      // One warning per problem: a hiccup in 3 compartments is still one message.
      return { account: tenancy ? `tenancy ${tenancy}` : "tenancy", resources, metrics, warnings: [...new Set(warnings)], incomplete, unreadKinds, ...(hourly ? { usage: { objectStorageRequests } } : {}) };
    },
  };
}
