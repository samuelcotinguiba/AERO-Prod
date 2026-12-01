// Mock data for the Overview while real connectors are wired up (phase 2+).
import type { HealthStatus, ProviderId } from "@aero/connectors";

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function series(seed: number, base: number, jitter: number, points = 24, spikeAt?: number) {
  const rnd = seeded(seed);
  return Array.from({ length: points }, (_, i) => {
    const wave = Math.sin((i / points) * Math.PI * 2) * jitter * 0.6;
    const spike = spikeAt !== undefined && Math.abs(i - spikeAt) <= 1 ? base * (i === spikeAt ? 2.4 : 1.5) : 0;
    return Math.max(0, Math.round(base + wave + (rnd() - 0.5) * jitter + spike));
  });
}

export interface ProviderSummary {
  id: ProviderId;
  /** React key when one provider has several connections (one per integration). */
  key?: string;
  /** Where the card leads (the site's integrations). */
  href?: string;
  /** Site this integration belongs to (demo mapping). */
  siteId: string;
  name: string;
  monogram: string;
  status: HealthStatus;
  resources: number;
  issues: number;
  headline: string;
  /** Extra context line, e.g. free-tier behaviour */
  note?: string;
  region: string;
  spark: number[];
}

export const providers: ProviderSummary[] = [
  {
    id: "aws",
    siteId: "saas",
    name: "AWS",
    monogram: "AW",
    status: "degraded",
    resources: 23,
    issues: 1,
    headline: "api-prod · CPU 91%",
    region: "us-east-1",
    spark: series(1, 48, 18, 24, 20),
  },
  {
    id: "azure",
    siteId: "saas",
    name: "Azure",
    monogram: "AZ",
    status: "healthy",
    resources: 9,
    issues: 0,
    headline: "App Service · 3 instâncias",
    region: "brazilsouth",
    spark: series(2, 32, 10),
  },
  {
    id: "cloudflare",
    siteId: "loja",
    name: "Cloudflare",
    monogram: "CF",
    status: "healthy",
    resources: 6,
    issues: 0,
    headline: "4 zonas · 1,2 M req/24 h",
    region: "global",
    spark: series(3, 70, 22),
  },
  {
    id: "supabase",
    siteId: "loja",
    name: "Supabase",
    monogram: "SB",
    status: "healthy",
    resources: 2,
    issues: 0,
    headline: "Postgres · 38 conexões",
    region: "sa-east-1",
    spark: series(4, 38, 8),
  },
  {
    id: "mongodb-atlas",
    siteId: "blog",
    name: "MongoDB Atlas",
    monogram: "MD",
    status: "down",
    resources: 3,
    issues: 1,
    headline: "analytics · sem dados há 14 min",
    region: "us-east-1",
    spark: [...series(5, 40, 10, 18), 0, 0, 0, 0, 0, 0],
  },
  {
    id: "render",
    siteId: "loja",
    name: "Render",
    monogram: "RN",
    status: "sleeping",
    resources: 4,
    issues: 0,
    headline: "api-free · dormindo há 2 h",
    note: "plano free · dorme após 15 min ocioso",
    region: "oregon",
    spark: [...series(7, 30, 14, 14), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    id: "http",
    siteId: "blog",
    name: "Uptime HTTP",
    monogram: "UP",
    status: "healthy",
    resources: 8,
    issues: 0,
    headline: "8/8 endpoints online",
    region: "3 regiões",
    spark: series(6, 180, 40),
  },
];

export type Range = "24h" | "7d" | "30d";

export interface TrafficRow {
  label: string;
  requests: number;
  latency: number;
}

function buildTraffic(range: Range): TrafficRow[] {
  if (range === "24h") {
    const r = series(11, 5200, 1800, 24, 20);
    const l = series(12, 120, 30, 24, 20);
    return r.map((v, i) => ({ label: `${String(i).padStart(2, "0")}h`, requests: v, latency: l[i]! }));
  }
  if (range === "7d") {
    const days = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];
    const r = series(21, 5000 * 6, 1600 * 6, 28, 26);
    const l = series(22, 125, 26, 28, 26);
    return r.map((v, i) => ({ label: `${days[Math.floor(i / 4)]} ${String((i % 4) * 6).padStart(2, "0")}h`, requests: v, latency: l[i]! }));
  }
  const r = series(31, 5000 * 24, 1500 * 24, 30, 29);
  const l = series(32, 128, 22, 30, 29);
  return r.map((v, i) => ({ label: `${String(i + 1).padStart(2, "0")}/11`, requests: v, latency: l[i]! }));
}

export const traffic: Record<Range, TrafficRow[]> = {
  "24h": buildTraffic("24h"),
  "7d": buildTraffic("7d"),
  "30d": buildTraffic("30d"),
};

export const latencySloMs = 250;

export interface Incident {
  id: string;
  siteId: string;
  title: string;
  /** What happened, in plain language: when it started, what was observed, likely cause. */
  detail: string;
  provider: string;
  resource: string;
  severity: "info" | "warning" | "critical";
  status: "open" | "acknowledged" | "resolved";
  startedAt: string;
  duration: string;
  hasDiagnosis?: boolean;
  /** Real incidents: their page (/incidentes/<id>). */
  href?: string;
  /** Site name (lists that mix sites). */
  site?: string;
}

export const incidents: Incident[] = [
  {
    id: "INC-142",
    siteId: "blog",
    title: "Cluster parou de enviar métricas",
    detail:
      "A última métrica chegou às 21:12. As 3 coletas seguintes deram timeout — o cluster pode estar fora do ar ou a chave de API perdeu acesso.",
    provider: "MongoDB Atlas",
    resource: "analytics",
    severity: "critical",
    status: "open",
    startedAt: "21:12",
    duration: "14 min",
  },
  {
    id: "INC-141",
    siteId: "saas",
    title: "CPU acima de 85% por 10 min",
    detail: "A CPU passou de 85% às 20:02 e está em 91%. Coincide com 2,4× mais requisições vindas da Cloudflare.",
    provider: "AWS",
    resource: "ec2/api-prod",
    severity: "warning",
    status: "acknowledged",
    startedAt: "20:02",
    duration: "22 min",
    hasDiagnosis: true,
  },
  {
    id: "INC-139",
    siteId: "blog",
    title: "Certificado SSL expira em 9 dias",
    detail: "O certificado de status.seudominio.dev vence em 4/dez e a renovação automática não está configurada.",
    provider: "Uptime HTTP",
    resource: "status.seudominio.dev",
    severity: "info",
    status: "open",
    startedAt: "19:30",
    duration: "2 h",
  },
  {
    id: "INC-137",
    siteId: "loja",
    title: "Regra de firewall alterada",
    detail: "A regra WAF \"block-bots\" foi editada pelo painel da Cloudflare. Nenhum impacto no tráfego foi detectado.",
    provider: "Cloudflare",
    resource: "zona principal",
    severity: "info",
    status: "resolved",
    startedAt: "ontem 16:40",
    duration: "1 d",
  },
];

export const kpis = {
  uptime: 99.82,
  uptimeDelta: -0.11,
  resources: providers.reduce((a, p) => a + p.resources, 0),
  openIncidents: incidents.filter((i) => i.status !== "resolved").length,
  criticalIncidents: incidents.filter((i) => i.status !== "resolved" && i.severity === "critical").length,
  monthCost: 412.37,
  monthBudget: 500,
  p95Latency: 184,
};

/** Month-to-date cost per site (demo). Shown only to people with costs.view on that site. */
export const siteCosts: Record<string, { amount: number; budget: number }> = {
  loja: { amount: 96.4, budget: 120 },
  blog: { amount: 18.9, budget: 40 },
  saas: { amount: 297.07, budget: 340 },
};

export const diagnosis = {
  siteId: "saas",
  incidentId: "INC-141",
  title: "CPU alta em api-prod",
  resource: "ec2 · t3.medium · us-east-1",
  summary:
    "O pico começou às 20h, junto com um aumento de 2,4× nas requisições vindas da Cloudflare. A latência p95 subiu de 120 ms para 290 ms. Não houve deploy nem mudança de configuração nas últimas 6 h — a causa provável é carga real, não regressão.",
  steps: [
    "Confirmar na Cloudflare se o tráfego extra é legítimo (sem padrão de bot).",
    "Se for legítimo, aumentar o Auto Scaling Group de 2 para 3 instâncias.",
    "Depois, avaliar t3.large ou cache na rota /api/catalog.",
  ],
  proposedAction: {
    id: "act-88",
    label: "Escalar ASG api-prod: 2 → 3 instâncias",
    risk: "médio",
    estCost: "+US$ 1,00/dia",
  },
};

/**
 * Sample data keyed by site slug ("loja", "blog", "saas") until the connectors are real.
 * Maps it onto the person's actual sites, so the seeded test sites (npm run db:seed) show it too.
 */
export function mockFor(sites: readonly { siteId: string; slug: string }[], opts: { realUptime?: boolean; realProviders?: ReadonlySet<string> } = {}) {
  const idOf = new Map(sites.map((s) => [s.slug, s.siteId]));
  const remap = <T extends { siteId: string }>(rows: readonly T[]) =>
    rows.filter((r) => idOf.has(r.siteId)).map((r) => ({ ...r, siteId: idOf.get(r.siteId)! }));
  return {
    // With real uptime data, the sample "Uptime HTTP" card gives way to the real one.
    // Sample cards give way to real ones: Uptime HTTP once it has data, each cloud once connected.
    providers: remap(providers.filter((p) => !(opts.realUptime && p.id === "http") && !opts.realProviders?.has(p.id))),
    incidents: remap(incidents),
    siteCosts: Object.fromEntries(Object.entries(siteCosts).filter(([slug]) => idOf.has(slug)).map(([slug, c]) => [idOf.get(slug)!, c])),
    diagnosis: { ...diagnosis, siteId: idOf.get(diagnosis.siteId) ?? "" },
  };
}
