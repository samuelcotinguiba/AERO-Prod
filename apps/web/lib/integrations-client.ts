"use client";

import { ApiError, api } from "./api";
import { CLOUD_PROVIDERS } from "./integrations";
import type { CloudIntegration, CloudProvider, ProbePreview, SiteIntegrationsView } from "./integrations";

type Creds = Record<string, string>;

const real = {
  list: (siteId: string) => api<SiteIntegrationsView>(`/api/sites/${siteId}/integrations`),
  test: (siteId: string, provider: CloudProvider, credentials: Creds) => api<ProbePreview>(`/api/sites/${siteId}/integrations/test`, { method: "POST", json: { provider, credentials } }),
  connect: (siteId: string, body: { provider: CloudProvider; credentials: Creds; name?: string; link: "all" | string[] }) =>
    api<{ id: string; resources: number; linked: number }>(`/api/sites/${siteId}/integrations`, { method: "POST", json: body }),
  update: (siteId: string, id: string, body: { name?: string; credentials?: Creds; autoLink?: boolean; pollIntervalSec?: number }) =>
    api<{ ok: true }>(`/api/sites/${siteId}/integrations/${id}`, { method: "PATCH", json: body }),
  links: (siteId: string, id: string, resourceIds: string[]) => api<{ linked: number }>(`/api/sites/${siteId}/integrations/${id}/links`, { method: "PUT", json: { resourceIds } }),
  sync: (siteId: string, id: string) => api<{ queued: true }>(`/api/sites/${siteId}/integrations/${id}/sync`, { method: "POST" }),
  remove: (siteId: string, id: string) => api<void>(`/api/sites/${siteId}/integrations/${id}`, { method: "DELETE" }),
  removeResource: (siteId: string, id: string, resourceId: string) => api<void>(`/api/sites/${siteId}/integrations/${id}/resources/${resourceId}`, { method: "DELETE" }),
  /** Parte 6c: write key (optional when only switching actions) + actions on. */
  saveActions: (siteId: string, id: string, body: { credentials?: Creds; allowed: string[] }) =>
    api<{ configured: true; account: string | null; allowed: string[] }>(`/api/sites/${siteId}/integrations/${id}/actions`, { method: "PUT", json: body }),
  removeActions: (siteId: string, id: string) => api<void>(`/api/sites/${siteId}/integrations/${id}/actions`, { method: "DELETE" }),
};

/* ───────────── demo (in-memory, dev only) ───────────── */
const DEMO = process.env.NEXT_PUBLIC_DEMO === "1" && process.env.NODE_ENV !== "production";
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const res = (id: string, kind: string, kindLabel: string, name: string, region: string, status: CloudIntegration["status"], detail: string, linked = true) => ({
  id,
  kind,
  kindLabel,
  name,
  region,
  status,
  linked,
  missing: false,
  detail,
});
const store = new Map<string, CloudIntegration[]>([
  [
    "saas",
    [
      {
        id: "aws1",
        provider: "aws",
        name: "AWS · conta 1234…9012",
        status: "degraded",
        account: "conta 1234…9012",
        lastSyncAt: ago(4),
        lastError: null,
        failing: false,
        pollIntervalSec: 600,
        usage: { cloudwatchMetrics: 14, costExplorerRequests: 1 },
        autoLink: true,
        manageable: true,
        connectedHere: true,
        actions: { configured: true, account: "AWS · conta 1234…9012 · reinício permitido (teste sem reiniciar)", allowed: ["aws.ec2.reboot"] },
        cost: {
          currency: "USD",
          monthToDate: 29.6,
          forecast: 32.9,
          byService: [
            { name: "Amazon Elastic Compute Cloud - Compute", amount: 18.4 },
            { name: "Amazon Relational Database Service", amount: 11.2 },
          ],
          period: { start: "2026-11-01", end: "2026-11-28" },
          fetchedAt: ago(90),
        },
        resources: [
          res("r1", "ec2.instance", "EC2", "api-prod", "us-east-1", "degraded", "CPU 91%"),
          res("r2", "ec2.instance", "EC2", "worker", "us-east-1", "sleeping", "parado"),
          res("r3", "rds.instance", "RDS", "saas-db", "us-east-1", "healthy", "CPU 22% · 14 conexões"),
          res("r4", "lambda.function", "Lambda", "resize-image", "us-east-1", "healthy", "1,2 mil execuções/24 h"),
          res("r5", "lambda.function", "Lambda", "loja-webhook", "us-east-1", "healthy", "84 execuções/24 h", false),
        ],
      },
    ],
  ],
  [
    "loja",
    [
      {
        id: "cf1",
        provider: "cloudflare",
        name: "Cloudflare · 2 zonas",
        status: "healthy",
        account: "2 zonas",
        lastSyncAt: ago(2),
        lastError: "O token não tem a permissão Zone → Analytics → Read: sem dados de tráfego.",
        failing: false,
        pollIntervalSec: 300,
        usage: null,
        autoLink: true,
        manageable: true,
        connectedHere: true,
        actions: { configured: false, account: null, allowed: [] },
        cost: null,
        resources: [
          res("z1", "cloudflare.zone", "zona", "lojadojoao.com.br", "global", "healthy", "12,4 mil req/24 h · cache 65%"),
          res("z2", "cloudflare.zone", "zona", "blogdaana.dev", "global", "healthy", "", false),
        ],
      },
    ],
  ],
]);
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const PREVIEW: Record<CloudProvider, ProbePreview> = {
  aws: {
    account: "conta 1234…9012",
    warnings: [],
    resources: [
      { externalId: "a", kind: "ec2.instance", kindLabel: "EC2", name: "api-prod", region: "us-east-1", status: "healthy" },
      { externalId: "b", kind: "rds.instance", kindLabel: "RDS", name: "loja-db", region: "us-east-1", status: "healthy" },
    ],
  },
  cloudflare: { account: "1 zona", warnings: [], resources: [{ externalId: "z", kind: "cloudflare.zone", kindLabel: "zona", name: "lojadojoao.com.br", region: "global", status: "healthy" }] },
  render: {
    account: "2 serviços",
    warnings: [],
    resources: [
      { externalId: "srv-1", kind: "render.web_service", kindLabel: "web service", name: "loja-web", region: "oregon", status: "healthy" },
      { externalId: "srv-2", kind: "render.cron_job", kindLabel: "cron job", name: "loja-backup", region: "oregon", status: "healthy" },
    ],
  },
  supabase: {
    account: "2 projetos",
    warnings: [],
    resources: [
      { externalId: "p1", kind: "supabase.project", kindLabel: "projeto", name: "aero", region: "us-east-1", status: "healthy" },
      { externalId: "p2", kind: "supabase.project", kindLabel: "projeto", name: "loja-staging", region: "sa-east-1", status: "sleeping" },
    ],
  },
  oracle: {
    account: "tenancy demo",
    warnings: [],
    resources: [{ externalId: "ocid1.instance.oc1.sa-saopaulo-1.demo", kind: "oci.instance", kindLabel: "instância", name: "aero-prod", region: "sa-saopaulo-1", status: "healthy" }],
  },
  azure: {
    account: "Pay-As-You-Go",
    warnings: [],
    resources: [
      { externalId: "az1", kind: "azure.vm", kindLabel: "VM", name: "api-azure", region: "brazilsouth", status: "healthy" },
      { externalId: "az2", kind: "azure.webapp", kindLabel: "app web", name: "loja-web", region: "brazilsouth", status: "healthy" },
    ],
  },
  "mongodb-atlas": {
    account: "projeto Loja",
    warnings: [],
    resources: [{ externalId: "at1", kind: "atlas.cluster", kindLabel: "cluster", name: "Cluster0", region: "SA_EAST_1", status: "healthy" }],
  },
};

const demo: typeof real = {
  async list(siteId) {
    await wait();
    return { canManage: true, canViewCosts: true, integrations: structuredClone(store.get(siteId) ?? []) };
  },
  async test(_s, provider, credentials) {
    await wait(700);
    if (Object.values(credentials).some((v) => !v.trim())) throw new ApiError(400, "PROVIDER", "Preencha todos os campos.");
    return PREVIEW[provider];
  },
  async connect(siteId, body) {
    await wait(700);
    const p = PREVIEW[body.provider];
    const picked = p.resources.filter((r) => body.link === "all" || body.link.includes(r.externalId));
    const integ: CloudIntegration = {
      id: crypto.randomUUID(),
      provider: body.provider,
      name: body.name || `${CLOUD_PROVIDERS[body.provider].name} · ${p.account}`,
      status: "unknown",
      account: p.account,
      lastSyncAt: null,
      lastError: null,
      failing: false,
      pollIntervalSec: 300,
      usage: null,
      autoLink: body.link === "all",
      manageable: true,
      connectedHere: true,
      cost: null,
      resources: p.resources.map((r) => ({
        id: crypto.randomUUID(),
        kind: r.kind,
        kindLabel: r.kindLabel,
        name: r.name,
        region: r.region,
        status: r.status,
        linked: picked.includes(r),
        missing: false,
        detail: "",
      })),
    };
    store.set(siteId, [...(store.get(siteId) ?? []), integ]);
    return { id: integ.id, resources: p.resources.length, linked: picked.length };
  },
  async update(siteId, id, body) {
    await wait();
    store.set(
      siteId,
      (store.get(siteId) ?? []).map((i) =>
        i.id === id
          ? {
              ...i,
              ...(body.name ? { name: body.name } : {}),
              ...(body.autoLink !== undefined ? { autoLink: body.autoLink } : {}),
              ...(body.pollIntervalSec !== undefined ? { pollIntervalSec: body.pollIntervalSec } : {}),
              ...(body.credentials ? { lastError: null, status: "unknown" as const } : {}),
            }
          : i,
      ),
    );
    return { ok: true };
  },
  async links(siteId, id, resourceIds) {
    await wait(120);
    store.set(
      siteId,
      (store.get(siteId) ?? []).map((i) => (i.id === id ? { ...i, resources: i.resources.map((r) => ({ ...r, linked: resourceIds.includes(r.id) })) } : i)),
    );
    return { linked: resourceIds.length };
  },
  async sync() {
    await wait();
    return { queued: true };
  },
  async remove(siteId, id) {
    await wait();
    store.set(
      siteId,
      (store.get(siteId) ?? []).filter((i) => i.id !== id),
    );
  },
  async removeResource(siteId, id, resourceId) {
    await wait(120);
    store.set(
      siteId,
      (store.get(siteId) ?? []).map((i) => (i.id === id ? { ...i, resources: i.resources.filter((r) => r.id !== resourceId) } : i)),
    );
  },
  async saveActions(siteId, id, body) {
    await wait(600);
    const cur = (store.get(siteId) ?? []).find((i) => i.id === id);
    if (!body.credentials && !cur?.actions?.configured) throw new ApiError(400, "INVALID", "Cole a chave de ações.");
    if (body.credentials && Object.values(body.credentials).some((v) => !v.trim())) throw new ApiError(400, "PROVIDER", "Preencha todos os campos.");
    const actions = { configured: true, account: cur?.actions?.account ?? "chave de ações conferida", allowed: body.allowed };
    store.set(
      siteId,
      (store.get(siteId) ?? []).map((i) => (i.id === id ? { ...i, actions } : i)),
    );
    return { configured: true as const, account: actions.account, allowed: actions.allowed };
  },
  async removeActions(siteId, id) {
    await wait(200);
    store.set(
      siteId,
      (store.get(siteId) ?? []).map((i) => (i.id === id ? { ...i, actions: { configured: false, account: null, allowed: [] } } : i)),
    );
  },
};

export const integrationsApi = DEMO ? demo : real;
