/**
 * Azure, read-only, through Azure Resource Manager (management.azure.com) with an app registration
 * (service principal) that has "Reader" on one subscription. Checked on 2026-12-28 in learn.microsoft.com and
 * the azure-rest-api-specs repository:
 *
 *  - Virtual machines: configuration (list all) + power state (list all with statusOnly=true).
 *  - App Service (web apps and functions): state, availability, plan quota.
 *  - Azure Monitor platform metrics, 5-min periods. 1 million calls a month free, then US$ 0,01 per 1,000.
 *  - Cost Management: month to date by service, at most twice a day (`wantCost`). Needs "Cost Management Reader".
 *
 * Nothing here changes anything: the only POSTs are the token request and the cost query (a read with a body).
 */
import type { HealthStatus, MetricPoint, Resource } from "../types";
import { costSummary } from "./cost";
import { ConnectorError, fail, ok, pool, type CloudConnector, type CostSummary, type SyncWindow } from "./types";

export interface AzureCreds {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  subscriptionId: string;
}

const ARM = "https://management.azure.com";
const V = { compute: "2024-07-01", web: "2024-04-01", metrics: "2023-10-01", cost: "2023-11-01", subscription: "2022-12-01" } as const;
/** One Monitor call per running resource per sync: enough for a small account, bounded for a big one. */
export const AZURE_MAX_METRIC_RESOURCES = 50;

export interface AzureVm {
  id: string;
  name: string;
  location?: string;
  properties?: {
    hardwareProfile?: { vmSize?: string };
    storageProfile?: { osDisk?: { osType?: string } };
    provisioningState?: string;
    instanceView?: { statuses?: { code?: string; displayStatus?: string }[] };
  };
}
export interface AzureSite {
  id: string;
  name: string;
  kind?: string;
  location?: string;
  properties?: { state?: string; enabled?: boolean; availabilityState?: string; usageState?: string; defaultHostName?: string; sku?: string };
}
export interface AzureMetric {
  name?: { value?: string };
  timeseries?: { data?: { timeStamp: string; average?: number | null; total?: number | null }[] }[];
}
export interface AzureCostResult {
  properties?: { columns?: { name: string; type: string }[]; rows?: unknown[][]; nextLink?: string | null };
}

/* ───────────── mapping ───────────── */

/** Resource Manager ids are case-insensitive and the APIs disagree on the case: always compare in lower case. */
const idOf = (raw: string) => raw.toLowerCase();
const groupOf = (id: string) => /\/resourcegroups\/([^/]+)/i.exec(id)?.[1];

/** "PowerState/running" → "running". */
export function powerState(vm: AzureVm | undefined): string | null {
  const code = vm?.properties?.instanceView?.statuses?.find((s) => s.code?.startsWith("PowerState/"))?.code;
  return code ? code.slice("PowerState/".length).toLowerCase() : null;
}

export function mapVm(vm: AzureVm, status: AzureVm | undefined): Resource {
  const power = powerState(status);
  const failed = vm.properties?.provisioningState === "Failed";
  let health: HealthStatus = "unknown";
  if (power === "running") health = failed ? "degraded" : "healthy";
  // Turned off on purpose: no alert (same as EC2 and OCI). "stopped" still costs: said on the resource.
  else if (power === "stopped" || power === "deallocated" || power === "stopping" || power === "deallocating") health = "sleeping";
  return {
    externalId: idOf(vm.id),
    kind: "azure.vm",
    name: vm.name,
    region: vm.location,
    status: health,
    meta: {
      type: vm.properties?.hardwareProfile?.vmSize,
      os: vm.properties?.storageProfile?.osDisk?.osType,
      state: power ?? undefined,
      group: groupOf(vm.id),
      billedWhileStopped: power === "stopped" || undefined,
      lastError: health === "degraded" ? "a última alteração na VM falhou (provisioningState Failed)" : null,
    },
  };
}

export function mapSite(s: AzureSite): Resource {
  const p = s.properties ?? {};
  const state = (p.state ?? "").toLowerCase();
  let status: HealthStatus = "unknown";
  let lastError: string | null = null;
  if (p.usageState === "Exceeded") {
    status = "down";
    lastError = "a cota do plano acabou e o Azure parou o app até ela renovar";
  } else if (state === "stopped" || p.enabled === false) status = "sleeping";
  else if (p.availabilityState && p.availabilityState !== "Normal") {
    status = "degraded";
    lastError = `disponibilidade ${p.availabilityState === "Limited" ? "limitada" : p.availabilityState} no Azure`;
  } else if (state === "running") status = "healthy";
  return {
    externalId: idOf(s.id),
    kind: s.kind?.toLowerCase().includes("functionapp") ? "azure.function" : "azure.webapp",
    name: s.name,
    region: s.location,
    status,
    meta: { state: p.state, plan: p.sku, group: groupOf(s.id), url: p.defaultHostName ? `https://${p.defaultHostName}` : undefined, lastError },
  };
}

interface MetricSpec {
  azure: string;
  name: string;
  from: "average" | "total";
  convert?: (v: number) => number;
}
const METRICS: Record<string, MetricSpec[]> = {
  "azure.vm": [
    { azure: "Percentage CPU", name: "cpu.percent", from: "average" },
    { azure: "Available Memory Percentage", name: "mem.percent", from: "average", convert: (v) => 100 - v },
    { azure: "Network In Total", name: "net.in_bytes", from: "total" },
    { azure: "Network Out Total", name: "net.out_bytes", from: "total" },
  ],
  "azure.webapp": [
    { azure: "Requests", name: "http.requests", from: "total" },
    { azure: "Http5xx", name: "http.5xx", from: "total" },
    { azure: "HttpResponseTime", name: "http.response_ms", from: "average", convert: (v) => Math.round(v * 1000) },
  ],
};
METRICS["azure.function"] = METRICS["azure.webapp"]!;

export function mapAzureMetrics(externalId: string, kind: string, metrics: readonly AzureMetric[], window: SyncWindow): MetricPoint[] {
  return (METRICS[kind] ?? []).flatMap((spec) => {
    const m = metrics.find((x) => x.name?.value?.toLowerCase() === spec.azure.toLowerCase());
    return (m?.timeseries?.[0]?.data ?? []).flatMap((d) => {
      const v = d[spec.from];
      const ts = new Date(d.timeStamp);
      if (typeof v !== "number" || Number.isNaN(ts.getTime()) || ts < window.start || ts >= window.end) return [];
      return [{ externalId, name: spec.name, value: spec.convert ? spec.convert(v) : v, ts }];
    });
  });
}

/** Rows line up with `columns` by position; the cost is the numeric column we asked to sum. */
export function mapAzureCosts(pages: readonly AzureCostResult[], now: Date): CostSummary {
  const byService = new Map<string, number>();
  let currency = "USD";
  for (const { properties: p } of pages) {
    const at = (...names: string[]) => (p?.columns ?? []).findIndex((c) => names.includes(c.name.toLowerCase()));
    const cost = at("cost", "pretaxcost", "totalcost");
    const service = at("servicename");
    const cur = at("currency");
    if (cost < 0) continue;
    for (const row of p?.rows ?? []) {
      const name = String(row[service] ?? "") || "Outros";
      byService.set(name, (byService.get(name) ?? 0) + (Number(row[cost]) || 0));
      if (cur >= 0 && row[cur]) currency = String(row[cur]);
    }
  }
  return costSummary(byService, currency, now);
}

/* ───────────── credentials ───────────── */

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseAzureCreds(input: unknown): ReturnType<CloudConnector<AzureCreds>["parseCredentials"]> {
  const o = (input ?? {}) as Record<string, unknown>;
  const get = (k: string) => String(o[k] ?? "").trim();
  const c: AzureCreds = { tenantId: get("tenantId"), clientId: get("clientId"), clientSecret: get("clientSecret"), subscriptionId: get("subscriptionId") };
  if (!GUID.test(c.subscriptionId)) return fail("O ID da assinatura tem 36 caracteres, como 1a2b3c4d-…. Está em Assinaturas, no portal do Azure.");
  if (!GUID.test(c.tenantId)) return fail("O ID do diretório (locatário) tem 36 caracteres. Está na Visão geral do registro de aplicativo.");
  if (!GUID.test(c.clientId)) return fail("O ID do aplicativo (cliente) tem 36 caracteres. Está na Visão geral do registro de aplicativo.");
  if (!c.clientSecret) return fail("Cole o segredo do cliente.");
  if (GUID.test(c.clientSecret)) return fail("Isso parece o ID do segredo. Copie a coluna Valor, que só aparece logo depois de criar o segredo.");
  return ok(c);
}

/* ───────────── connector ───────────── */

export function azureConnector(fetchImpl: typeof fetch = fetch): CloudConnector<AzureCreds> {
  const send = async (url: string, init: RequestInit) => {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new ConnectorError("Sem resposta do Azure. Tentaremos de novo na próxima coleta.", "network");
    }
  };

  async function token(c: AzureCreds): Promise<string> {
    const res = await send(`https://login.microsoftonline.com/${c.tenantId}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret, scope: `${ARM}/.default` }).toString(),
    });
    if (res.status === 429 || res.status >= 500) throw new ConnectorError("O login da Microsoft está indisponível agora. Tentaremos de novo na próxima coleta.", "network");
    const body = (await res.json().catch(() => null)) as { access_token?: string } | null;
    if (!res.ok || !body?.access_token)
      throw new ConnectorError("O Azure recusou o login do aplicativo. Confira o ID do diretório, o ID do aplicativo e o segredo (ele pode ter vencido: crie outro em Certificados e segredos).", "auth");
    return body.access_token;
  }

  async function call<T>(bearer: string, url: string, body?: unknown): Promise<T> {
    // nextLink comes from the answer: never send the token anywhere but Resource Manager.
    if (!url.startsWith(`${ARM}/`)) throw new ConnectorError("O Azure respondeu com um endereço inesperado.", "provider");
    const res = await send(url, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${bearer}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 401) throw new ConnectorError("O Azure recusou a chave do aplicativo.", "auth");
    if (res.status === 403) throw new ConnectorError("O aplicativo não tem permissão de leitura nesta assinatura.", "permission");
    if (res.status === 429) throw new ConnectorError("O Azure pediu para ir mais devagar (limite de requisições).", "provider");
    if (!res.ok) throw new ConnectorError(`Erro do Azure (HTTP ${res.status}).`, "provider");
    return (res.status === 204 ? {} : await res.json()) as T;
  }

  async function list<T>(bearer: string, first: string): Promise<T[]> {
    const out: T[] = [];
    let url: string | undefined = first;
    for (let page = 0; url && page < 20; page++) {
      const r: { value?: T[]; nextLink?: string } = await call(bearer, url);
      out.push(...(r.value ?? []));
      url = r.nextLink || undefined;
    }
    return out;
  }

  return {
    id: "azure",
    displayName: "Azure",
    readsCost: true,
    pollIntervalSec: 300,
    stepSec: 300,
    lagSec: 300,
    maxBackfillSec: 24 * 3600,
    parseCredentials: parseAzureCreds,

    async sync(creds, { window, wantCost, now = new Date() }) {
      const bearer = await token(creds);
      const sub = `${ARM}/subscriptions/${creds.subscriptionId}`;
      const warnings = new Set<string>();
      // Reading the subscription proves the role was given; without it every list below would just come back empty.
      let subscription: { displayName?: string };
      try {
        subscription = await call(bearer, `${sub}?api-version=${V.subscription}`);
      } catch (err) {
        if (err instanceof ConnectorError && (err.kind === "permission" || err.message.includes("HTTP 404")))
          throw new ConnectorError("O aplicativo entrou, mas não vê esta assinatura. No portal: Assinaturas → (a sua) → Controle de acesso (IAM) → adicione a função Leitor para o aplicativo.", "permission");
        throw err;
      }

      let incomplete = false;
      const soft = async <T>(p: Promise<T>, fallback: T, what: string, listing = true): Promise<T> => {
        try {
          return await p;
        } catch (err) {
          if (err instanceof ConnectorError && (err.kind === "auth" || err.kind === "network")) throw err;
          if (listing) incomplete = true;
          warnings.add(`Não foi possível ler ${what}: ${err instanceof ConnectorError ? err.message : "erro inesperado."}`);
          return fallback;
        }
      };
      const vmUrl = `${sub}/providers/Microsoft.Compute/virtualMachines?api-version=${V.compute}`;
      const [vms, states, apps] = await Promise.all([
        soft(list<AzureVm>(bearer, vmUrl), [], "as máquinas virtuais"),
        // Without the states the machines are still listed, as "sem informação".
        soft(list<AzureVm>(bearer, `${vmUrl}&statusOnly=true`), [], "o estado das máquinas virtuais", false),
        soft(list<AzureSite>(bearer, `${sub}/providers/Microsoft.Web/sites?api-version=${V.web}`), [], "os apps do App Service"),
      ]);
      const stateOf = new Map(states.map((s) => [idOf(s.id), s]));
      const resources = [...vms.map((v) => mapVm(v, stateOf.get(idOf(v.id)))), ...apps.map(mapSite)];

      const metrics: MetricPoint[] = [];
      let calls = 0;
      if (window) {
        const running = resources.filter((r) => r.status !== "sleeping");
        if (running.length > AZURE_MAX_METRIC_RESOURCES) warnings.add(`Métricas só dos primeiros ${AZURE_MAX_METRIC_RESOURCES} recursos ligados.`);
        const span = `${window.start.toISOString()}/${window.end.toISOString()}`;
        await pool(running.slice(0, AZURE_MAX_METRIC_RESOURCES), 5, async (r) => {
          const names = METRICS[r.kind]!.map((m) => m.azure).join(",");
          calls++;
          const res = await soft(
            call<{ value?: AzureMetric[] }>(
              bearer,
              `${ARM}${r.externalId}/providers/Microsoft.Insights/metrics?api-version=${V.metrics}&metricnames=${encodeURIComponent(names)}&timespan=${encodeURIComponent(span)}&interval=PT5M&aggregation=${encodeURIComponent("Average,Total")}`,
            ),
            { value: [] },
            `as métricas de ${r.name}`,
            false,
          );
          metrics.push(...mapAzureMetrics(r.externalId, r.kind, res.value ?? [], window));
        });
      }

      let cost: CostSummary | null | undefined;
      if (wantCost) {
        try {
          const pages: AzureCostResult[] = [];
          let url: string | null | undefined = `${sub}/providers/Microsoft.CostManagement/query?api-version=${V.cost}`;
          const query = {
            type: "ActualCost",
            timeframe: "MonthToDate",
            dataset: { granularity: "None", aggregation: { totalCost: { name: "Cost", function: "Sum" } }, grouping: [{ type: "Dimension", name: "ServiceName" }] },
          };
          for (let page = 0; url && page < 5; page++) {
            const r: AzureCostResult = await call(bearer, url, query);
            pages.push(r);
            url = r.properties?.nextLink;
          }
          cost = mapAzureCosts(pages, now);
        } catch (err) {
          cost = null;
          warnings.add(
            err instanceof ConnectorError && err.kind === "permission"
              ? "Sem permissão para ler o custo: adicione também a função Leitor de Gerenciamento de Custos (Cost Management Reader)."
              : "Não foi possível ler o custo do Azure agora.",
          );
        }
      }

      if (!resources.length && !incomplete) warnings.add("Nenhuma VM nem app do App Service nesta assinatura.");
      return {
        account: subscription.displayName || `assinatura ${creds.subscriptionId.slice(0, 8)}…`,
        resources,
        metrics,
        warnings: [...warnings],
        ...(incomplete ? { incomplete } : {}),
        ...(cost !== undefined ? { cost } : {}),
        ...(window ? { usage: { azureMetricCalls: calls }, metricsNote: `Azure Monitor: ${calls} chamada(s), ${metrics.length} ponto(s)` } : {}),
      };
    },
  };
}
