/**
 * Render, read-only, through the public REST API (https://api.render.com/v1) with an API key (rnd_…).
 * Watches the service without waking it: nothing here calls the service's own URL.
 *
 *  - Services: type, region, plan, URL, suspended (and by whom).
 *  - Latest deploys: a failed deploy while an older version stays live = "atenção"; nothing live = down.
 *  - Recent events: `server_failed` without a later `server_available` = the server crashed (down).
 *  - HTTP requests per hour (Metrics API; free services may not report: silently skipped).
 *
 * Free web services sleep after 15 min without visits. The API has no "sleeping" flag, but a sleeping
 * service has no running instance: `GET /services/{id}/instances` = [] → "Dormindo" (no alert).
 */
import type { HealthStatus, MetricPoint, Resource } from "../types";
import { ConnectorError, fail, ok, pool, type CloudConnector, type SyncWindow } from "./types";

export interface RenderCreds {
  apiKey: string;
}

const API = "https://api.render.com/v1";

export type RenderServiceType = "static_site" | "web_service" | "private_service" | "background_worker" | "cron_job";

export interface RenderService {
  id: string;
  name: string;
  type: RenderServiceType;
  suspended: "suspended" | "not_suspended";
  suspenders?: string[];
  dashboardUrl?: string;
  branch?: string;
  repo?: string;
  autoDeploy?: "yes" | "no";
  serviceDetails?: {
    region?: string;
    plan?: string;
    url?: string;
    runtime?: string;
    env?: string;
    numInstances?: number;
    schedule?: string;
  };
}

export type DeployStatus =
  | "created"
  | "queued"
  | "build_in_progress"
  | "update_in_progress"
  | "live"
  | "deactivated"
  | "build_failed"
  | "update_failed"
  | "canceled"
  | "pre_deploy_in_progress"
  | "pre_deploy_failed";

export interface RenderDeploy {
  id: string;
  status?: DeployStatus;
  trigger?: string;
  commit?: { id?: string; message?: string; createdAt?: string };
  createdAt?: string;
  finishedAt?: string;
}

export interface RenderEvent {
  id: string;
  timestamp: string;
  type: string;
  details?: { reason?: unknown; [k: string]: unknown };
}

export interface RenderMetricSeries {
  labels?: { field: string; value: string }[];
  values?: { timestamp: string; value: number }[];
  unit?: string;
}

/* ───────────── status ───────────── */

const FAILED: DeployStatus[] = ["build_failed", "update_failed", "pre_deploy_failed"];
const IN_PROGRESS: DeployStatus[] = ["created", "queued", "build_in_progress", "update_in_progress", "pre_deploy_in_progress"];
/** Service types that run a server (the others are a static site or a scheduled job). */
const RUNS_SERVER: RenderServiceType[] = ["web_service", "private_service", "background_worker"];

const SUSPENDER_PT: Record<string, string> = {
  billing: "pagamento pendente",
  admin: "suspenso pelo Render",
  stuck_crashlooping: "reiniciando sem parar",
  hipaa_enablement: "migração HIPAA",
  parent_service: "serviço principal suspenso",
};

/** Plain-language reason from a crash event ("Out of memory (used over 512Mi)" etc.). */
function eventReason(e: RenderEvent | undefined): string | null {
  const r = e?.details?.reason;
  if (!r) return null;
  if (typeof r === "string") return r.slice(0, 160);
  if (typeof r === "object") {
    const o = r as Record<string, unknown>;
    const msg = Object.values(o).find((v) => typeof v === "string" || (v && typeof v === "object"));
    if (typeof msg === "string") return msg.slice(0, 160);
    if (msg && typeof msg === "object") {
      const inner = Object.values(msg as Record<string, unknown>).find((v) => typeof v === "string");
      if (typeof inner === "string") return inner.slice(0, 160);
    }
  }
  return null;
}

export interface ServiceVerdict {
  status: HealthStatus;
  /** Why it is not healthy, in Portuguese (goes into the incident detail). */
  reason: string | null;
  deploy: { status?: DeployStatus; at?: string; commit?: string; trigger?: string } | null;
  /** Free service with no running instance (spun down after 15 min idle). */
  asleep?: boolean;
  /** Running instances, when asked (free web services); null = unknown. */
  instances?: number | null;
}

/**
 * One service's health from what the API says.
 *  - Suspended by you = "Dormindo" (on purpose, no alert); by billing / Render / crash loop = down.
 *  - Last server event `server_failed` (no `server_available` after it) = down.
 *  - Latest finished deploy failed: an older live version still serves = atenção; none live = down.
 */
export function serviceVerdict(s: RenderService, deploys: readonly RenderDeploy[], events: readonly RenderEvent[], instances: number | null = null): ServiceVerdict {
  const sorted = [...deploys].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  const latest = sorted[0];
  const deploy = latest
    ? { status: latest.status, at: latest.finishedAt ?? latest.createdAt, commit: latest.commit?.message?.split("\n")[0]?.slice(0, 120), trigger: latest.trigger }
    : null;

  if (s.suspended === "suspended") {
    const by = (s.suspenders ?? []).filter((x) => x !== "user");
    if (!by.length) return { status: "sleeping", reason: null, deploy };
    return { status: "down", reason: `suspenso: ${by.map((x) => SUSPENDER_PT[x] ?? x).join(", ")}`, deploy };
  }

  if (RUNS_SERVER.includes(s.type)) {
    const server = [...events]
      .filter((e) => e.type === "server_failed" || e.type === "server_available")
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];
    if (server?.type === "server_failed") {
      const why = eventReason(server);
      return { status: "down", reason: `o servidor caiu${why ? ` (${why})` : ""}`, deploy };
    }
  }

  const finished = sorted.find((d) => d.status && !IN_PROGRESS.includes(d.status));
  if (finished?.status && FAILED.includes(finished.status)) {
    const live = sorted.some((d) => d.status === "live");
    const what = finished.status === "build_failed" ? "o build falhou" : finished.status === "pre_deploy_failed" ? "o pre-deploy falhou" : "a atualização falhou";
    return live
      ? { status: "degraded", reason: `último deploy: ${what}; a versão anterior continua no ar`, deploy }
      : { status: "down", reason: `deploy: ${what} e não há versão no ar`, deploy };
  }
  // Free plan with nothing running = asleep (wakes on the next visit). Not an outage.
  if (s.serviceDetails?.plan === "free" && s.type === "web_service" && instances === 0) return { status: "sleeping", reason: null, deploy, asleep: true, instances };
  return { status: "healthy", reason: null, deploy, instances };
}

export function mapService(s: RenderService, v: ServiceVerdict): Resource {
  const d = s.serviceDetails ?? {};
  return {
    externalId: s.id,
    kind: `render.${s.type}`,
    name: s.name,
    region: s.type === "static_site" ? "global" : d.region,
    status: v.status,
    meta: {
      id: s.id,
      type: s.type,
      plan: d.plan ?? (s.type === "static_site" ? "static" : undefined),
      free: d.plan === "free",
      url: d.url,
      runtime: d.runtime ?? d.env,
      schedule: d.schedule,
      branch: s.branch,
      dashboardUrl: s.dashboardUrl,
      suspended: s.suspended === "suspended",
      asleep: v.asleep || undefined,
      instances: v.instances ?? undefined,
      deploy: v.deploy ?? undefined,
      // Read by the alert engine: "Último erro: …" in the incident.
      lastError: v.reason,
    },
  };
}

/** HTTP requests per hour per service, only inside the window (windows never overlap). */
export function mapRequests(series: readonly RenderMetricSeries[], ids: ReadonlySet<string>, window: SyncWindow): MetricPoint[] {
  const out = new Map<string, MetricPoint>();
  for (const s of series) {
    // The series names its service in a label; without one (single service asked), it is that service.
    const named = s.labels?.find((l) => /^srv-/.test(l.value))?.value;
    const id = named ? (ids.has(named) ? named : undefined) : ids.size === 1 ? [...ids][0] : undefined;
    if (!id) continue;
    for (const v of s.values ?? []) {
      const ts = new Date(v.timestamp);
      if (Number.isNaN(ts.getTime()) || ts < window.start || ts >= window.end) continue;
      // Several series per service (status codes, hosts): add them up per hour.
      const key = `${id}|${ts.toISOString()}`;
      const p = out.get(key) ?? { externalId: id, name: "render.requests", value: 0, ts };
      p.value += Number(v.value) || 0;
      out.set(key, p);
    }
  }
  return [...out.values()];
}

/* ───────────── credentials ───────────── */

export function parseRenderCreds(input: unknown): ReturnType<CloudConnector<RenderCreds>["parseCredentials"]> {
  const apiKey = String((input as Record<string, unknown> | null)?.apiKey ?? "").trim();
  if (!apiKey) return fail("Cole a API key do Render.");
  if (!/^rnd_[A-Za-z0-9]{16,}$/.test(apiKey)) return fail("A API key do Render começa com rnd_. Copie de novo, sem espaços (Account Settings → API Keys).");
  return ok({ apiKey });
}

/* ───────────── connector ───────────── */

/** API list items come wrapped ({ service, cursor }); accept bare objects too. */
function unwrap<T>(items: unknown, key: string): { item: T; cursor?: string }[] {
  if (!Array.isArray(items)) return [];
  return items.map((x) => {
    const o = x as Record<string, unknown>;
    return o && typeof o === "object" && key in o ? { item: o[key] as T, cursor: o.cursor as string | undefined } : { item: x as T };
  });
}

export function renderConnector(fetchImpl: typeof fetch = fetch): CloudConnector<RenderCreds> {
  async function call<T>(creds: RenderCreds, path: string): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${API}${path}`, {
        headers: { authorization: `Bearer ${creds.apiKey}`, accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ConnectorError("Sem resposta do Render. Tentaremos de novo na próxima coleta.", "network");
    }
    if (res.status === 401) throw new ConnectorError("O Render recusou a API key. Ela pode ter sido apagada: crie outra em Account Settings → API Keys.", "auth");
    if (res.status === 403) throw new ConnectorError("A API key não tem acesso a este recurso do Render.", "permission");
    if (res.status === 429) throw new ConnectorError("O Render pediu para ir mais devagar (limite de requisições). Tentaremos na próxima coleta.", "network");
    if (!res.ok) throw new ConnectorError(`Erro do Render (HTTP ${res.status}).`, "provider");
    return (await res.json()) as T;
  }

  async function services(creds: RenderCreds): Promise<RenderService[]> {
    const out: RenderService[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const rows = unwrap<RenderService>(await call<unknown>(creds, `/services?limit=100&includePreviews=false${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`), "service");
      out.push(...rows.map((r) => r.item).filter((s) => s?.id));
      cursor = rows.at(-1)?.cursor;
      if (rows.length < 100 || !cursor) break;
    }
    return out;
  }

  return {
    id: "render",
    displayName: "Render",
    pollIntervalSec: 300,
    stepSec: 3600,
    lagSec: 300,
    maxBackfillSec: 24 * 3600,
    parseCredentials: parseRenderCreds,

    async sync(creds, { window, now = new Date() }) {
      const list = await services(creds);
      const warnings = new Set<string>();
      const resources: Resource[] = [];
      // Events of the last 24 h: a crash that hasn't recovered stays visible until a server_available.
      const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
      await pool(list, 4, async (s) => {
        const soft = <T>(p: Promise<T>, fallback: T, what: string) =>
          p.catch((err: unknown) => {
            if (err instanceof ConnectorError && (err.kind === "auth" || err.kind === "network")) throw err;
            warnings.add(`Não foi possível ler ${what} de ${s.name}.`);
            return fallback;
          });
        const free = s.type === "web_service" && s.serviceDetails?.plan === "free" && s.suspended !== "suspended";
        const [deploys, events, instances] = await Promise.all([
          soft(call<unknown>(creds, `/services/${s.id}/deploys?limit=5`).then((r) => unwrap<RenderDeploy>(r, "deploy").map((x) => x.item)), [] as RenderDeploy[], "os deploys"),
          RUNS_SERVER.includes(s.type) && s.suspended !== "suspended"
            ? soft(call<unknown>(creds, `/services/${s.id}/events?limit=100&startTime=${encodeURIComponent(since)}`).then((r) => unwrap<RenderEvent>(r, "event").map((x) => x.item)), [] as RenderEvent[], "os eventos")
            : ([] as RenderEvent[]),
          // Free web services: running instances tell whether it is asleep (unknown on failure).
          free
            ? call<unknown>(creds, `/services/${s.id}/instances`)
                .then((r) => (Array.isArray(r) ? r.length : null))
                .catch((err: unknown) => {
                  if (err instanceof ConnectorError && (err.kind === "auth" || err.kind === "network")) throw err;
                  return null;
                })
            : null,
        ]);
        resources.push(mapService(s, serviceVerdict(s, deploys, events, instances)));
      });
      // Keep the provider's order (pool finishes out of order).
      const order = new Map(list.map((s, i) => [s.id, i]));
      resources.sort((a, b) => (order.get(a.externalId) ?? 0) - (order.get(b.externalId) ?? 0));

      // Requests per hour for services that serve HTTP. Free services may not report: no warning.
      const metrics: MetricPoint[] = [];
      const notes: string[] = [];
      const web = list.filter((s) => s.type === "web_service" && s.suspended !== "suspended").map((s) => s.id);
      if (window && web.length) {
        for (let i = 0; i < web.length; i += 20) {
          const chunk = web.slice(i, i + 20);
          const qs = chunk.map((id) => `resource=${id}`).join("&");
          try {
            const series = await call<RenderMetricSeries[]>(
              creds,
              `/metrics/http-requests?${qs}&startTime=${encodeURIComponent(window.start.toISOString())}&endTime=${encodeURIComponent(window.end.toISOString())}&resolutionSeconds=3600`,
            );
            const list2 = Array.isArray(series) ? series : [];
            const got = mapRequests(list2, new Set(chunk), window);
            metrics.push(...got);
            const values = list2.flatMap((x) => x.values ?? []);
            const times = values.map((v) => v.timestamp).sort();
            notes.push(
              `requisições ${window.start.toISOString().slice(11, 16)}–${window.end.toISOString().slice(11, 16)} UTC: ${list2.length} série(s), ${values.length} ponto(s), ${got.length} aproveitado(s)` +
                (times.length ? ` · pontos de ${times[0]} a ${times.at(-1)}` : ""),
            );
          } catch (err) {
            if (err instanceof ConnectorError && err.kind === "auth") throw err;
            notes.push(`requisições: falhou (${err instanceof ConnectorError ? err.message.slice(0, 120) : "erro"})`);
          }
        }
      }

      if (!resources.length) warnings.add("A API key não enxerga nenhum serviço. Confira se ela é da conta (ou do workspace) onde estão os serviços.");
      return {
        account: `${resources.length} ${resources.length === 1 ? "serviço" : "serviços"}`,
        resources,
        metrics,
        warnings: [...warnings],
        ...(notes.length ? { metricsNote: notes.join(" | ") } : {}),
      };
    },
  };
}
