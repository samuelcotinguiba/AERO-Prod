import type { Connector, HealthStatus, MetricPoint, Resource } from "./types";

export interface HttpCreds {
  endpoints: { name: string; url: string; expectStatus?: number; slowMs?: number }[];
}

export interface ProbeResult {
  status: HealthStatus;
  latencyMs: number;
  httpStatus?: number;
  /** Short reason in Portuguese when it failed ("tempo esgotado", "HTTP 503"...). */
  error?: string;
}

function reason(err: unknown): string {
  if (err instanceof RefusedTarget) return err.message.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase());
  const e = err as { name?: string; cause?: { code?: string } };
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return "tempo esgotado";
  switch (e?.cause?.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "domínio não encontrado";
    case "ECONNREFUSED":
      return "conexão recusada";
    case "ECONNRESET":
      return "conexão interrompida";
    case "CERT_HAS_EXPIRED":
      return "certificado SSL expirado";
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return "certificado SSL inválido";
    default:
      return "sem resposta";
  }
}

const MAX_REDIRECTS = 10;
class RefusedTarget extends Error {}

/**
 * Follows redirects one by one, asking `checkUrl` before each request: a public address may redirect (or its
 * DNS may later point) to the server's own network. The saved headers never go to another origin.
 */
async function guardedFetch(url: string, init: RequestInit & { headers: Record<string, string> }, userHeaders: Record<string, string>, fetchImpl: typeof fetch, checkUrl: CheckUrl): Promise<Response> {
  let current = url;
  let extra = userHeaders;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = await checkUrl(current);
    if (!target.ok) throw new RefusedTarget(target.error);
    const res = await fetchImpl(current, { ...init, headers: { ...init.headers, ...extra }, redirect: "manual" });
    const location = [301, 302, 303, 307, 308].includes(res.status) ? res.headers.get("location") : null;
    if (!location) return res;
    await res.body?.cancel().catch(() => {});
    const next = new URL(location, current);
    if (next.origin !== new URL(current).origin) extra = {};
    current = next.href;
  }
  throw new RefusedTarget("Redirecionamentos demais.");
}

export type CheckUrl = (url: string) => Promise<{ ok: true } | { ok: false; error: string }>;

export async function probe(
  url: string,
  opts: { expectStatus?: number; slowMs?: number; timeoutMs?: number; headers?: Record<string, string>; fetchImpl?: typeof fetch; checkUrl?: CheckUrl } = {},
): Promise<ProbeResult> {
  const { expectStatus = 200, slowMs = 1500, timeoutMs = 10_000, headers, fetchImpl = fetch, checkUrl } = opts;
  const start = performance.now();
  try {
    const init = { method: "GET", headers: { "user-agent": "AeroUptime/1.0 (+monitoramento)" }, signal: AbortSignal.timeout(timeoutMs) };
    const res = checkUrl
      ? await guardedFetch(url, init, headers ?? {}, fetchImpl, checkUrl)
      : await fetchImpl(url, { ...init, redirect: "follow", headers: { ...init.headers, ...headers } });
    const latencyMs = Math.round(performance.now() - start);
    // Don't download the body; we only need the status.
    await res.body?.cancel().catch(() => {});
    if (res.status !== expectStatus) return { status: "down", latencyMs, httpStatus: res.status, error: `HTTP ${res.status} (esperado ${expectStatus})` };
    return { status: latencyMs > slowMs ? "degraded" : "healthy", latencyMs, httpStatus: res.status };
  } catch (err) {
    return { status: "down", latencyMs: Math.round(performance.now() - start), error: reason(err) };
  }
}

export const httpConnector: Connector<HttpCreds> = {
  id: "http",
  displayName: "HTTP / Uptime",

  async validate(creds) {
    if (!creds.endpoints?.length) return { ok: false, error: "Adicione ao menos um endpoint" };
    for (const e of creds.endpoints) {
      try {
        new URL(e.url);
      } catch {
        return { ok: false, error: `URL inválida: ${e.url}` };
      }
    }
    return { ok: true, value: undefined };
  },

  async discover(creds) {
    return Promise.all(
      creds.endpoints.map(async (e): Promise<Resource> => {
        const r = await probe(e.url, e);
        return { externalId: e.url, kind: "http.endpoint", name: e.name, status: r.status };
      }),
    );
  },

  async collect(creds) {
    const now = new Date();
    const points: MetricPoint[] = [];
    await Promise.all(
      creds.endpoints.map(async (e) => {
        const r = await probe(e.url, e);
        points.push(
          { externalId: e.url, name: "http.latency_ms", value: r.latencyMs, ts: now },
          { externalId: e.url, name: "http.up", value: r.status === "down" ? 0 : 1, ts: now },
        );
      }),
    );
    return points;
  },
};
