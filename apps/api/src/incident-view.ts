/**
 * How an incident reads on its own page — pure functions (tested):
 *  - which metric tells its story (the rule's metric, else the resource's key metric);
 *  - the chart window (before → during → after) and the series thinned to a readable size;
 *  - the rule in one sentence, the resource's useful facts (never secrets), the timeline.
 * The same summary will be the context the Claude diagnosis reads (Parte 6).
 */
import { compact, kindLabel } from "./cloud-view";
import { bytesPt } from "@aero/connectors/cloud";

/* ───────────── metric ───────────── */

export interface MetricSpec {
  name: string;
  label: string;
  unit: string;
  /** Counters add up when points are merged; gauges average. */
  mode: "sum" | "avg";
  /** Multiply stored values for display (http.up 0/1 → % of checks answered). */
  scale?: number;
}

const METRICS: Record<string, MetricSpec> = {
  "http.up": { name: "http.up", label: "Checagens com resposta", unit: "%", mode: "avg", scale: 100 },
  "http.latency_ms": { name: "http.latency_ms", label: "Tempo de resposta", unit: "ms", mode: "avg" },
  "cpu.percent": { name: "cpu.percent", label: "CPU", unit: "%", mode: "avg" },
  "db.connections": { name: "db.connections", label: "Conexões", unit: "", mode: "avg" },
  "lambda.errors": { name: "lambda.errors", label: "Erros da função", unit: "", mode: "sum" },
  "lambda.invocations": { name: "lambda.invocations", label: "Execuções", unit: "", mode: "sum" },
  "http.5xx": { name: "http.5xx", label: "Erros 5xx", unit: "", mode: "sum" },
  "http.requests": { name: "http.requests", label: "Requisições", unit: "req", mode: "sum" },
  "http.response_ms": { name: "http.response_ms", label: "Tempo de resposta", unit: "ms", mode: "avg" },
  "db.ops_per_sec": { name: "db.ops_per_sec", label: "Operações por segundo", unit: "op/s", mode: "avg" },
  "cf.requests": { name: "cf.requests", label: "Requisições", unit: "req", mode: "sum" },
  "cf.errors_5xx": { name: "cf.errors_5xx", label: "Erros 5xx na borda", unit: "", mode: "sum" },
  "r2.class_b": { name: "r2.class_b", label: "Leituras (Classe B)", unit: "", mode: "sum" },
  "supabase.requests": { name: "supabase.requests", label: "Requisições", unit: "req", mode: "sum" },
  "render.requests": { name: "render.requests", label: "Requisições", unit: "req", mode: "sum" },
};

const KEY_METRIC: Record<string, string> = {
  "http.endpoint": "http.latency_ms",
  "ec2.instance": "cpu.percent",
  "oci.instance": "cpu.percent",
  "rds.instance": "cpu.percent",
  "lambda.function": "lambda.errors",
  "elb.alb": "http.5xx",
  "elb.nlb": "http.requests",
  "cloudflare.zone": "cf.requests",
  "cloudflare.r2_bucket": "r2.class_b",
  "supabase.project": "supabase.requests",
  "azure.vm": "cpu.percent",
  "azure.webapp": "http.5xx",
  "azure.function": "http.5xx",
  "atlas.cluster": "db.connections",
};

/**
 * The rule's own metric when it has one; otherwise the resource's most telling metric.
 * An endpoint that stopped answering is told by its checks (latency of a refused connection is ~0 and misleads).
 */
export function metricFor(ruleMetric: string | null, kind: string | null, ruleKey: string | null = null): MetricSpec | null {
  const name =
    ruleMetric ??
    (kind === "http.endpoint" && ruleKey === "down" ? "http.up" : null) ??
    (kind ? (KEY_METRIC[kind] ?? (kind.startsWith("render.") ? "render.requests" : null)) : null);
  if (!name) return null;
  return METRICS[name] ?? { name, label: name, unit: "", mode: "avg" };
}

/** Before → during → after: 2 h before it opened until 1 h after it ended (or now), at most 48 h. */
export function chartWindow(openedAt: Date, resolvedAt: Date | null, now: Date): { start: Date; end: Date } {
  const end = new Date(Math.min(now.getTime(), (resolvedAt ?? now).getTime() + 3600_000));
  const start = new Date(Math.max(openedAt.getTime() - 2 * 3600_000, end.getTime() - 48 * 3600_000));
  return { start, end };
}

export interface Point {
  ts: Date;
  value: number;
}

/** At most `max` points, merged into equal time buckets (sum or average), in time order. */
export function thin(points: readonly Point[], window: { start: Date; end: Date }, mode: "sum" | "avg", max = 120): Point[] {
  const sorted = [...points].filter((p) => p.ts >= window.start && p.ts <= window.end).sort((a, b) => a.ts.getTime() - b.ts.getTime());
  if (sorted.length <= max) return sorted;
  const span = window.end.getTime() - window.start.getTime();
  const size = Math.ceil(span / max);
  const buckets = new Map<number, { ts: number; sum: number; n: number }>();
  for (const p of sorted) {
    const k = Math.floor((p.ts.getTime() - window.start.getTime()) / size);
    const b = buckets.get(k) ?? { ts: window.start.getTime() + k * size, sum: 0, n: 0 };
    b.sum += p.value;
    b.n++;
    buckets.set(k, b);
  }
  return [...buckets.values()].map((b) => ({ ts: new Date(b.ts), value: Math.round((mode === "sum" ? b.sum : b.sum / b.n) * 100) / 100 }));
}

/* ───────────── rule ───────────── */

export interface RuleLike {
  key: string | null;
  name: string;
  type: string;
  config: unknown;
}

const RULE_METRIC_PT: Record<string, string> = { "cpu.percent": "a CPU", "lambda.errors": "os erros da função (a cada 5 min)" };
const fmt = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/** "Dispara quando …": the rule in one sentence, with its current limit and wait. */
export function ruleSentence(r: RuleLike): string {
  const c = (r.config ?? {}) as { status?: string; forSec?: number; metric?: string; op?: string; value?: number; maxSilenceSec?: number };
  const wait = c.forSec ? ` por ${Math.round(c.forSec / 60)} min` : "";
  if (r.type === "state")
    return c.status === "down" ? `Dispara quando o recurso para de responder${wait}.` : `Dispara quando o recurso fica lento ou com erro${wait}.`;
  if (r.type === "threshold") {
    const unit = c.metric === "cpu.percent" ? "%" : "";
    return `Dispara quando ${RULE_METRIC_PT[c.metric ?? ""] ?? c.metric} fica ${c.op === "<" ? "abaixo de" : "acima de"} ${fmt(c.value ?? 0)}${unit}${wait}.`;
  }
  return `Dispara quando o recurso fica ${Math.round((c.maxSilenceSec ?? 0) / 60)} min sem enviar dados.`;
}

/* ───────────── resource facts ───────────── */

export interface Fact {
  label: string;
  value: string;
}
export interface ResourceLinkOut {
  label: string;
  href: string;
}

const DEPLOY_PT: Record<string, string> = {
  live: "no ar",
  build_failed: "build falhou",
  update_failed: "atualização falhou",
  pre_deploy_failed: "pre-deploy falhou",
  canceled: "cancelado",
  deactivated: "substituído",
  build_in_progress: "build em andamento",
  update_in_progress: "subindo",
};

const when = (iso: unknown) => {
  if (typeof iso !== "string") return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
};
const safeHttps = (v: unknown, host?: RegExp): string | null => {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.username || u.password) return null;
    if (host && !host.test(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
};

/**
 * What is worth knowing about the resource, from a whitelist of meta fields (never headers,
 * keys or raw provider JSON). Links only to the resource itself or the provider's dashboard.
 */
export function resourceFacts(kind: string, region: string | null, meta: Record<string, unknown> | null): { facts: Fact[]; links: ResourceLinkOut[] } {
  const m = meta ?? {};
  const facts: Fact[] = [{ label: "Tipo", value: kindLabel(kind) }];
  const links: ResourceLinkOut[] = [];
  const add = (label: string, v: unknown) => {
    if (v === null || v === undefined || v === "") return;
    facts.push({ label, value: String(v) });
  };
  if (region && region !== "global") add("Região", region);

  if (kind === "http.endpoint") {
    add("Último HTTP", m.lastHttpStatus);
    add("Última resposta", typeof m.lastLatencyMs === "number" ? `${m.lastLatencyMs} ms` : null);
    add("Falhas seguidas", m.failStreak);
    add("Último erro", m.lastError);
    const url = safeHttps(m.url);
    if (url) links.push({ label: "Abrir endereço", href: url });
  } else if (kind.startsWith("render.")) {
    add("Plano", m.plan === "free" ? "free (dorme sem acesso)" : m.plan);
    add("Runtime", m.runtime);
    add("Branch", m.branch);
    const d = (m.deploy ?? {}) as { status?: string; commit?: string; at?: string };
    if (d.status) add("Último deploy", `${DEPLOY_PT[d.status] ?? d.status}${when(d.at) ? ` · ${when(d.at)}` : ""}`);
    add("Commit", d.commit);
    if (m.asleep) add("Agora", "dormindo (plano free)");
    add("Motivo", m.lastError);
    const dash = safeHttps(m.dashboardUrl, /(^|\.)render\.com$/);
    if (dash) links.push({ label: "Abrir no Render", href: dash });
    const url = safeHttps(m.url);
    if (url) links.push({ label: "Abrir o site", href: url });
  } else if (kind === "supabase.project") {
    add("Estado no Supabase", m.state);
    add("Postgres", m.postgres);
    if (Array.isArray(m.unhealthy) && m.unhealthy.length) add("Com problema", (m.unhealthy as string[]).join(", "));
    if (Array.isArray(m.ignored) && m.ignored.length) add("Ignorado", (m.ignored as string[]).join(", "));
    if (typeof m.id === "string" && /^[a-z0-9]{10,40}$/.test(m.id)) links.push({ label: "Abrir no Supabase", href: `https://supabase.com/dashboard/project/${m.id}` });
  } else if (kind === "cloudflare.zone") {
    add("Plano", m.plan);
    add("Estado", m.state);
  } else if (kind === "cloudflare.r2_bucket") {
    add("Tamanho", typeof m.sizeBytes === "number" ? bytesPt(m.sizeBytes) : null);
    add("Objetos", typeof m.objects === "number" ? compact(m.objects) : null);
  } else if (kind.startsWith("azure.")) {
    add("Tamanho", m.type);
    add("Plano", m.plan);
    add("Sistema", m.os);
    add("Estado no Azure", m.state);
    add("Grupo de recursos", m.group);
    add("Motivo", m.lastError);
    const url = safeHttps(m.url);
    if (url) links.push({ label: "Abrir o site", href: url });
  } else if (kind === "atlas.cluster") {
    add("Tamanho", m.type);
    add("MongoDB", m.version);
    add("Projeto", m.project);
    add("Nós", m.nodes);
    add("Disco", typeof m.diskGb === "number" ? `${m.diskGb} GB` : null);
    add("Estado no Atlas", m.state);
    add("Motivo", m.lastError);
    if (typeof m.projectId === "string" && /^[a-f0-9]{24}$/.test(m.projectId)) links.push({ label: "Abrir no Atlas", href: `https://cloud.mongodb.com/v2/${m.projectId}#/clusters` });
  } else {
    // AWS: instance type / class / engine / runtime / state.
    add("Classe", m.type ?? m.class);
    add("Motor", m.engine);
    add("Runtime", m.runtime);
    add("Estado na AWS", m.state);
  }
  if (m.missingSince) add("Atenção", "não encontrado no provedor (removido?)");
  return { facts, links };
}

/* ───────────── timeline ───────────── */

export interface TimelineItem {
  ts: string;
  kind: "opened" | "acknowledged" | "resolved" | "reopened" | "card" | "state";
  text: string;
}

const ACTION_KIND: Record<string, TimelineItem["kind"]> = {
  "incident.opened": "opened",
  "incident.acknowledged": "acknowledged",
  "incident.resolved": "resolved",
  "incident.reopened": "reopened",
  "card.created": "card",
};

/** Activity (who did what) + the resource's state changes, oldest first, at most 40. */
export function timeline(
  activity: readonly { ts: Date; action: string; actor: string | null; meta: Record<string, unknown> | null }[],
  stateEvents: readonly { ts: Date; summary: string }[],
): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const a of activity) {
    const kind = ACTION_KIND[a.action];
    if (!kind) continue;
    const by = a.actor ?? (typeof a.meta?.by === "string" ? a.meta.by : "Aero");
    const text =
      kind === "opened"
        ? "Incidente aberto pelo Aero"
        : kind === "acknowledged"
          ? `${by} marcou como visto`
          : kind === "resolved"
            ? by === "Aero"
              ? "Resolvido sozinho: o problema passou"
              : `${by} resolveu`
            : kind === "reopened"
              ? `${by} reabriu`
              : `Cartão ${typeof a.meta?.key === "string" ? a.meta.key : ""} criado no quadro`.replace("  ", " ");
    items.push({ ts: a.ts.toISOString(), kind, text });
  }
  for (const e of stateEvents) items.push({ ts: e.ts.toISOString(), kind: "state", text: e.summary });
  return items.sort((a, b) => a.ts.localeCompare(b.ts)).slice(-40);
}

/** "4 min", "2 h 5 min". */
export function durationPt(fromMs: number, toMs: number): string {
  const min = Math.max(0, Math.round((toMs - fromMs) / 60_000));
  if (min < 1) return "menos de 1 min";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}
