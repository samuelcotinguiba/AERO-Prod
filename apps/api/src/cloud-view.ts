/**
 * How cloud resources and their metrics read on screen: one short line per resource
 * ("CPU 42% · 7 conexões") and one card per provider and site for the overview.
 * Pure functions (tested) + two grouped reads from the metrics table.
 */
import { sql } from "drizzle-orm";
import type { Db } from "@aero/db";
import { STATUS_RANK as RANK, worstOf, type HealthStatus } from "@aero/connectors";
import { bytesPt } from "@aero/connectors/cloud";

export interface MetricStat {
  total: number;
  avg: number;
  last: number;
}
/** resourceId → metric name → stats over the last 24 h. */
export type StatsMap = Map<string, Map<string, MetricStat>>;

const uuidArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

export async function resourceStats(db: Db, ids: string[]): Promise<StatsMap> {
  const out: StatsMap = new Map();
  if (!ids.length) return out;
  const rows = (await db.execute(sql`
    select resource_id as id, name, sum(value) as total, avg(value) as avg, (array_agg(value order by ts desc))[1] as last
    from metrics where resource_id = any(${uuidArray(ids)}) and ts > now() - interval '24 hours'
    group by 1, 2`)) as unknown as {
    id: string;
    name: string;
    total: number;
    avg: number;
    last: number;
  }[];
  for (const r of rows) {
    const m = out.get(r.id) ?? new Map<string, MetricStat>();
    m.set(r.name, {
      total: Number(r.total),
      avg: Number(r.avg),
      last: Number(r.last),
    });
    out.set(r.id, m);
  }
  return out;
}

/** resourceId → metric name → 24 hourly buckets (oldest first; null = no sample). */
export type HourlyMap = Map<string, Map<string, { sum: (number | null)[]; avg: (number | null)[] }>>;

export async function resourceHourly(db: Db, ids: string[], names: string[], now = new Date()): Promise<HourlyMap> {
  const out: HourlyMap = new Map();
  if (!ids.length || !names.length) return out;
  const rows = (await db.execute(sql`
    select resource_id as id, name, date_trunc('hour', ts) as t, sum(value) as sum, avg(value) as avg
    from metrics where resource_id = any(${uuidArray(ids)}) and name = any(${`{${names.join(",")}}`}::text[]) and ts > now() - interval '24 hours'
    group by 1, 2, 3`)) as unknown as {
    id: string;
    name: string;
    t: Date | string;
    sum: number;
    avg: number;
  }[];
  const lastHour = Math.floor(now.getTime() / 3600_000);
  for (const r of rows) {
    const idx = 23 - (lastHour - Math.floor(new Date(r.t).getTime() / 3600_000));
    if (idx < 0 || idx > 23) continue;
    const byName = out.get(r.id) ?? new Map();
    const series = byName.get(r.name) ?? {
      sum: Array<number | null>(24).fill(null),
      avg: Array<number | null>(24).fill(null),
    };
    series.sum[idx] = Number(r.sum);
    series.avg[idx] = Number(r.avg);
    byName.set(r.name, series);
    out.set(r.id, byName);
  }
  return out;
}

/* ───────────── text ───────────── */

export function compact(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  if (n >= 1e3) return `${(n / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return Math.round(n).toLocaleString("pt-BR");
}

const KIND_PT: Record<string, string> = {
  "ec2.instance": "EC2",
  "rds.instance": "RDS",
  "lambda.function": "Lambda",
  "elb.alb": "ALB",
  "elb.nlb": "NLB",
  "http.endpoint": "endereço HTTP",
  "cloudflare.zone": "zona",
  "cloudflare.r2_bucket": "bucket R2",
  "supabase.project": "projeto",
  "render.web_service": "web service",
  "render.static_site": "site estático",
  "render.private_service": "serviço privado",
  "render.background_worker": "worker",
  "render.cron_job": "cron job",
  "oci.instance": "instância",
  "oci.boot_volume": "boot volume",
  "oci.volume": "volume",
  "oci.bucket": "bucket",
  "oci.free_tier": "Always Free",
  "azure.vm": "VM",
  "azure.webapp": "app web",
  "azure.function": "função",
  "atlas.cluster": "cluster",
};
export const kindLabel = (kind: string) => KIND_PT[kind] ?? kind;

interface ResourceLike {
  kind: string;
  name: string;
  status: HealthStatus;
  meta: unknown;
}

const DEPLOY_PT: Record<string, string> = {
  live: "no ar",
  build_failed: "build falhou",
  update_failed: "atualização falhou",
  pre_deploy_failed: "pre-deploy falhou",
  canceled: "cancelado",
  deactivated: "substituído",
  created: "na fila",
  queued: "na fila",
  build_in_progress: "build em andamento",
  update_in_progress: "subindo",
  pre_deploy_in_progress: "pre-deploy em andamento",
};

/** Render: the problem first; else the last deploy and, with metrics.view, requests; free plan noted. */
function renderLine(meta: Record<string, unknown>, stats: Map<string, MetricStat> | undefined, withNumbers: boolean): string {
  if (typeof meta.lastError === "string" && meta.lastError) return meta.lastError;
  const parts: string[] = [];
  const d = meta.deploy as { status?: string } | undefined;
  if (d?.status) parts.push(`deploy ${DEPLOY_PT[d.status] ?? d.status}`);
  const req = stats?.get("render.requests")?.total;
  if (withNumbers && req) parts.push(`${compact(req)} req/24 h`);
  if (meta.free) parts.push("plano free (dorme sem acesso)");
  return parts.join(" · ");
}

/** "A1 · 2 OCPU · 12 GB" from an OCI instance's meta. */
function ociShape(meta: Record<string, unknown>): string {
  const shape = String(meta.shape ?? "").replace(/^VM\.Standard\./, "");
  const parts = [shape, typeof meta.ocpus === "number" ? `${meta.ocpus} OCPU` : null, typeof meta.memoryGb === "number" ? `${meta.memoryGb} GB` : null].filter(Boolean);
  return parts.join(" · ");
}

const num1 = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const FREE_SHORT: Record<string, string> = { a1Ocpus: "A1", a1MemoryGb: "memória", microVms: "Micro", volumeGb: "discos", backups: "backups", objectGb: "Object Storage" };

/**
 * OCI disks, buckets and the Always Free summary: sizes are configuration, not metrics, so they show
 * to everyone who sees the resource. Null for other kinds.
 */
function ociStorageLine(kind: string, meta: Record<string, unknown>): string | null {
  if (kind === "oci.volume" || kind === "oci.boot_volume") return [typeof meta.sizeGb === "number" ? `${meta.sizeGb} GB` : null, meta.compartment ? `compartimento ${meta.compartment}` : null].filter(Boolean).join(" · ");
  if (kind === "oci.bucket") {
    if (typeof meta.note === "string") return meta.note;
    const parts = [typeof meta.sizeBytes === "number" ? bytesPt(meta.sizeBytes) : null, typeof meta.objects === "number" ? `${meta.objects.toLocaleString("pt-BR")} ${meta.objects === 1 ? "objeto" : "objetos"}` : null, "privado"].filter(Boolean);
    return parts.join(" · ");
  }
  if (kind === "oci.free_tier") {
    if (typeof meta.note === "string") return meta.note;
    const items = (Array.isArray(meta.items) ? meta.items : []) as { key: string; used: number; limit: number; unit: string }[];
    return items.map((i) => `${FREE_SHORT[i.key] ?? i.key} ${num1(i.used)}/${num1(i.limit)}${i.unit === "GB" ? " GB" : ""}`).join(" · ");
  }
  return null;
}

/** "M10 · MongoDB 8.0.4". */
const atlasSize = (meta: Record<string, unknown>) => [meta.type, meta.version ? `MongoDB ${meta.version}` : null].filter(Boolean).join(" · ");

/** One line under the resource name. Without metrics.view, only the state. */
export function resourceDetail(r: ResourceLike, stats: Map<string, MetricStat> | undefined, withNumbers: boolean): string {
  const meta = (r.meta ?? {}) as Record<string, unknown>;
  if (meta.missingSince) return "não encontrado no provedor (removido?)";
  if (r.status === "sleeping") {
    if (r.kind === "supabase.project") return "pausado · plano free pausa após 7 dias sem uso";
    if (r.kind === "cloudflare.zone") return "Cloudflare pausada nesta zona";
    if (r.kind.startsWith("render.")) return meta.asleep ? "dormindo · plano free, acorda no próximo acesso" : "suspenso por você no Render";
    if (r.kind === "azure.vm" && meta.billedWhileStopped) return "parada, mas o Azure continua cobrando: use Parar no portal para desalocar";
    if (r.kind === "atlas.cluster") return meta.free ? "pausado · o Atlas pausa cluster grátis após 30 dias sem conexão" : "pausado no Atlas";
    return "parado";
  }
  if (r.kind === "supabase.project" && Array.isArray(meta.unhealthy) && meta.unhealthy.length) return `${(meta.unhealthy as string[]).join(", ")} com problema`;
  if (r.kind === "cloudflare.zone" && meta.state === "pending") return "aguardando apontar os nameservers";
  if (r.kind.startsWith("render.")) return renderLine(meta, stats, withNumbers);
  if ((r.kind.startsWith("azure.") || r.kind === "atlas.cluster") && typeof meta.lastError === "string" && meta.lastError) return meta.lastError;
  const oci = ociStorageLine(r.kind, meta);
  if (oci !== null) return oci;
  if (!withNumbers || !stats) {
    if (r.kind === "atlas.cluster") return atlasSize(meta);
    if (r.kind === "azure.webapp" || r.kind === "azure.function") return String(meta.plan ?? "");
    if (r.kind === "ec2.instance" || r.kind === "rds.instance" || r.kind === "azure.vm") return String(meta.type ?? meta.class ?? meta.engine ?? "");
    if (r.kind === "oci.instance") return ociShape(meta);
    if (r.kind === "lambda.function") return String(meta.runtime ?? "");
    if (r.kind === "cloudflare.r2_bucket") return "bucket R2";
    if (r.kind === "http.endpoint") return typeof meta.lastError === "string" && meta.lastError ? String(meta.lastError) : "";
    return "";
  }
  const get = (n: string) => stats.get(n);
  const parts: string[] = [];
  switch (r.kind) {
    case "ec2.instance":
    case "rds.instance": {
      const cpu = get("cpu.percent");
      if (cpu) parts.push(`CPU ${Math.round(cpu.last)}%`);
      const conns = get("db.connections");
      if (conns) parts.push(`${Math.round(conns.last)} conexões`);
      break;
    }
    case "oci.instance": {
      const cpu = get("cpu.percent");
      const mem = get("mem.percent");
      if (cpu) parts.push(`CPU ${Math.round(cpu.last)}%`);
      if (mem) parts.push(`memória ${Math.round(mem.last)}%`);
      if (!parts.length) parts.push(ociShape(meta) || "sem métricas (instale o Oracle Cloud Agent)");
      // Always Free: Oracle may reclaim an instance idle for 7 days (CPU p95, network and, on A1, memory under 20%).
      if (meta.alwaysFreeShape && cpu && cpu.avg < 20 && (!mem || mem.avg < 20)) parts.push("ociosa em 24 h: a Oracle pode recuperar máquina grátis parada 7 dias");
      break;
    }
    case "azure.vm": {
      const cpu = get("cpu.percent");
      const mem = get("mem.percent");
      if (cpu) parts.push(`CPU ${Math.round(cpu.last)}%`);
      if (mem) parts.push(`memória ${Math.round(mem.last)}%`);
      if (!parts.length) parts.push(String(meta.type ?? ""));
      break;
    }
    case "atlas.cluster": {
      const conns = get("db.connections");
      const ops = get("db.ops_per_sec");
      const cpu = get("cpu.percent");
      if (cpu) parts.push(`CPU ${Math.round(cpu.last)}%`);
      if (conns) parts.push(`${Math.round(conns.last)} conexões`);
      if (ops) parts.push(`${num1(ops.last)} op/s`);
      if (meta.quiet) parts.push("sem conexões recentes");
      if (!parts.length) parts.push(atlasSize(meta));
      break;
    }
    case "lambda.function": {
      parts.push(`${compact(get("lambda.invocations")?.total ?? 0)} execuções/24 h`);
      const errs = get("lambda.errors")?.total ?? 0;
      if (errs) parts.push(`${compact(errs)} erros`);
      break;
    }
    case "azure.webapp":
    case "azure.function":
    case "elb.alb": {
      parts.push(`${compact(get("http.requests")?.total ?? 0)} req/24 h`);
      const e5 = get("http.5xx")?.total ?? 0;
      if (e5) parts.push(`${compact(e5)} erros 5xx`);
      break;
    }
    case "cloudflare.zone": {
      const req = get("cf.requests")?.total ?? 0;
      parts.push(`${compact(req)} req/24 h`);
      const cached = get("cf.cached_requests")?.total ?? 0;
      if (req > 0) parts.push(`cache ${Math.round((cached / req) * 100)}%`);
      const e5 = get("cf.errors_5xx")?.total ?? 0;
      if (e5) parts.push(`${compact(e5)} erros 5xx`);
      break;
    }
    case "http.endpoint": {
      // Availability over 24 h (share of checks answered) + the latest answer.
      const up = get("http.up");
      if (up) parts.push(`${(Math.floor(up.avg * 1000) / 10).toLocaleString("pt-BR")}% no ar em 24 h`);
      if (typeof meta.lastError === "string" && meta.lastError) parts.push(meta.lastError);
      else if (typeof meta.lastLatencyMs === "number") parts.push(`${meta.lastLatencyMs} ms`);
      break;
    }
    case "cloudflare.r2_bucket": {
      // Size comes from the latest snapshot (meta), so it shows even between hourly samples.
      if (typeof meta.sizeBytes === "number") parts.push(bytesPt(meta.sizeBytes));
      if (typeof meta.objects === "number") parts.push(`${compact(meta.objects)} ${meta.objects === 1 ? "objeto" : "objetos"}`);
      const ops = (get("r2.class_a")?.total ?? 0) + (get("r2.class_b")?.total ?? 0);
      if (ops) parts.push(`${compact(ops)} operações/24 h`);
      if (!parts.length) parts.push("bucket R2");
      break;
    }
    case "supabase.project": {
      const req = get("supabase.requests");
      if (req) parts.push(`${compact(req.total)} req/24 h`);
      break;
    }
  }
  return parts.join(" · ");
}

/** "1 dormindo (plano free) · 1 suspenso por você, sem alerta". */
function renderSleepNote(sleeping: ResourceLike[]): string {
  const asleep = sleeping.filter((r) => ((r.meta ?? {}) as { asleep?: boolean }).asleep).length;
  const paused = sleeping.length - asleep;
  const parts = [asleep ? `${asleep} dormindo (plano free)` : null, paused ? `${paused} suspenso${paused > 1 ? "s" : ""} por você` : null].filter(Boolean);
  return `${parts.join(" · ")}, sem alerta`;
}

/* ───────────── overview card ───────────── */

/** The metric that draws each provider's sparkline, and whether it adds up (counter) or averages (gauge). */
export const SPARK_METRIC: Record<string, { names: string[]; mode: "sum" | "avg" }> = {
  aws: { names: ["cpu.percent"], mode: "avg" },
  cloudflare: { names: ["cf.requests"], mode: "sum" },
  supabase: { names: ["supabase.requests"], mode: "sum" },
  render: { names: ["render.requests"], mode: "sum" },
  oracle: { names: ["cpu.percent"], mode: "avg" },
  azure: { names: ["cpu.percent"], mode: "avg" },
  "mongodb-atlas": { names: ["db.connections"], mode: "avg" },
};
export const SPARK_FALLBACK: Record<string, { names: string[]; mode: "sum" | "avg" }> = {
  aws: { names: ["lambda.invocations", "http.requests"], mode: "sum" },
  azure: { names: ["http.requests"], mode: "sum" },
  // Only R2 buckets (no zones): draw their operations.
  cloudflare: { names: ["r2.class_a", "r2.class_b"], mode: "sum" },
};

/** 24 points for the card: counters add up across resources, gauges average; gaps carry/zero. */
export function sparkline(provider: string, ids: string[], hourly: HourlyMap): number[] {
  const pick = (spec: { names: string[]; mode: "sum" | "avg" } | undefined) => {
    if (!spec) return null;
    const cols: (number | null)[][] = [];
    for (const id of ids)
      for (const n of spec.names) {
        const s = hourly.get(id)?.get(n);
        if (s) cols.push(spec.mode === "sum" ? s.sum : s.avg);
      }
    if (!cols.length) return null;
    const pts: number[] = [];
    for (let h = 0; h < 24; h++) {
      const vals = cols.map((c) => c[h]).filter((v): v is number => v !== null);
      if (spec.mode === "sum") pts.push(vals.reduce((a, v) => a + v, 0));
      else pts.push(vals.length ? vals.reduce((a, v) => a + v, 0) / vals.length : (pts[h - 1] ?? 0));
    }
    return pts.some((v) => v > 0) ? pts.map((v) => Math.round(v * 10) / 10) : null;
  };
  return pick(SPARK_METRIC[provider]) ?? pick(SPARK_FALLBACK[provider]) ?? [0, 0];
}

export interface CardInput {
  provider: string;
  integrationStatus: HealthStatus;
  lastError: string | null;
  /** The whole last sync failed (vs. partial warnings). */
  failing: boolean;
  lastSyncAt: Date | null;
  resources: (ResourceLike & { id: string; region: string | null })[];
  stats: StatsMap;
  withNumbers: boolean;
}

/** Headline, status and region text for one provider card in one site. */
export function providerCard(c: CardInput): {
  status: HealthStatus;
  headline: string;
  issues: number;
  region: string;
  note?: string;
} {
  const live = c.resources.filter((r) => !(r.meta as { missingSince?: string } | null)?.missingSince);
  const regions = [...new Set(live.map((r) => r.region).filter((x): x is string => !!x))];
  const region = c.provider === "cloudflare" ? "global" : regions.length > 2 ? `${regions.length} regiões` : regions.join(", ") || "—";

  // Credentials refused or provider unreachable: the reason is the headline.
  if (c.failing && c.lastError) return { status: "down", headline: c.lastError, issues: 1, region };
  if (!c.lastSyncAt)
    return {
      status: "unknown",
      headline: "primeira coleta em andamento…",
      issues: 0,
      region,
    };

  // Partial problems (one permission missing) ride along as the note, so they don't go unseen.
  const warning = c.lastError && !c.failing ? `aviso: ${c.lastError.split(" · ")[0]}` : undefined;
  const problems = live.filter((r) => r.status === "down" || r.status === "degraded");
  const status = worstOf(live.map((r) => r.status));
  if (problems.length) {
    const p = problems.sort((a, b) => RANK[b.status] - RANK[a.status])[0]!;
    const detail = resourceDetail(p, c.stats.get(p.id), c.withNumbers);
    return {
      status,
      headline: `${p.name} · ${detail || (p.status === "down" ? "fora do ar" : "com problemas")}`,
      issues: problems.length,
      region,
      note: warning,
    };
  }
  const sleeping = live.filter((r) => r.status === "sleeping");
  const counts = new Map<string, number>();
  for (const r of live) counts.set(kindLabel(r.kind), (counts.get(kindLabel(r.kind)) ?? 0) + 1);
  const sum = (name: string) => live.reduce((a, r) => a + (c.stats.get(r.id)?.get(name)?.total ?? 0), 0);

  let headline: string;
  if (c.provider === "cloudflare") {
    const zones = live.filter((r) => r.kind === "cloudflare.zone").length;
    const buckets = live.filter((r) => r.kind === "cloudflare.r2_bucket");
    const bytes = buckets.reduce((a, r) => a + (((r.meta ?? {}) as { sizeBytes?: number }).sizeBytes ?? 0), 0);
    headline = [
      zones || !buckets.length ? `${zones} ${zones === 1 ? "zona" : "zonas"}${c.withNumbers ? ` · ${compact(sum("cf.requests"))} req/24 h` : ""}` : null,
      buckets.length ? `${buckets.length} ${buckets.length === 1 ? "bucket R2" : "buckets R2"}${c.withNumbers && bytes ? ` · ${bytesPt(bytes)}` : ""}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  } else if (c.provider === "render") {
    const n = live.length;
    headline = `${n} ${n === 1 ? "serviço" : "serviços"}${c.withNumbers && sum("render.requests") ? ` · ${compact(sum("render.requests"))} req/24 h` : ""}`;
  } else if (c.provider === "supabase") {
    const n = live.length;
    headline = `${n} ${n === 1 ? "projeto" : "projetos"}${c.withNumbers && sum("supabase.requests") ? ` · ${compact(sum("supabase.requests"))} req/24 h` : ""}`;
  } else {
    headline = [...counts.entries()].map(([k, n]) => `${n} ${k}`).join(" · ") || "nenhum recurso";
  }
  const note =
    warning ??
    (sleeping.length
      ? c.provider === "supabase"
        ? `${sleeping.length} pausado${sleeping.length > 1 ? "s" : ""} · plano free, sem alerta`
        : c.provider === "render"
          ? renderSleepNote(sleeping)
          : `${sleeping.length} parado${sleeping.length > 1 ? "s" : ""} de propósito, sem alerta`
      : undefined);
  return { status, headline, issues: 0, region, note };
}
