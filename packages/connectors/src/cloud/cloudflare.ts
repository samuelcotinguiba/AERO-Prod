/**
 * Cloudflare, read-only:
 *  - zones (REST) and hourly traffic per zone (GraphQL Analytics):
 *    Zone → Zone → Read and Zone → Analytics → Read;
 *  - R2 buckets (REST) with size, objects and operations (GraphQL Analytics):
 *    Account → Workers R2 Storage → Read and Account → Account Analytics → Read.
 * Either half is optional: a token with only zones (or only R2) works; see docs/conectores.md.
 */
import type { HealthStatus, MetricPoint, Resource } from "../types";
import { ConnectorError, fail, ok, type CloudConnector, type SyncWindow } from "./types";
import { R2_QUERY, latestSizes, mapBuckets, mapR2Metrics, type CfAccount, type CfBucket, type R2GraphqlResponse } from "./cloudflare-r2";

export interface CloudflareCreds {
  apiToken: string;
}

const API = "https://api.cloudflare.com/client/v4";

interface CfEnvelope<T> {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
  result_info?: { page: number; total_pages: number };
}

export interface CfZone {
  id: string;
  name: string;
  status: string; // active | pending | initializing | moved | deleted | deactivated | read only
  paused?: boolean;
  plan?: { name?: string };
}

export interface CfHourGroup {
  dimensions: { datetime: string };
  sum: {
    requests: number;
    cachedRequests: number;
    threats: number;
    responseStatusMap?: { edgeResponseStatus: number; requests: number }[];
  };
}
export interface CfGraphqlResponse {
  data?: {
    viewer?: {
      zones?: { zoneTag: string; httpRequests1hGroups?: CfHourGroup[] }[];
    };
  } | null;
  errors?: { message: string }[] | null;
}

export function zoneStatus(z: Pick<CfZone, "status" | "paused">): HealthStatus {
  if (z.paused) return "sleeping"; // Cloudflare off on purpose: traffic goes straight to the origin
  if (z.status === "active") return "healthy";
  if (z.status === "pending" || z.status === "initializing") return "degraded"; // nameservers not pointed yet
  if (z.status === "moved" || z.status === "deactivated") return "down";
  return "unknown";
}

export function mapZones(zones: CfZone[]): Resource[] {
  return zones
    .filter((z) => z.status !== "deleted")
    .map((z) => ({
      externalId: z.id,
      kind: "cloudflare.zone",
      name: z.name,
      region: "global",
      status: zoneStatus(z),
      meta: {
        id: z.id,
        plan: z.plan?.name,
        state: z.status,
        paused: !!z.paused,
      },
    }));
}

/** One sample per finished hour: requests, cache hit %, threats and 5xx served at the edge. */
export function mapTraffic(res: CfGraphqlResponse): MetricPoint[] {
  const out: MetricPoint[] = [];
  for (const z of res.data?.viewer?.zones ?? [])
    for (const g of z.httpRequests1hGroups ?? []) {
      const ts = new Date(g.dimensions.datetime);
      const s = g.sum;
      const errors5xx = (s.responseStatusMap ?? []).filter((x) => x.edgeResponseStatus >= 500 && x.edgeResponseStatus < 600).reduce((a, x) => a + x.requests, 0);
      out.push(
        { externalId: z.zoneTag, name: "cf.requests", value: s.requests, ts },
        {
          externalId: z.zoneTag,
          name: "cf.cached_requests",
          value: s.cachedRequests,
          ts,
        },
        { externalId: z.zoneTag, name: "cf.threats", value: s.threats, ts },
        { externalId: z.zoneTag, name: "cf.errors_5xx", value: errors5xx, ts },
      );
      if (s.requests > 0)
        out.push({
          externalId: z.zoneTag,
          name: "cf.cache_hit_pct",
          value: Math.round((s.cachedRequests / s.requests) * 1000) / 10,
          ts,
        });
    }
  return out;
}

export const TRAFFIC_QUERY = `query AeroTraffic($zones: [string!], $start: Time!, $end: Time!) {
  viewer {
    zones(filter: { zoneTag_in: $zones }) {
      zoneTag
      httpRequests1hGroups(limit: 100, filter: { datetime_geq: $start, datetime_lt: $end }, orderBy: [datetime_ASC]) {
        dimensions { datetime }
        sum { requests cachedRequests threats responseStatusMap { edgeResponseStatus requests } }
      }
    }
  }
}`;

function cfError(status: number, errors: { code: number; message: string }[] = []): ConnectorError {
  const codes = errors.map((e) => e.code);
  if (status === 401 || codes.includes(1000) || codes.includes(9109) || codes.includes(6003) || codes.includes(10000))
    return new ConnectorError("A Cloudflare recusou o token. Confira se copiou o token inteiro e se ele não foi revogado ou expirou.", "auth");
  if (status === 403) return new ConnectorError("O token não tem a permissão Zone → Zone → Read. Edite o token na Cloudflare e acrescente.", "permission");
  if (status === 429) return new ConnectorError("A Cloudflare pediu para ir mais devagar (limite de requisições). Tentaremos na próxima coleta.", "network");
  return new ConnectorError(`Erro da Cloudflare (HTTP ${status})${errors[0] ? `: ${errors[0].message}` : ""}.`, "provider");
}

export function parseCloudflareCreds(input: unknown): ReturnType<CloudConnector<CloudflareCreds>["parseCredentials"]> {
  const apiToken = String((input as Record<string, unknown> | null)?.apiToken ?? "").trim();
  if (!apiToken) return fail("Cole o token de API da Cloudflare.");
  if (/^[0-9a-f]{37}$/i.test(apiToken)) return fail("Isso parece a Global API Key, que dá acesso total. Crie um API Token só de leitura (veja as instruções).");
  if (!/^[A-Za-z0-9_-]{40,}$/.test(apiToken)) return fail("O token da Cloudflare tem 40 caracteres ou mais (letras, números, _ e -). Copie de novo.");
  return ok({ apiToken });
}

export function cloudflareConnector(fetchImpl: typeof fetch = fetch): CloudConnector<CloudflareCreds> {
  async function call<T>(creds: CloudflareCreds, path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${API}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${creds.apiToken}`,
          "content-type": "application/json",
          ...init?.headers,
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ConnectorError("Sem resposta da Cloudflare. Tentaremos de novo na próxima coleta.", "network");
    }
    const body = (await res.json().catch(() => null)) as (CfEnvelope<unknown> & CfGraphqlResponse) | null;
    if (!res.ok || (body && body.success === false)) throw cfError(res.status, body?.errors as { code: number; message: string }[] | undefined);
    return body as T;
  }

  async function zones(creds: CloudflareCreds): Promise<CfZone[]> {
    const out: CfZone[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await call<CfEnvelope<CfZone[]>>(creds, `/zones?per_page=50&page=${page}`);
      out.push(...r.result);
      if (!r.result_info || page >= r.result_info.total_pages) break;
    }
    return out;
  }

  /** Zones, or [] when the token has no zone permission at all (an R2-only token). */
  async function zonesOrNone(creds: CloudflareCreds): Promise<{ list: CfZone[]; denied: ConnectorError | null }> {
    try {
      return { list: await zones(creds), denied: null };
    } catch (err) {
      if (err instanceof ConnectorError && (err.kind === "auth" || err.kind === "permission")) return { list: [], denied: err };
      throw err;
    }
  }

  /**
   * R2 buckets of every account the token sees. `null` = the token has no R2 permission (or R2 is
   * not turned on in the account): not an error, R2 is optional. Network failures throw, so the
   * whole sync retries instead of marking every bucket as gone.
   */
  async function r2(creds: CloudflareCreds, window: SyncWindow | null, now: Date, warnings: string[]): Promise<{ resources: Resource[]; metrics: MetricPoint[]; listRequests: number } | null> {
    let accounts: CfAccount[];
    try {
      accounts = (await call<CfEnvelope<CfAccount[]>>(creds, "/accounts?per_page=50")).result ?? [];
    } catch (err) {
      if (err instanceof ConnectorError && err.kind === "network") throw err;
      return null;
    }
    const resources: Resource[] = [];
    const metrics: MetricPoint[] = [];
    let reachable = false;
    let listRequests = 0;
    for (const acc of accounts) {
      const buckets: CfBucket[] = [];
      try {
        let cursor: string | undefined;
        for (let page = 0; page < 10; page++) {
          listRequests++;
          const r = await call<CfEnvelope<{ buckets?: CfBucket[] }> & { result_info?: { cursor?: string } }>(
            creds,
            `/accounts/${acc.id}/r2/buckets?per_page=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
          );
          buckets.push(...(r.result?.buckets ?? []));
          cursor = r.result_info?.cursor;
          if (!cursor) break;
        }
        reachable = true;
      } catch (err) {
        if (err instanceof ConnectorError && err.kind === "network") throw err;
        continue; // no R2 permission for this account, or R2 not turned on there
      }
      if (!buckets.length) continue;

      // Size and operations. Storage looks back 24 h for the latest snapshot; operations only in the window.
      let res: R2GraphqlResponse | null = null;
      try {
        res = await call<R2GraphqlResponse>(creds, "/graphql", {
          method: "POST",
          body: JSON.stringify({
            query: R2_QUERY,
            variables: {
              account: acc.id,
              start: new Date(now.getTime() - 24 * 3600_000).toISOString(),
              end: (window?.end ?? now).toISOString(),
              opsStart: (window?.start ?? window?.end ?? now).toISOString(),
            },
          }),
        });
        if (res.errors?.length) {
          const msg = res.errors[0]!.message;
          warnings.push(
            /authoriz|permission|access/i.test(msg)
              ? "O token não tem a permissão Account → Account Analytics → Read: os buckets R2 aparecem sem tamanho e sem operações."
              : `Analytics do R2: ${msg}`,
          );
        }
      } catch (err) {
        if (err instanceof ConnectorError && err.kind === "auth") throw err;
        warnings.push(err instanceof Error ? err.message : "Falha ao ler o uso do R2.");
      }
      const storage = res?.data?.viewer?.accounts?.flatMap((a) => a.storage ?? []) ?? [];
      resources.push(...mapBuckets(acc.id, buckets, latestSizes(storage)));
      if (res && window) metrics.push(...mapR2Metrics(acc.id, res, window));
    }
    return reachable ? { resources, metrics, listRequests } : null;
  }

  async function traffic(creds: CloudflareCreds, zoneIds: string[], window: SyncWindow, warnings: string[]): Promise<MetricPoint[]> {
    const out: MetricPoint[] = [];
    // The zones filter takes up to 10 tags per query.
    for (let i = 0; i < zoneIds.length; i += 10) {
      try {
        const res = await call<CfGraphqlResponse>(creds, "/graphql", {
          method: "POST",
          body: JSON.stringify({
            query: TRAFFIC_QUERY,
            variables: {
              zones: zoneIds.slice(i, i + 10),
              start: window.start.toISOString(),
              end: window.end.toISOString(),
            },
          }),
        });
        if (res.errors?.length) {
          const msg = res.errors[0]!.message;
          warnings.push(/authoriz|permission|access/i.test(msg) ? "O token não tem a permissão Zone → Analytics → Read: sem dados de tráfego." : `Analytics da Cloudflare: ${msg}`);
          if (!res.data) continue;
        }
        out.push(...mapTraffic(res));
      } catch (err) {
        if (err instanceof ConnectorError && err.kind === "auth") throw err;
        warnings.push(err instanceof Error ? err.message : "Falha ao ler o tráfego da Cloudflare.");
      }
    }
    return out;
  }

  return {
    id: "cloudflare",
    displayName: "Cloudflare",
    pollIntervalSec: 300,
    // Hourly groups work on every plan, including Free.
    stepSec: 3600,
    lagSec: 300,
    maxBackfillSec: 24 * 3600,
    parseCredentials: parseCloudflareCreds,

    async sync(creds, { window, now = new Date() }) {
      const warnings: string[] = [];
      const [z, buckets] = await Promise.all([zonesOrNone(creds), r2(creds, window, now, warnings)]);
      // No zone access and no R2 access: the token itself is the problem (refused, or no permission).
      if (z.denied && !buckets) throw z.denied;
      const zoneResources = mapZones(z.list);
      const bucketResources = buckets?.resources ?? [];
      if (!zoneResources.length && !bucketResources.length)
        warnings.push(
          buckets
            ? "O token não enxerga nenhuma zona nem bucket R2. Em Zone Resources, escolha Include → All zones; para o R2, confira se os buckets estão nesta conta."
            : "O token não enxerga nenhuma zona. Em Zone Resources, escolha Include → All zones. Para ver buckets R2, acrescente Account → Workers R2 Storage → Read.",
        );
      const live = zoneResources.filter((r) => r.status === "healthy" || r.status === "degraded").map((r) => r.externalId);
      const metrics = window && live.length ? await traffic(creds, live, window, warnings) : [];
      metrics.push(...(buckets?.metrics ?? []));
      const label = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      return {
        account: [
          zoneResources.length || !bucketResources.length ? label(zoneResources.length, "zona", "zonas") : null,
          bucketResources.length ? label(bucketResources.length, "bucket R2", "buckets R2") : null,
        ]
          .filter(Boolean)
          .join(" · "),
        resources: [...zoneResources, ...bucketResources],
        metrics,
        warnings,
        ...(buckets ? { usage: { r2ListRequests: buckets.listRequests } } : {}),
      };
    },
  };
}
