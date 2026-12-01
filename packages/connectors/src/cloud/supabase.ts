/**
 * Supabase, read-only, through the Management API with a personal access token (sbp_…):
 * projects, per-service health and API request counts. Paused free projects show as "Dormindo".
 */
import type { HealthStatus, MetricPoint, Resource } from "../types";
import { ConnectorError, fail, ok, pool, type CloudConnector, type SyncWindow } from "./types";

export interface SupabaseCreds {
  accessToken: string;
}

const API = "https://api.supabase.com/v1";

export interface SbProject {
  id: string;
  ref?: string;
  name: string;
  region: string;
  status: string;
  organization_id?: string;
  database?: { version?: string };
}
export interface SbHealth {
  name: string;
  healthy: boolean;
  status: string;
  error?: string;
}
export interface SbApiCounts {
  result?: {
    timestamp: string | number;
    total_rest_requests?: number;
    total_auth_requests?: number;
    total_storage_requests?: number;
    total_realtime_requests?: number;
  }[];
  error?: unknown;
}

export function projectStatus(status: string): HealthStatus {
  switch (status) {
    case "ACTIVE_HEALTHY":
      return "healthy";
    case "INACTIVE":
    case "PAUSED":
      return "sleeping"; // free projects pause after a week idle; not an outage
    case "ACTIVE_UNHEALTHY":
    case "INIT_FAILED":
    case "RESTORE_FAILED":
    case "PAUSE_FAILED":
    case "UPGRADE_FAILED":
      return "down";
    case "COMING_UP":
    case "GOING_DOWN":
    case "PAUSING":
    case "RESTORING":
    case "RESTARTING":
    case "UPGRADING":
    case "RESIZING":
      return "degraded";
    default:
      return "unknown";
  }
}

const SERVICE_PT: Record<string, string> = {
  db: "banco",
  auth: "login",
  rest: "API REST",
  storage: "arquivos",
  realtime: "tempo real",
  pooler: "pooler",
};

/**
 * Exposed schemas of the project's Data API (PostgREST), from `GET /projects/{ref}/postgrest`.
 * Only `db_schema` is read: the same answer carries the JWT secret, which is never kept.
 * [] = Data API turned off (no schema exposed); null = unknown.
 */
export function restSchemas(cfg: unknown): string[] | null {
  const raw = (cfg as { db_schema?: unknown } | null)?.db_schema;
  if (typeof raw !== "string") return null;
  return raw
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

/**
 * The project's status, made worse by any unhealthy service (database down = project down).
 * `restOff`: the Data API was turned off on purpose (common when the app talks to Postgres directly,
 * like Aero itself). PostgREST then fails its health check and fills the logs with schema errors;
 * that is not an outage, so the "rest" failure is ignored (and listed in `ignored`).
 */
export function withHealth(
  base: HealthStatus,
  health: SbHealth[] | null,
  restOff = false,
): { status: HealthStatus; unhealthy: string[]; ignored: string[]; errors: Record<string, string> } {
  if (!health || base !== "healthy") return { status: base, unhealthy: [], ignored: [], errors: {} };
  const failing = health.filter((h) => !h.healthy);
  const errors = Object.fromEntries(failing.map((h) => [h.name, `${h.status}${h.error ? `: ${h.error}` : ""}`.slice(0, 300)]));
  const skip = (h: SbHealth) => restOff && h.name === "rest";
  const bad = failing.filter((h) => !skip(h));
  const ignored = failing.filter(skip).map(() => "API REST (desligada no projeto)");
  if (!bad.length) return { status: "healthy", unhealthy: [], ignored, errors };
  return {
    status: bad.some((h) => h.name === "db") ? "down" : "degraded",
    unhealthy: bad.map((h) => SERVICE_PT[h.name] ?? h.name),
    ignored,
    errors,
  };
}

export function mapProjects(projects: SbProject[], health: Map<string, SbHealth[] | null>, rest: Map<string, string[] | null> = new Map()): Resource[] {
  return projects
    .filter((p) => p.status !== "REMOVED")
    .map((p) => {
      const ref = p.ref ?? p.id;
      const schemas = rest.get(ref) ?? null;
      const h = withHealth(projectStatus(p.status), health.get(ref) ?? null, schemas?.length === 0);
      return {
        externalId: ref,
        kind: "supabase.project",
        name: p.name,
        region: p.region,
        status: h.status,
        meta: {
          id: ref,
          state: p.status,
          postgres: p.database?.version,
          unhealthy: h.unhealthy,
          ignored: h.ignored.length ? h.ignored : undefined,
          restSchemas: schemas ?? undefined,
          healthErrors: Object.keys(h.errors).length ? h.errors : undefined,
        },
      };
    });
}

/** Request counts inside the window only (windows never overlap, so nothing is counted twice). */
export function mapApiCounts(ref: string, res: SbApiCounts, window: SyncWindow): MetricPoint[] {
  const out: MetricPoint[] = [];
  for (const row of res.result ?? []) {
    const ts = new Date(typeof row.timestamp === "number" && row.timestamp > 1e14 ? row.timestamp / 1000 : row.timestamp); // µs or ISO
    if (Number.isNaN(ts.getTime()) || ts < window.start || ts >= window.end) continue;
    const total = (row.total_rest_requests ?? 0) + (row.total_auth_requests ?? 0) + (row.total_storage_requests ?? 0) + (row.total_realtime_requests ?? 0);
    out.push({ externalId: ref, name: "supabase.requests", value: total, ts });
  }
  return out;
}

export function parseSupabaseCreds(input: unknown): ReturnType<CloudConnector<SupabaseCreds>["parseCredentials"]> {
  const accessToken = String((input as Record<string, unknown> | null)?.accessToken ?? "").trim();
  if (!accessToken) return fail("Cole o access token do Supabase.");
  if (accessToken.startsWith("eyJ")) return fail("Isso é uma chave de projeto (anon/service_role). Use um access token da conta: Account → Access Tokens (começa com sbp_).");
  if (!/^sbp_[A-Za-z0-9]{20,}$/.test(accessToken)) return fail("O access token do Supabase começa com sbp_. Copie de novo, sem espaços.");
  return ok({ accessToken });
}

export function supabaseConnector(fetchImpl: typeof fetch = fetch): CloudConnector<SupabaseCreds> {
  async function call<T>(creds: SupabaseCreds, path: string): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${API}${path}`, {
        headers: { authorization: `Bearer ${creds.accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ConnectorError("Sem resposta do Supabase. Tentaremos de novo na próxima coleta.", "network");
    }
    if (res.status === 401) throw new ConnectorError("O Supabase recusou o token. Ele pode ter sido revogado ou expirado: gere outro em Account → Access Tokens.", "auth");
    if (res.status === 403)
      throw new ConnectorError(
        `O token não tem permissão para ${path.includes("/health") ? "ver a saúde dos projetos" : path.includes("analytics") ? "ver as estatísticas" : "listar projetos"}.`,
        "permission",
      );
    if (res.status === 429) throw new ConnectorError("O Supabase pediu para ir mais devagar (limite de requisições). Tentaremos na próxima coleta.", "network");
    if (!res.ok) throw new ConnectorError(`Erro do Supabase (HTTP ${res.status}).`, "provider");
    return (await res.json()) as T;
  }

  return {
    id: "supabase",
    displayName: "Supabase",
    pollIntervalSec: 300,
    stepSec: 3600,
    lagSec: 600,
    maxBackfillSec: 24 * 3600,
    parseCredentials: parseSupabaseCreds,

    async sync(creds, { window }) {
      const projects = await call<SbProject[]>(creds, "/projects");
      const warnings = new Set<string>();
      const health = new Map<string, SbHealth[] | null>();
      const rest = new Map<string, string[] | null>();
      const metrics: MetricPoint[] = [];
      const active = projects.filter((p) => p.status === "ACTIVE_HEALTHY");
      await pool(active, 4, async (p) => {
        const ref = p.ref ?? p.id;
        const [h, counts] = await Promise.all([
          call<SbHealth[]>(creds, `/projects/${ref}/health?services=db,auth,rest,storage,realtime`).catch((err: unknown) => {
            if (err instanceof ConnectorError && err.kind === "auth") throw err;
            warnings.add(err instanceof Error ? err.message : "Falha ao ver a saúde do projeto.");
            return null;
          }),
          window
            ? call<SbApiCounts>(creds, `/projects/${ref}/analytics/endpoints/usage.api-counts?interval=1day`).catch((err: unknown) => {
                if (err instanceof ConnectorError && err.kind === "auth") throw err;
                warnings.add(err instanceof Error ? err.message : "Falha ao ler as estatísticas.");
                return null;
              })
            : null,
        ]);
        health.set(ref, h);
        // REST failing: check whether the Data API is simply turned off (then it is not a problem).
        if (h?.some((x) => x.name === "rest" && !x.healthy))
          rest.set(ref, restSchemas(await call<unknown>(creds, `/projects/${ref}/postgrest`).catch(() => null)));
        if (counts && window) metrics.push(...mapApiCounts(ref, counts, window));
      });
      const resources = mapProjects(projects, health, rest);
      if (!resources.length) warnings.add("O token não enxerga nenhum projeto.");
      return {
        account: `${resources.length} ${resources.length === 1 ? "projeto" : "projetos"}`,
        resources,
        metrics,
        warnings: [...warnings],
      };
    },
  };
}
