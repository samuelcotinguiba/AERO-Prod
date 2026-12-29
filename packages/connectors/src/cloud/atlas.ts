/**
 * MongoDB Atlas, read-only, through the Administration API v2 (cloud.mongodb.com) with a service account.
 * Shapes checked on 2026-12-28 in MongoDB's published OpenAPI spec (github.com/mongodb/openapi).
 *
 *  - Projects → clusters (dedicated, free M0) and Flex clusters: state, version, size, region.
 *  - Processes: which node is primary and when Atlas last heard from it.
 *  - Measurements of the primary, 5-min periods: connections, operations per second and, on dedicated clusters, CPU.
 *
 * Aero never connects to the database: no data is read, and nothing here keeps a free cluster awake.
 */
import type { HealthStatus, MetricPoint, Resource } from "../types";
import { ConnectorError, fail, ok, pool, type CloudConnector, type SyncWindow } from "./types";

export interface AtlasCreds {
  clientId: string;
  clientSecret: string;
}

const HOST = "https://cloud.mongodb.com";
const API = `${HOST}/api/atlas/v2`;
/** Each endpoint has its own dated version (Accept header). */
const accept = (date: string) => `application/vnd.atlas.${date}+json`;
/** Atlas pings every minute or so: this long without one = the cluster stopped sending metrics. */
export const ATLAS_SILENCE_MS = 15 * 60_000;

interface HardwareSpec {
  instanceSize?: string;
  effectiveInstanceSize?: string;
  diskSizeGB?: number;
}
export interface AtlasCluster {
  id: string;
  name: string;
  paused?: boolean;
  stateName?: "IDLE" | "CREATING" | "UPDATING" | "DELETING" | "REPAIRING";
  mongoDBVersion?: string;
  clusterType?: string;
  connectionStrings?: { standard?: string };
  replicationSpecs?: { regionConfigs?: { providerName?: string; backingProviderName?: string; regionName?: string; electableSpecs?: HardwareSpec }[] }[];
  /** Flex clusters only. */
  providerSettings?: { backingProviderName?: string; regionName?: string; diskSizeGB?: number };
}
export interface AtlasProcess {
  id: string;
  hostname?: string;
  port?: number;
  userAlias?: string;
  typeName?: string;
  lastPing?: string;
}
export interface AtlasMeasurements {
  measurements?: { name?: string; dataPoints?: { timestamp: string; value: number | null }[] }[];
}

/* ───────────── mapping ───────────── */

/** Hosts of a cluster from its connection string: "mongodb://a:27017,b:27017/?ssl=true" → a:27017, b:27017. */
export function clusterHosts(c: Pick<AtlasCluster, "connectionStrings">): Set<string> {
  const list = /^mongodb:\/\/([^/?]+)/.exec(c.connectionStrings?.standard ?? "")?.[1] ?? "";
  return new Set(list.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean));
}

export function processesOf(c: Pick<AtlasCluster, "connectionStrings">, all: readonly AtlasProcess[]): AtlasProcess[] {
  const hosts = clusterHosts(c);
  return all.filter((p) => hosts.has(p.id.toLowerCase()) || hosts.has(`${p.userAlias?.toLowerCase()}:${p.port ?? 27017}`) || hosts.has(`${p.hostname?.toLowerCase()}:${p.port ?? 27017}`));
}

const isPrimary = (p: AtlasProcess) => p.typeName === "REPLICA_PRIMARY" || p.typeName === "SHARD_PRIMARY";

export function mapCluster(c: AtlasCluster, processes: readonly AtlasProcess[], project: { id: string; name: string }, flex: boolean, now: Date): Resource {
  const region = c.replicationSpecs?.[0]?.regionConfigs?.[0];
  const spec = region?.electableSpecs;
  const size = flex ? "Flex" : (spec?.effectiveInstanceSize ?? spec?.instanceSize);
  // Shared tiers: Atlas itself pauses their monitoring when nobody connects, so silence there is not a failure.
  const shared = flex || region?.providerName === "TENANT";
  const free = size === "M0";
  const pings = processes.map((p) => (p.lastPing ? new Date(p.lastPing).getTime() : NaN)).filter((t) => !Number.isNaN(t));
  const silentMs = pings.length ? now.getTime() - Math.max(...pings) : null;
  const nodes = processes.filter((p) => p.typeName && p.typeName !== "NO_DATA" && p.typeName !== "SHARD_MONGOS");

  let status: HealthStatus = "healthy";
  let lastError: string | null = null;
  let quiet: boolean | undefined;
  if (c.paused) status = "sleeping";
  else if (c.stateName === "CREATING" || c.stateName === "DELETING") status = "unknown";
  else if (silentMs !== null && silentMs > ATLAS_SILENCE_MS) {
    if (shared) quiet = true;
    else {
      status = "degraded";
      lastError = `o cluster não envia métricas há ${silentMs >= 2 * 3600_000 ? `${Math.floor(silentMs / 3600_000)} h` : `${Math.floor(silentMs / 60_000)} min`}`;
    }
  } else if (nodes.length && !nodes.some(isPrimary)) {
    status = "degraded";
    lastError = "nenhum nó primário: o cluster não aceita gravações";
  } else if (c.stateName === "REPAIRING") {
    status = "degraded";
    lastError = "o Atlas está recuperando um ou mais nós";
  }
  return {
    externalId: c.id,
    kind: "atlas.cluster",
    name: c.name,
    region: region?.regionName ?? c.providerSettings?.regionName,
    status,
    meta: {
      type: size,
      free: free || undefined,
      shared: shared || undefined,
      cloud: region?.backingProviderName ?? c.providerSettings?.backingProviderName ?? region?.providerName,
      state: c.stateName,
      version: c.mongoDBVersion,
      diskGb: spec?.diskSizeGB ?? c.providerSettings?.diskSizeGB,
      nodes: nodes.length || undefined,
      project: project.name,
      projectId: project.id,
      quiet,
      lastError,
    },
  };
}

const OPS = ["OPCOUNTER_QUERY", "OPCOUNTER_INSERT", "OPCOUNTER_UPDATE", "OPCOUNTER_DELETE"];
const CPU = ["SYSTEM_NORMALIZED_CPU_USER", "SYSTEM_NORMALIZED_CPU_KERNEL"];

/** Parts that make one number (reads + writes; user + kernel CPU) are added per period. */
export function mapMeasurements(externalId: string, r: AtlasMeasurements, window: SyncWindow): MetricPoint[] {
  const out: MetricPoint[] = [];
  for (const [name, parts] of [["db.connections", ["CONNECTIONS"]], ["db.ops_per_sec", OPS], ["cpu.percent", CPU]] as const) {
    const byTime = new Map<number, number>();
    for (const m of r.measurements ?? []) {
      if (!m.name || !(parts as readonly string[]).includes(m.name)) continue;
      for (const p of m.dataPoints ?? []) {
        const t = new Date(p.timestamp).getTime();
        if (typeof p.value !== "number" || Number.isNaN(t) || t < window.start.getTime() || t >= window.end.getTime()) continue;
        byTime.set(t, (byTime.get(t) ?? 0) + p.value);
      }
    }
    for (const [t, value] of byTime) out.push({ externalId, name, value: Math.round(value * 100) / 100, ts: new Date(t) });
  }
  return out;
}

/* ───────────── credentials ───────────── */

export function parseAtlasCreds(input: unknown): ReturnType<CloudConnector<AtlasCreds>["parseCredentials"]> {
  const o = (input ?? {}) as Record<string, unknown>;
  const clientId = String(o.clientId ?? "").trim();
  const clientSecret = String(o.clientSecret ?? "").trim();
  if (/^mongodb(\+srv)?:\/\//i.test(clientId) || /^mongodb(\+srv)?:\/\//i.test(clientSecret))
    return fail("Isso é o endereço de conexão do banco. O Aero não entra no seu banco: use o Client ID e o Secret de uma conta de serviço do Atlas.");
  if (/^[a-z]{8}$/.test(clientId)) return fail("Isso parece uma API key antiga (chave pública). Crie uma conta de serviço (Service Account) e use o Client ID dela.");
  if (clientId.length < 12 || /[\s:]/.test(clientId)) return fail("Cole o Client ID da conta de serviço do Atlas, sem espaços.");
  if (clientSecret.length < 12 || /\s/.test(clientSecret)) return fail("Cole o Client Secret da conta de serviço, sem espaços. Ele só aparece uma vez no Atlas.");
  return ok({ clientId, clientSecret });
}

/* ───────────── connector ───────────── */

export function atlasConnector(fetchImpl: typeof fetch = fetch): CloudConnector<AtlasCreds> {
  const send = async (url: string, init: RequestInit) => {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new ConnectorError("Sem resposta do MongoDB Atlas. Tentaremos de novo na próxima coleta.", "network");
    }
  };

  async function token(c: AtlasCreds): Promise<string> {
    const res = await send(`${HOST}/api/oauth/token`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString("base64")}`,
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    if (res.status === 429 || res.status >= 500) throw new ConnectorError("O login do Atlas está indisponível agora. Tentaremos de novo na próxima coleta.", "network");
    const body = (await res.json().catch(() => null)) as { access_token?: string } | null;
    if (!res.ok || !body?.access_token) throw new ConnectorError("O Atlas recusou a conta de serviço. Confira o Client ID e o Secret (o Secret vence: gere outro na conta de serviço).", "auth");
    return body.access_token;
  }

  async function call<T>(bearer: string, path: string, version: string): Promise<T> {
    const res = await send(`${API}${path}`, { headers: { authorization: `Bearer ${bearer}`, accept: accept(version) } });
    if (res.status === 401) throw new ConnectorError("O Atlas recusou a conta de serviço.", "auth");
    if (res.status === 403) {
      const body = (await res.json().catch(() => null)) as { errorCode?: string } | null;
      throw new ConnectorError(
        /IP|ACCESS_LIST/i.test(body?.errorCode ?? "")
          ? "O Atlas bloqueou o endereço IP do Aero. Na conta de serviço, acrescente o IP do servidor à lista de acesso da API (API Access List)."
          : "Acesso negado pelo Atlas: a conta de serviço precisa da função de leitura no projeto, e o IP do servidor precisa estar na lista de acesso da API (API Access List).",
        "permission",
      );
    }
    if (res.status === 429) throw new ConnectorError("O Atlas pediu para ir mais devagar (limite de requisições).", "provider");
    if (!res.ok) throw new ConnectorError(`Erro do MongoDB Atlas (HTTP ${res.status}).`, "provider");
    return (await res.json()) as T;
  }

  async function list<T>(bearer: string, path: string, version: string): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await call<{ results?: T[] }>(bearer, `${path}?itemsPerPage=500&pageNum=${page}`, version);
      out.push(...(r.results ?? []));
      if ((r.results?.length ?? 0) < 500) break;
    }
    return out;
  }

  return {
    id: "mongodb-atlas",
    displayName: "MongoDB Atlas",
    pollIntervalSec: 300,
    stepSec: 300,
    lagSec: 300,
    maxBackfillSec: 24 * 3600,
    parseCredentials: parseAtlasCreds,

    async sync(creds, { window, now = new Date() }) {
      const bearer = await token(creds);
      const projects = await list<{ id: string; name: string }>(bearer, "/groups", "2023-01-01");
      const warnings = new Set<string>();
      let incomplete = false;
      const soft = async <T>(p: Promise<T>, fallback: T, what: string, listing: boolean): Promise<T> => {
        try {
          return await p;
        } catch (err) {
          if (err instanceof ConnectorError && (err.kind === "auth" || err.kind === "network")) throw err;
          if (listing) incomplete = true;
          warnings.add(`Não foi possível ler ${what}: ${err instanceof ConnectorError ? err.message : "erro inesperado."}`);
          return fallback;
        }
      };

      const metrics: MetricPoint[] = [];
      const perProject = await pool(projects, 3, async (g) => {
        const [clusters, flex, processes] = await Promise.all([
          soft(list<AtlasCluster>(bearer, `/groups/${g.id}/clusters`, "2024-08-05"), [], `os clusters de ${g.name}`, true),
          soft(list<AtlasCluster>(bearer, `/groups/${g.id}/flexClusters`, "2024-11-13"), [], `os clusters Flex de ${g.name}`, true),
          soft(list<AtlasProcess>(bearer, `/groups/${g.id}/processes`, "2023-01-01"), [], `os nós de ${g.name}`, false),
        ]);
        const seen = new Set(flex.map((c) => c.id));
        const all = [...flex.map((c) => ({ c, isFlex: true })), ...clusters.filter((c) => !seen.has(c.id)).map((c) => ({ c, isFlex: false }))];
        const found = await pool(all, 3, async ({ c, isFlex }) => {
          const own = processesOf(c, processes);
          const resource = mapCluster(c, own, g, isFlex, now);
          const primary = own.find(isPrimary);
          if (window && primary && resource.status !== "sleeping" && !resource.meta?.quiet) {
            const names = ["CONNECTIONS", ...OPS, ...(resource.meta?.shared ? [] : CPU)];
            const qs = new URLSearchParams([["granularity", "PT5M"], ["start", window.start.toISOString()], ["end", window.end.toISOString()], ...names.map((n) => ["m", n])]);
            const r = await soft(
              call<AtlasMeasurements>(bearer, `/groups/${g.id}/processes/${encodeURIComponent(primary.id)}/measurements?${qs}`, "2023-01-01"),
              {},
              `as métricas de ${c.name}`,
              false,
            );
            metrics.push(...mapMeasurements(c.id, r, window));
          }
          return resource;
        });
        return found;
      });
      const resources = perProject.flat();
      if (!projects.length) warnings.add("A conta de serviço não vê nenhum projeto. Dê a ela a função Project Read Only no projeto, ou Organization Read Only.");
      else if (!resources.length && !incomplete) warnings.add("Nenhum cluster nos projetos que a conta de serviço vê.");
      const n = projects.length;
      return {
        account: n === 1 ? `projeto ${projects[0]!.name}` : `${n} projetos`,
        resources,
        metrics,
        warnings: [...warnings],
        ...(incomplete ? { incomplete } : {}),
        ...(window ? { metricsNote: `Atlas: ${metrics.length} ponto(s) de ${resources.length} cluster(s)` } : {}),
      };
    },
  };
}
