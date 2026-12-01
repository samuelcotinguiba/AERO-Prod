/**
 * Quick health report of the database in DATABASE_URL — never prints the URL or any row content.
 *   npm run db:status
 */
import postgres from "postgres";
import { isLocalDatabase, sslOptions } from "./index";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL não definida");
let t0 = performance.now();
const sql = postgres(url, { max: 1, onnotice: () => {}, ...sslOptions(url) });
await sql`select 1`;
const connectMs = Math.round(performance.now() - t0);
const rtts: number[] = [];
for (let i = 0; i < 7; i++) {
  t0 = performance.now();
  await sql`select 1`;
  rtts.push(performance.now() - t0);
}
rtts.sort((a, b) => a - b);
const rtt = Math.round(rtts[3]!);
const one = async <T>(q: Promise<T[]>) => (await q)[0]!;

const v = await one(sql<{ v: string }[]>`select current_setting('server_version') as v`);
const ts = (await sql`select 1 from pg_extension where extname = 'timescaledb'`).length > 0;
const supa = (await sql`select 1 from pg_roles where rolname = 'anon'`).length > 0;
const tables = await sql<
  { t: string; rls: boolean }[]
>`select c.relname as t, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p')`;
const mig = await one(sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`);
const count = async (t: string) => (await one(sql<{ n: number }[]>`select count(*)::int as n from ${sql(t)}`)).n;
const size = await one(sql<{ s: string }[]>`select pg_size_pretty(pg_database_size(current_database())) as s`);
const conns = await one(sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database()`);

console.log(`banco: ${isLocalDatabase(url) ? "local" : supa ? "Supabase" : "remoto"} · Postgres ${v.v} · TimescaleDB ${ts ? "sim" : "não (retenção feita pelo worker)"}`);
console.log(`latência: ${rtt} ms por consulta (ida e volta) · ${connectMs} ms para abrir a conexão${rtt > 40 ? " → alto: cada tela que faz várias consultas em sequência soma esse tempo" : ""}`);
console.log(`migrações aplicadas: ${mig.n} · tabelas: ${tables.length} · tamanho: ${size.s} · conexões abertas: ${conns.n}`);
if (supa) {
  const open = tables.filter((t) => !t.rls).map((t) => t.t);
  const grants = await one(sql<{ n: number }[]>`select count(*)::int as n from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon','authenticated')`);
  console.log(
    open.length || grants.n
      ? `✗ API pública do Supabase NÃO está trancada (sem RLS: ${open.join(", ") || "—"}; permissões: ${grants.n}) → rode npm run db:migrate`
      : "✓ API pública do Supabase trancada: RLS em todas as tabelas, nenhuma permissão para anon/authenticated",
  );
}
console.log(
  `contas: ${await count("user")} · sites: ${await count("sites")} · integrações: ${await count("integrations")} · métricas brutas: ${await count("metrics")} · resumos por hora: ${await count("metrics_hourly")}`,
);
// Who has an account here (only with --contas): e-mail, when, whether it's from the test seed.
if (process.argv.includes("--contas")) {
  const users = await sql<{ email: string; created: Date; verified: boolean }[]>`select email, created_at as created, email_verified as verified from "user" order by created_at`;
  for (const u of users)
    console.log(
      `  · ${u.email} · criada em ${u.created.toLocaleString("pt-BR")} · ${u.verified ? "e-mail confirmado" : "e-mail não confirmado"}${/@(aero\.local|exemplo\.com)$/.test(u.email) ? " · de teste (seed)" : ""}`,
    );
}
// Integrations and their resources (only with --integracoes): status and last error, never credentials.
if (process.argv.includes("--integracoes")) {
  const ints = await sql<
    { id: string; provider: string; name: string; status: string; last_sync: Date | null; last_error: string | null; warnings: unknown; note: string | null; note_at: string | null }[]
  >`select id, provider, name, status, last_sync_at as last_sync, last_error, meta->'warnings' as warnings, meta->>'metricsNote' as note, meta->>'metricsNoteAt' as note_at from integrations order by created_at`;
  const res = await sql<
    { integration_id: string; kind: string; name: string; status: string; meta: Record<string, unknown> | null; last_check: Date | null }[]
  >`select integration_id, kind, name, status, meta, last_check_at as last_check from resources order by kind, name`;
  for (const i of ints) {
    console.log(`\n■ ${i.provider} · ${i.name} · ${i.status} · última coleta ${i.last_sync?.toLocaleString("pt-BR") ?? "nunca"}${i.last_error ? `\n  erro: ${i.last_error}` : ""}`);
    if (Array.isArray(i.warnings) && i.warnings.length) console.log(`  avisos: ${i.warnings.join(" | ")}`);
    if (i.note) console.log(`  métricas (${i.note_at ? new Date(i.note_at).toLocaleString("pt-BR") : "?"}): ${i.note}`);
    for (const r of res.filter((x) => x.integration_id === i.id)) {
      const m = r.meta ?? {};
      const http =
        r.kind === "http.endpoint"
          ? ` · ${String(m.url ?? "")} · HTTP ${m.lastHttpStatus ?? "—"} · ${m.lastLatencyMs ?? "—"} ms · falhas seguidas ${m.failStreak ?? 0}${m.lastError ? ` · ${m.lastError}` : ""}`
          : "";
      const rest = r.kind === "supabase.project" && Array.isArray(m.restSchemas) ? ` · API REST: ${m.restSchemas.length ? `schemas ${m.restSchemas.join(", ")}` : "desligada"}${Array.isArray(m.ignored) ? " (falha ignorada)" : ""}` : "";
      const r2 = r.kind === "cloudflare.r2_bucket" ? ` · ${typeof m.sizeBytes === "number" ? `${m.sizeBytes} bytes · ${m.objects} objetos (medido ${m.sizeAt})` : "sem tamanho"}` : "";
      const rn = r.kind.startsWith("render.") ? ` · deploy ${(m.deploy as { status?: string } | undefined)?.status ?? "—"}${m.free ? " · free" : ""}${typeof m.instances === "number" ? ` · ${m.instances} instância(s)` : ""}${m.lastError ? ` · ${m.lastError}` : ""}` : "";
      const gone = m.missingSince ? ` · NÃO ENCONTRADO desde ${m.missingSince}` : "";
      const extra = gone + rn + r2 + rest + (r.kind === "supabase.project" && Array.isArray(m.unhealthy) && m.unhealthy.length ? ` · serviços com problema: ${m.unhealthy.join(", ")}${m.healthErrors ? ` (${JSON.stringify(m.healthErrors)})` : ""}` : "");
      console.log(`  · ${r.kind} · ${r.name} · ${r.status}${http}${extra}`);
    }
  }
  const [evs, first, incs] = await Promise.all([
    sql<{ ts: Date; summary: string }[]>`select ts, summary from events order by ts desc limit 15`,
    sql<{ ts: Date; summary: string }[]>`select ts, summary from events order by ts asc limit 8`,
    sql<{ at: Date; status: string; title: string; detail: string | null }[]>`select opened_at as at, status, title, detail from incidents order by opened_at desc limit 15`,
  ]);
  const line = (e: { ts: Date; summary: string }) => `  ${e.ts.toLocaleString("pt-BR")} · ${e.summary}`;
  if (evs.length) console.log(`\nprimeiros eventos:\n${first.map(line).join("\n")}\n\núltimos eventos:\n${evs.map(line).join("\n")}`);
  if (incs.length) console.log(`\nincidentes:\n${incs.map((i) => `  ${i.at.toLocaleString("pt-BR")} · ${i.status} · ${i.title}${i.detail ? ` — ${i.detail}` : ""}`).join("\n")}`);
}

// Google Agenda (only with --agenda): state, last sync and what was written; never the token.
if (process.argv.includes("--agenda")) {
  const links = await sql<{ status: string; last_error: string | null; last_sync_at: Date | null; has_cal: boolean; incidents: string; cards: string; sites: number | null; connected_at: Date }[]>`
    select status, last_error, last_sync_at, calendar_id is not null as has_cal, incidents, cards,
           case when site_ids is null then null else jsonb_array_length(site_ids) end as sites, connected_at
    from calendar_links`;
  const evs = await sql<{ source: string; final: boolean; n: number; last: Date }[]>`
    select source, final, count(*)::int as n, max(updated_at) as last from calendar_events group by 1, 2 order by 1, 2`;
  console.log(`\nGoogle Agenda: ${links.length} conexão(ões)`);
  for (const l of links)
    console.log(
      `  ${l.status} · calendário "Aero" ${l.has_cal ? "criado" : "ainda não criado"} · conectado ${l.connected_at.toLocaleString("pt-BR")} · última sincronização ${l.last_sync_at?.toLocaleString("pt-BR") ?? "ainda não"}` +
        `\n  incidentes: ${l.incidents} · cartões: ${l.cards} · sites: ${l.sites === null ? "todos" : l.sites}${l.last_error ? `\n  erro: ${l.last_error}` : ""}`,
    );
  // Cards with a due date and why each one is (or isn't) eligible: no titles, only keys.
  const cardRows = await sql<{ key: string; due: Date; kind: string; archived: boolean; mine: boolean; assignees: number; in_cal: boolean }[]>`
    select b.prefix || '-' || c.number as key, c.due_at as due, col.kind::text as kind, c.archived_at is not null as archived,
           exists (select 1 from card_assignees a join calendar_links l on l.user_id = a.user_id where a.card_id = c.id) as mine,
           (select count(*)::int from card_assignees a where a.card_id = c.id) as assignees,
           exists (select 1 from calendar_events e where e.source = 'card' and e.source_id = c.id) as in_cal
    from cards c join boards b on b.id = c.board_id join board_columns col on col.id = c.column_id
    where c.due_at is not null order by c.due_at`;
  console.log(`  cartões com prazo: ${cardRows.length}`);
  for (const c of cardRows)
    console.log(`    ${c.key} · prazo ${c.due.toLocaleDateString("pt-BR")} · coluna ${c.kind}${c.archived ? " · arquivado" : ""} · ${c.mine ? "atribuído a quem conectou" : c.assignees ? `atribuído a outra pessoa (${c.assignees})` : "sem responsável"} · ${c.in_cal ? "NA AGENDA" : "fora da agenda"}`);
  console.log(evs.length ? evs.map((e) => `  eventos ${e.source}${e.final ? " (histórico)" : ""}: ${e.n} · último ${e.last.toLocaleString("pt-BR")}`).join("\n") : "  nenhum evento escrito ainda");
}
// Metrics per provider, name and day (only with --metricas): raw vs hourly rollup, to spot gaps.
if (process.argv.includes("--metricas")) {
  const q = (table: string, col: string) => sql<{ provider: string; name: string; day: string; n: number; total: number }[]>`
    select i.provider::text as provider, m.name, to_char(date_trunc('day', m.${sql(col)} at time zone 'America/Sao_Paulo'), 'DD/MM') as day,
           count(*)::int as n, round(sum(${sql.unsafe(table === "metrics" ? "m.value" : "m.avg * m.samples")})::numeric, 1)::float as total
    from ${sql(table)} m join resources r on r.id = m.resource_id join integrations i on i.id = r.integration_id
    where m.${sql(col)} > now() - interval '8 days' and m.name in ('render.requests', 'cf.requests', 'supabase.requests', 'http.requests', 'http.latency_ms')
    group by 1, 2, 3 order by 1, 2, 3`;
  const [raw, hourly] = await Promise.all([q("metrics", "ts"), q("metrics_hourly", "bucket")]);
  const show = (rows: typeof raw) => rows.map((r) => `  ${r.provider} · ${r.name} · ${r.day}: ${r.n} linhas · soma ${r.total}`).join("\n") || "  (nada)";
  console.log(`\nmétricas brutas (8 dias):\n${show(raw)}\n\nresumos por hora (8 dias):\n${show(hourly)}`);
  const hours = await sql<{ provider: string; h: string; total: number }[]>`
    select i.provider::text as provider, to_char(m.bucket at time zone 'America/Sao_Paulo', 'DD/MM HH24"h"') as h, round(sum(m.avg * m.samples)::numeric, 1)::float as total
    from metrics_hourly m join resources r on r.id = m.resource_id join integrations i on i.id = r.integration_id
    where m.bucket > now() - interval '3 days' and m.name like '%requests' group by 1, 2, m.bucket order by m.bucket`;
  console.log(`\nhoras com requisições (3 dias):\n${hours.map((r) => `  ${r.h} · ${r.provider} · ${r.total}`).join("\n") || "  (nada)"}`);
  const syncs = await sql<{ provider: string; last: Date | null; err: string | null; cursor: Date | null; poll: number }[]>`
    select provider::text, last_sync_at as last, last_error as err, metrics_cursor as cursor, poll_interval_sec as poll from integrations where provider <> 'http' order by 1`;
  console.log(`\ncoletas:\n${syncs.map((r) => `  ${r.provider} · a cada ${r.poll / 60} min · última ${r.last?.toLocaleString("pt-BR") ?? "nunca"} · métricas até ${r.cursor?.toLocaleString("pt-BR") ?? "—"}${r.err ? ` · erro: ${r.err}` : ""}`).join("\n")}`);
}
await sql.end();
