// Cloud integrations (AWS, Cloudflare, Supabase, Render, Oracle, Azure, MongoDB Atlas): shared types, the provider catalog shown on the
// "Conectar" screen, and how the overview turns API data into provider cards.
import type { HealthStatus } from "@aero/connectors";
import type { ProviderSummary } from "./mock";

export type CloudProvider = "aws" | "cloudflare" | "supabase" | "render" | "oracle" | "azure" | "mongodb-atlas";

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
  /** Seconds between automatic syncs; 0 = manual (only "Coletar agora"). */
  pollIntervalSec: number;
  /** Paid/limited reads of one sync, as last measured (managers only; null before the first sync). */
  usage: SyncUsage | null;
  autoLink: boolean;
  manageable: boolean;
  connectedHere: boolean;
  cost: CostSummary | null;
  resources: CloudResource[];
  /** Parte 6c (managers only, providers with actions): write key saved? which actions are on? */
  actions?: { configured: boolean; account: string | null; allowed: string[] } | null;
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
  /** Several lines (a PEM private key): a text box instead of a one-line input. */
  multiline?: boolean;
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
      "Clique em Create API Key, dê o nome Aero, escolha a permissão Read only e copie a chave (começa com rnd_).",
      "Cole aqui. O Aero só lê: não faz deploy, não reinicia e não muda nada.",
    ],
    permissions: ["Serviços · leitura", "Deploys · leitura", "Eventos · leitura", "Métricas · leitura"],
    note: "Use uma chave Read only. Uma chave All também funciona, mas poderia mudar tudo na conta. O Aero guarda cifrada e, com esta chave, só faz leituras.",
    sleepNotice:
      "Plano free: o serviço desliga sozinho depois de ~15 min sem acesso e liga de novo na próxima visita (leva até ~1 min). No Aero ele aparece como Dormindo, sem alerta. Esta integração lê tudo pela API e não acessa o site, então não acorda a máquina nem gasta as 750 horas grátis do mês. Por isso, não adicione o endereço do Render no Uptime HTTP.",
    every: "a cada 5 min",
  },
  oracle: {
    id: "oracle",
    name: "Oracle Cloud",
    monogram: "OC",
    reads: "Em todos os compartimentos: instâncias (com CPU, memória e rede pelo Monitoring), discos e backups a cada 5 min; buckets e o uso do Always Free (A1, discos, backups, Object Storage) uma vez por hora.",
    fields: [
      { key: "tenancyOcid", label: "OCID da tenancy", placeholder: "ocid1.tenancy.oc1..", secret: false },
      { key: "userOcid", label: "OCID do usuário", placeholder: "ocid1.user.oc1..", secret: false },
      { key: "fingerprint", label: "Impressão digital (fingerprint)", placeholder: "12:ab:34:…", secret: false },
      { key: "region", label: "Região de origem", placeholder: "sa-saopaulo-1", secret: false, initial: "sa-saopaulo-1" },
      { key: "privateKey", label: "Chave privada (.pem)", placeholder: "-----BEGIN PRIVATE KEY-----", secret: true, multiline: true, hint: "o arquivo inteiro" },
    ],
    steps: [
      "No console da Oracle, abra Identidade e Segurança → Domínios → Default → Grupos e crie o grupo AeroLeitura.",
      "Em Usuários, crie o usuário aero-leitura (sem senha de console) e coloque-o no grupo.",
      "Em Políticas (no compartimento raiz), crie a política só-leitura do Aero (está em docs/conectores.md).",
      "No usuário, abra Chaves de API → Adicionar chave de API → Gerar par de chaves e baixe a chave privada.",
      "A Oracle mostra um trecho de configuração: copie dele o OCID da tenancy, o do usuário, a fingerprint e a região. Cole aqui com o conteúdo do .pem.",
    ],
    permissions: ["inspect tenancies", "inspect compartments", "read instances", "read metrics", "inspect volume-family", "read buckets"],
    note: "O Monitoring faz parte do Always Free: ler as métricas não custa nada. O Object Storage grátis tem 50 mil requisições por mês, por isso os buckets são lidos só uma vez por hora (cerca de 7 requisições). O Aero nunca lê o conteúdo dos arquivos. CPU e memória só aparecem com o Oracle Cloud Agent ligado na instância (vem ligado nas imagens da Oracle).",
    sleepNotice:
      "Always Free: a Oracle pode recuperar instância grátis que fica 7 dias ociosa (CPU no percentil 95, rede e, nas A1, memória abaixo de 20%). O Aero avisa no recurso quando a máquina passa o dia abaixo disso.",
    every: "a cada 5 min",
  },
  azure: {
    id: "azure",
    name: "Azure",
    monogram: "AZ",
    reads: "Máquinas virtuais e App Service (apps e funções): estado, CPU, memória, requisições e erros a cada 5 min, e o custo do mês.",
    fields: [
      { key: "subscriptionId", label: "ID da assinatura", placeholder: "1a2b3c4d-…", secret: false },
      { key: "tenantId", label: "ID do diretório (locatário)", placeholder: "1a2b3c4d-…", secret: false },
      { key: "clientId", label: "ID do aplicativo (cliente)", placeholder: "1a2b3c4d-…", secret: false },
      { key: "clientSecret", label: "Segredo do cliente", placeholder: "coluna Valor", secret: true, hint: "o Valor, não o ID do segredo" },
    ],
    steps: [
      "No portal do Azure, abra Microsoft Entra ID → Registros de aplicativo → Novo registro e crie o aplicativo aero-leitura.",
      "Na Visão geral dele, copie o ID do aplicativo (cliente) e o ID do diretório (locatário).",
      "Em Certificados e segredos → Novo segredo do cliente, crie o segredo e copie a coluna Valor. Ela só aparece uma vez.",
      "Em Assinaturas → (a sua), copie o ID da assinatura.",
      "Na mesma assinatura, abra Controle de acesso (IAM) → Adicionar atribuição de função e dê ao aplicativo as funções Leitor e Leitor de Gerenciamento de Custos.",
    ],
    permissions: ["Leitor (Reader)", "Leitor de Gerenciamento de Custos (Cost Management Reader)"],
    note: "Ler as métricas é grátis até 1 milhão de chamadas por mês. O segredo tem prazo de validade: quando vencer, crie outro e use Trocar chave.",
    every: "a cada 5 min",
  },
  "mongodb-atlas": {
    id: "mongodb-atlas",
    name: "MongoDB Atlas",
    monogram: "MD",
    reads: "Clusters de todos os projetos: estado, nó primário, conexões, operações por segundo e CPU (nos dedicados). Não entra no banco nem lê os seus dados.",
    fields: [
      { key: "clientId", label: "Client ID", placeholder: "da conta de serviço", secret: false },
      { key: "clientSecret", label: "Client Secret", placeholder: "aparece uma vez no Atlas", secret: true },
    ],
    steps: [
      "No Atlas, abra a organização → Access Manager → Applications → Service Accounts e crie a conta aero-leitura.",
      "Dê a ela só a função Organization Read Only (ou, dentro de um projeto, Project Read Only).",
      "Escolha a validade do segredo (até 365 dias) e copie o Client ID e o Client Secret. O Secret só aparece uma vez.",
      "Na API Access List da conta de serviço, acrescente o IP público do servidor do Aero. Sem isso, o Atlas recusa as leituras.",
    ],
    permissions: ["Organization Read Only", "ou Project Read Only"],
    note: "O segredo vence na data escolhida: gere outro na mesma conta de serviço e use Trocar chave.",
    sleepNotice: "Cluster grátis (M0): o Atlas pausa depois de 30 dias sem nenhuma conexão. No Aero ele aparece como Dormindo, sem alerta. A leitura do Aero não conta como conexão, então não o mantém acordado.",
    every: "a cada 5 min",
  },
};

/** Poll choices (same as POLL_INTERVALS in @aero/connectors/cloud; the web app doesn't import the SDKs). 0 = manual. */
export const POLL_CHOICES = [
  { value: 0, label: "Manual" },
  { value: 60, label: "1 min" },
  { value: 300, label: "5 min" },
  { value: 600, label: "10 min" },
  { value: 1800, label: "30 min" },
  { value: 3600, label: "1 h" },
  { value: 10800, label: "3 h" },
  { value: 21600, label: "6 h" },
  { value: 43200, label: "12 h" },
  { value: 86400, label: "24 h" },
] as const;
export const pollLabel = (sec: number) => POLL_CHOICES.find((c) => c.value === sec)?.label ?? `${Math.round(sec / 60)} min`;
/** "a cada 5 min" / "coleta manual", for the card header and toasts. */
export const pollPhrase = (sec: number) => (sec === 0 ? "coleta manual" : `a cada ${pollLabel(sec)}`);

/* ───────────── what each interval costs ───────────── */

/** Same shape as SyncUsage in @aero/connectors/cloud: what one sync spent of paid or limited reads. */
export interface SyncUsage {
  cloudwatchMetrics?: number;
  costExplorerRequests?: number;
  objectStorageRequests?: number;
  r2ListRequests?: number;
  azureMetricCalls?: number;
}

/**
 * Official prices and free quotas (checked 06/12/2026):
 * - CloudWatch GetMetricData: US$ 0,01 per 1,000 metrics requested, outside the free tier (AWS Price List API, us-east-1, 25/11/2026);
 * - Cost Explorer API: US$ 0,01 per request (aws.amazon.com/aws-cost-management/aws-cost-explorer/pricing);
 * - OCI Object Storage: 50,000 requests a month in Always Free (docs.oracle.com, Always Free Resources);
 * - R2 Class A (ListBuckets): 1 million a month free, then US$ 4,50 per million (developers.cloudflare.com/r2/pricing).
 * - Azure Monitor platform metric queries: 1 million calls a month free, then US$ 0,01 per 1,000 (Azure Retail Prices API, 28/12/2026).
 */
export const API_PRICES = { cloudwatchMetricUsd: 0.01 / 1000, costExplorerRequestUsd: 0.01, r2ClassAMillionUsd: 4.5, azureMetricCallUsd: 0.01 / 1000 } as const;
export const API_FREE = { ociObjectStorage: 50_000, r2ClassA: 1_000_000, azureMetricCalls: 1_000_000 } as const;
const MONTH_SEC = 30 * 86_400;
/** AWS reads the month's cost at most every 12 h (COST_REFRESH_MS in the worker). */
const COST_REFRESH_SEC = 12 * 3600;

export interface PollEstimate {
  /** US$ a month (manual: per collection). */
  usd: number;
  /** For the option text: "≈ US$ 2,59/mês", "grátis", "≈ US$ 0,0003 por coleta". */
  short: string;
  /** What it is made of, one line each. */
  lines: string[];
}

const int = (n: number) => Math.round(n).toLocaleString("pt-BR");
/** Small amounts stay readable: "US$ 0,0003", "US$ 2,59". */
export function fmtUsd(v: number): string {
  if (v === 0) return "US$ 0";
  if (v < 0.01) return `US$ ${v.toLocaleString("pt-BR", { maximumSignificantDigits: 1 })}`;
  return fmtMoney(v);
}
const compactPt = (n: number) => (n >= 1000 ? `${(n / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : int(n));

/**
 * What a poll interval costs a month for one integration, from what its last sync really spent.
 * Each kind of read happens at most once per period: CloudWatch per 5-min window, Cost Explorer every
 * 12 h, OCI Object Storage once an hour, R2 bucket list every sync. Manual (0) = the cost of one collection.
 */
export function pollEstimate(provider: CloudProvider, intervalSec: number, usage: SyncUsage | null): PollEstimate {
  const manual = intervalSec === 0;
  const runs = (minSec: number) => (manual ? 1 : MONTH_SEC / Math.max(intervalSec, minSec));
  const lines: string[] = [];
  if (!manual) lines.push(`≈ ${int(runs(0))} coletas por mês`);
  let usd = 0;
  let pending = false;

  if (provider === "aws") {
    if (usage?.cloudwatchMetrics === undefined) {
      pending = true;
      lines.push("CloudWatch: o custo aparece depois da primeira coleta com métricas (US$ 0,01 a cada 1.000 métricas lidas).");
    } else {
      const cw = usage.cloudwatchMetrics * runs(300) * API_PRICES.cloudwatchMetricUsd;
      usd += cw;
      lines.push(manual ? `CloudWatch: ${int(usage.cloudwatchMetrics)} métricas por coleta = ${fmtUsd(cw)}` : `CloudWatch: ${int(usage.cloudwatchMetrics)} métricas × ${int(runs(300))} leituras = ${fmtUsd(cw)}/mês`);
    }
    const ce = (usage?.costExplorerRequests ?? 1) * runs(COST_REFRESH_SEC) * API_PRICES.costExplorerRequestUsd;
    usd += ce;
    lines.push(manual ? `Cost Explorer: até ${fmtUsd(API_PRICES.costExplorerRequestUsd)} por coleta (lê o custo no máximo a cada 12 h)` : `Cost Explorer: ${int(runs(COST_REFRESH_SEC))} leituras do custo = ${fmtUsd(ce)}/mês`);
  } else if (provider === "oracle") {
    if (usage?.objectStorageRequests === undefined) lines.push("Object Storage: o uso aparece depois da primeira leitura dos buckets (cota grátis de 50 mil requisições/mês).");
    else {
      const n = usage.objectStorageRequests * runs(3600);
      lines.push(
        manual
          ? `Object Storage: ${int(usage.objectStorageRequests)} requisições por coleta (cota grátis de 50 mil/mês)`
          : `Object Storage: ≈ ${compactPt(n)} de ${compactPt(API_FREE.ociObjectStorage)} requisições grátis/mês${n > API_FREE.ociObjectStorage ? " (passa da cota grátis!)" : ""}`,
      );
    }
    lines.push("Compute, discos e Monitoring: sem cobrança por leitura no Always Free.");
  } else if (provider === "cloudflare") {
    if (usage?.r2ListRequests !== undefined && usage.r2ListRequests > 0) {
      const n = usage.r2ListRequests * runs(0);
      const over = Math.max(0, n - API_FREE.r2ClassA);
      const r2 = manual ? 0 : (over / 1_000_000) * API_PRICES.r2ClassAMillionUsd;
      usd += r2;
      lines.push(
        manual
          ? `R2: ${int(usage.r2ListRequests)} listagem de buckets por coleta (pode contar como operação Classe A; 1 milhão grátis/mês)`
          : `R2: ≈ ${compactPt(n)} listagens de buckets/mês, de 1 milhão grátis (Classe A)${r2 ? ` = ${fmtUsd(r2)}/mês` : ""}`,
      );
    }
    lines.push("Analytics (tráfego e R2): vem com o plano, sem preço por consulta publicado; limite de 300 consultas a cada 5 min. O tráfego chega por hora fechada.");
  } else if (provider === "supabase") {
    lines.push("API do Supabase: sem cobrança por leitura; limite de 120 por minuto.");
  } else if (provider === "render") {
    lines.push("API do Render: sem cobrança por leitura; limite de 400 leituras por minuto. Não acorda o serviço.");
  } else if (provider === "azure") {
    if (usage?.azureMetricCalls === undefined) lines.push("Azure Monitor: o uso aparece depois da primeira coleta com métricas (1 milhão de chamadas grátis/mês).");
    else {
      const n = usage.azureMetricCalls * runs(300);
      const over = manual ? 0 : Math.max(0, n - API_FREE.azureMetricCalls) * API_PRICES.azureMetricCallUsd;
      usd += over;
      lines.push(manual ? `Azure Monitor: ${int(usage.azureMetricCalls)} chamadas por coleta (1 milhão grátis/mês)` : `Azure Monitor: ≈ ${compactPt(n)} chamadas/mês, de 1 milhão grátis${over ? ` = ${fmtUsd(over)}/mês` : ""}`);
    }
    lines.push("Lista de VMs e apps: sem cobrança por leitura. O custo do mês é lido no máximo a cada 12 h.");
  } else if (provider === "mongodb-atlas") {
    lines.push("API de administração do Atlas: não achamos preço por leitura na documentação; há limite de requisições por minuto. O Aero não se conecta ao banco nem lê os seus dados.");
  }

  const short = pending ? "custo após a 1ª coleta" : usd === 0 ? "grátis" : `≈ ${fmtUsd(usd)}${manual ? " por coleta" : "/mês"}`;
  return { usd, short, lines };
}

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

/**
 * Month-to-date across the accounts (AWS, Azure) touching sites in scope where the person may see costs. Only accounts
 * billed in the same currency are added up (the one with most accounts; USD on a tie); the rest go in `others`.
 */
export function cloudCost(costs: CloudOverview["costs"], allowed: Set<string>) {
  const list = costs.filter((c) => c.siteIds.some((s) => allowed.has(s)));
  if (!list.length) return null;
  const groups = new Map<string, typeof list>();
  for (const c of list) groups.set(c.cost.currency, [...(groups.get(c.cost.currency) ?? []), c]);
  const [main, ...rest] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || Number(b[0] === "USD") - Number(a[0] === "USD"));
  const total = (l: typeof list) => l.reduce((a, c) => a + c.cost.monthToDate, 0);
  const forecasts = main![1].map((c) => c.cost.forecast);
  return {
    amount: total(main![1]),
    forecast: forecasts.every((f) => f !== null) ? forecasts.reduce((a, f) => a + f!, 0) : null,
    currency: main![0],
    accounts: main![1].length,
    ...(rest.length ? { others: rest.map(([currency, l]) => ({ currency, amount: total(l) })) } : {}),
  };
}
