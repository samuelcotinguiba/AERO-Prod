// Cloud integrations (AWS, Cloudflare, Supabase): shared types, the provider catalog shown on the
// "Conectar" screen, and how the overview turns API data into provider cards.
import type { HealthStatus } from "@aero/connectors";
import type { ProviderSummary } from "./mock";

export type CloudProvider = "aws" | "cloudflare" | "supabase" | "render";

export interface CostSummary {
  currency: string;
  monthToDate: number;
  forecast: number | null;
  byService: { name: string; amount: number }[];
  period: { start: string; end: string };
  fetchedAt: string;
}

export interface CloudResource {
  id: string;
  kind: string;
  kindLabel: string;
  name: string;
  region: string | null;
  status: HealthStatus;
  linked: boolean;
  missing: boolean;
  detail: string;
}

export interface CloudIntegration {
  id: string;
  provider: CloudProvider;
  name: string;
  status: HealthStatus;
  account: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  /** The whole last sync failed (key refused, provider unreachable); otherwise lastError holds warnings. */
  failing: boolean;
  pollIntervalSec: number;
  autoLink: boolean;
  manageable: boolean;
  connectedHere: boolean;
  cost: CostSummary | null;
  resources: CloudResource[];
}

export interface SiteIntegrationsView {
  canManage: boolean;
  canViewCosts: boolean;
  integrations: CloudIntegration[];
}

export interface ProbePreview {
  account: string;
  warnings: string[];
  resources: { externalId: string; kind: string; kindLabel: string; name: string; region: string | null; status: HealthStatus }[];
}

/** One card per provider and site, as /api/me/providers returns it. */
export interface CloudCard {
  siteId: string;
  integrationId: string;
  provider: CloudProvider;
  name: string;
  resources: number;
  resourceIds: string[];
  status: HealthStatus;
  headline: string;
  issues: number;
  region: string;
  note?: string;
  spark: number[];
  lastSyncAt: string | null;
}
export interface CloudOverview {
  providers: CloudCard[];
  costs: { integrationId: string; siteIds: string[]; cost: CostSummary }[];
}

/* ───────────── catalog ───────────── */

export interface CredentialField {
  key: string;
  label: string;
  placeholder: string;
  secret: boolean;
  hint?: string;
  initial?: string;
}

export interface ProviderInfo {
  id: CloudProvider;
  name: string;
  monogram: string;
  /** What Aero reads, in one line. */
  reads: string;
  fields: CredentialField[];
  /** Step by step to create a read-only key. */
  steps: string[];
  /** Permissions to tick (shown as chips). */
  permissions: string[];
  note?: string;
  /** Highlighted box on the connect screen (e.g. Render's free plan sleeping). */
  sleepNotice?: string;
  every: string;
}

export const CLOUD_PROVIDERS: Record<CloudProvider, ProviderInfo> = {
  aws: {
    id: "aws",
    name: "AWS",
    monogram: "AW",
    reads: "EC2, RDS, Lambda e load balancers, CPU e erros pelo CloudWatch, e o custo do mês.",
    fields: [
      { key: "accessKeyId", label: "Access Key ID", placeholder: "AKIA…", secret: false },
      { key: "secretAccessKey", label: "Secret Access Key", placeholder: "40 caracteres", secret: true },
      { key: "regions", label: "Regiões", placeholder: "us-east-1", secret: false, initial: "us-east-1", hint: "separe por vírgula, até 6" },
    ],
    steps: [
      "No console da AWS, abra IAM → Usuários e crie um usuário só para o Aero (sem acesso ao console).",
      "Anexe a política só-leitura do Aero (está em docs/conectores.md).",
      "No usuário, abra Credenciais de segurança → Criar chave de acesso → Aplicação executada fora da AWS.",
      "Copie o Access Key ID e o Secret aqui. O Secret só aparece uma vez na AWS.",
    ],
    permissions: ["ec2:Describe*", "rds:Describe*", "lambda:List*", "elasticloadbalancing:Describe*", "cloudwatch:GetMetricData", "ce:GetCostAndUsage"],
    note: "O CloudWatch cobra US$ 0,01 a cada 1 000 métricas lidas. Coletando a cada 10 min, uma conta pequena fica abaixo de US$ 1 por mês. O custo é lido 2 vezes por dia.",
    every: "a cada 10 min",
  },
  cloudflare: {
    id: "cloudflare",
    name: "Cloudflare",
    monogram: "CF",
    reads: "Zonas (requisições, cache, ameaças e erros 5xx por hora) e buckets R2 (tamanho, objetos e operações).",
    fields: [{ key: "apiToken", label: "API Token", placeholder: "token de 40 caracteres", secret: true }],
    steps: [
      "Na Cloudflare, abra My Profile → API Tokens → Create Token → Create Custom Token.",
      "Para os domínios: em Permissions, adicione Zone → Zone → Read e Zone → Analytics → Read; em Zone Resources, Include → All zones.",
      "Para os buckets R2: adicione Account → Workers R2 Storage → Read e Account → Account Analytics → Read; em Account Resources, a sua conta.",
      "Pode usar só uma das partes. Se a Cloudflare não deixar juntar as duas num token, conecte a Cloudflare duas vezes, uma com cada token.",
      "Crie o token e cole aqui. Não use a Global API Key: ela dá acesso total.",
    ],
    permissions: ["Zone · Zone · Read", "Zone · Analytics · Read", "Account · Workers R2 Storage · Read", "Account · Account Analytics · Read"],
    every: "a cada 5 min",
  },
  supabase: {
    id: "supabase",
    name: "Supabase",
    monogram: "SB",
    reads: "Projetos, saúde do banco, login, API e arquivos, e o número de requisições.",
    fields: [{ key: "accessToken", label: "Access token", placeholder: "sbp_…", secret: true }],
    steps: [
      "No Supabase, abra Account → Access Tokens (supabase.com/dashboard/account/tokens).",
      "Clique em Generate new token, dê o nome Aero e escolha um prazo de validade.",
      "Copie o token (começa com sbp_) e cole aqui. Não use as chaves anon ou service_role do projeto.",
    ],
    permissions: ["Projetos · leitura", "Analytics · leitura"],
    note: "Projetos do plano free pausados aparecem como Dormindo, sem alerta.",
    every: "a cada 5 min",
  },
  render: {
    id: "render",
    name: "Render",
    monogram: "RN",
    reads: "Serviços, deploys (falhou, em andamento, no ar), quedas do servidor e requisições por hora, sem acordar o serviço.",
    fields: [{ key: "apiKey", label: "API key", placeholder: "rnd_…", secret: true }],
    steps: [
      "No Render, abra Account Settings → API Keys (dashboard.render.com/u/settings#api-keys).",
      "Clique em Create API Key, dê o nome Aero e copie a chave (começa com rnd_).",
      "Cole aqui. O Aero só lê: não faz deploy, não reinicia e não muda nada.",
    ],
    permissions: ["Serviços · leitura", "Deploys · leitura", "Eventos · leitura", "Métricas · leitura"],
    note: "A API key do Render dá acesso total à conta (o Render não tem chave só de leitura). O Aero guarda cifrada e só faz leituras.",
    sleepNotice:
      "Plano free: o serviço desliga sozinho depois de ~15 min sem acesso e liga de novo na próxima visita (leva até ~1 min). No Aero ele aparece como Dormindo, sem alerta. Esta integração lê tudo pela API e não acessa o site, então não acorda a máquina nem gasta as 750 horas grátis do mês. Por isso, não adicione o endereço do Render no Uptime HTTP.",
    every: "a cada 5 min",
  },
};

/** Poll choices (same as POLL_INTERVALS in @aero/connectors/cloud; the web app doesn't import the SDKs). */
export const POLL_CHOICES = [
  { value: 60, label: "1 min" },
  { value: 300, label: "5 min" },
  { value: 600, label: "10 min" },
  { value: 1800, label: "30 min" },
] as const;
export const pollLabel = (sec: number) => POLL_CHOICES.find((c) => c.value === sec)?.label ?? `${Math.round(sec / 60)} min`;

export const fmtMoney = (v: number, currency = "USD") => `${currency === "USD" ? "US$" : currency} ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* ───────────── overview ───────────── */

const RANK: Record<HealthStatus, number> = { down: 4, degraded: 3, unknown: 2, sleeping: 1, healthy: 0 };

/**
 * Provider cards for the sites in scope. The same integration in two sites becomes one card
 * (worst status, resources counted once, sparklines added).
 */
export function cloudProviderCards(cards: CloudCard[], scopeIds: Set<string>, fallbackSite: string): ProviderSummary[] {
  const byIntegration = new Map<string, CloudCard[]>();
  for (const c of cards.filter((c) => scopeIds.has(c.siteId))) byIntegration.set(c.integrationId, [...(byIntegration.get(c.integrationId) ?? []), c]);
  return [...byIntegration.values()].map((group) => {
    const lead = [...group].sort((a, b) => RANK[b.status] - RANK[a.status])[0]!;
    const info = CLOUD_PROVIDERS[lead.provider];
    const len = Math.max(...group.map((g) => g.spark.length));
    const spark = Array.from({ length: len }, (_, i) => group.reduce((a, g) => a + (g.spark[i] ?? 0), 0));
    return {
      id: lead.provider,
      key: lead.integrationId,
      siteId: group.length === 1 ? lead.siteId : fallbackSite,
      name: info.name,
      monogram: info.monogram,
      status: lead.status,
      resources: new Set(group.flatMap((g) => g.resourceIds)).size,
      issues: Math.max(...group.map((g) => g.issues)),
      headline: lead.headline,
      note: lead.note,
      region: lead.region,
      spark,
      // The card opens what it is about: this provider's resources (scoped to the site when the view is one site).
      href: `/recursos?provedor=${lead.provider}${scopeIds.size === 1 ? `&site=${[...scopeIds][0]}` : ""}`,
    };
  });
}

/** Month-to-date across the AWS accounts touching sites in scope where the person may see costs. */
export function cloudCost(costs: CloudOverview["costs"], allowed: Set<string>) {
  const list = costs.filter((c) => c.siteIds.some((s) => allowed.has(s)));
  if (!list.length) return null;
  const forecasts = list.map((c) => c.cost.forecast);
  return {
    amount: list.reduce((a, c) => a + c.cost.monthToDate, 0),
    forecast: forecasts.every((f) => f !== null) ? forecasts.reduce((a, f) => a + f!, 0) : null,
    currency: list[0]!.cost.currency,
    accounts: list.length,
  };
}
