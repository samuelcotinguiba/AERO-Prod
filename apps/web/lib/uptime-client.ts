"use client";

import { ApiError, api } from "./api";
import type { Endpoint } from "./uptime";

export interface EndpointInput {
  name: string;
  url: string;
  intervalSec: number;
  expectStatus: number;
  timeoutMs: number;
  slowMs: number;
  /** Omit to keep the saved headers; [] clears them. */
  headers?: { name: string; value: string }[];
}
export interface SiteUptimeView {
  canManage: boolean;
  allowPrivate: boolean;
  endpoints: Endpoint[];
}
export interface ProbeResult {
  status: "healthy" | "degraded" | "down";
  latencyMs: number;
  httpStatus?: number;
  error?: string;
}

const DEMO = process.env.NEXT_PUBLIC_DEMO === "1" && process.env.NODE_ENV !== "production";

const real = {
  list: (siteId: string) => api<SiteUptimeView>(`/api/sites/${siteId}/uptime`),
  create: (siteId: string, body: EndpointInput) => api<Endpoint>(`/api/sites/${siteId}/uptime`, { method: "POST", json: body }),
  update: (siteId: string, id: string, body: EndpointInput) => api<Endpoint>(`/api/sites/${siteId}/uptime/${id}`, { method: "PATCH", json: body }),
  remove: (siteId: string, id: string) => api<void>(`/api/sites/${siteId}/uptime/${id}`, { method: "DELETE" }),
  test: (siteId: string, body: Omit<EndpointInput, "name">) => api<ProbeResult>(`/api/sites/${siteId}/uptime/test`, { method: "POST", json: body }),
};

/* ───────────── demo (in-memory, dev only) ───────────── */
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const spark = (base: number) => Array.from({ length: 24 }, (_, i) => ({ t: hoursAgo(23 - i), latency: Math.round(base + Math.sin(i / 3) * base * 0.2), up: 100 }));
const sample = (id: string, name: string, url: string, status: Endpoint["status"], latency: number, extra: Partial<Endpoint> = {}): Endpoint => ({
  id,
  name,
  url,
  intervalSec: 60,
  expectStatus: 200,
  timeoutMs: 10_000,
  slowMs: 1500,
  headerNames: [],
  status,
  lastCheckAt: new Date(Date.now() - 20_000).toISOString(),
  lastLatencyMs: latency,
  lastHttpStatus: status === "down" ? 503 : 200,
  lastError: status === "down" ? "HTTP 503 (esperado 200)" : null,
  uptime24h: status === "down" ? 97.9 : 100,
  uptime30d: status === "down" ? 99.6 : 99.98,
  p95: Math.round(latency * 1.6),
  checks24h: 1440,
  spark: spark(latency),
  ...extra,
});
const store = new Map<string, Endpoint[]>([
  ["loja", [sample("e1", "Loja · página inicial", "https://lojadojoao.com.br", "healthy", 180), sample("e2", "Loja · checkout", "https://lojadojoao.com.br/checkout", "healthy", 320, { headerNames: ["Authorization"] })]],
  ["blog", [sample("e3", "Blog", "https://blogdaana.dev", "healthy", 95, { intervalSec: 300 })]],
  ["saas", [sample("e4", "API pública", "https://api.meusaas.app/health", "down", 60, { intervalSec: 30 })]],
]);
const wait = () => new Promise((r) => setTimeout(r, 150));
const fromInput = (id: string, b: EndpointInput, prev?: Endpoint): Endpoint => ({
  ...(prev ?? sample(id, b.name, b.url, "unknown", 0, { lastCheckAt: null, lastLatencyMs: null, lastHttpStatus: null, uptime24h: null, uptime30d: null, p95: null, checks24h: 0, spark: [] })),
  name: b.name,
  url: b.url,
  intervalSec: b.intervalSec,
  expectStatus: b.expectStatus,
  timeoutMs: b.timeoutMs,
  slowMs: b.slowMs,
  headerNames: b.headers ? b.headers.map((h) => h.name) : (prev?.headerNames ?? []),
});

const demo: typeof real = {
  async list(siteId) {
    await wait();
    return { canManage: true, allowPrivate: true, endpoints: [...(store.get(siteId) ?? [])] };
  },
  async create(siteId, body) {
    await wait();
    const e = fromInput(crypto.randomUUID(), body);
    store.set(siteId, [...(store.get(siteId) ?? []), e]);
    return e;
  },
  async update(siteId, id, body) {
    await wait();
    const list = store.get(siteId) ?? [];
    const e = fromInput(id, body, list.find((x) => x.id === id));
    store.set(siteId, list.map((x) => (x.id === id ? e : x)));
    return e;
  },
  async remove(siteId, id) {
    await wait();
    store.set(siteId, (store.get(siteId) ?? []).filter((x) => x.id !== id));
  },
  async test(_siteId, body) {
    await new Promise((r) => setTimeout(r, 600));
    if (!/^https?:\/\//.test(body.url)) throw new ApiError(400, "BAD_TARGET", "Use um endereço http:// ou https://");
    return { status: "healthy", latencyMs: 142, httpStatus: body.expectStatus };
  },
};

export const uptimeApi = DEMO ? demo : real;
