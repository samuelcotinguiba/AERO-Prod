import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { MAX_ENDPOINTS_PER_SITE, UPTIME_INTERVALS, checkTarget, probe } from "@aero/connectors";
import { encryptSecret, loadMasterKeys, secretContext, type Envelope } from "@aero/crypto";
import type { Permission } from "@aero/permissions";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { forget, memo } from "../memo";
import { accessFor } from "./me";

const UPTIME_TTL_MS = 15_000;

const { sites, integrations, resources, siteResources, activityLog } = schema;

const HTTP_KIND = "http.endpoint";
const allowPrivate = () => process.env.UPTIME_ALLOW_PRIVATE === "1" || process.env.NODE_ENV !== "production";
let masterKeys: Buffer[] | null = null;
/** [current, previous?]: encrypt with the first, open with either (see @aero/crypto rotation). */
const keys = () => (masterKeys ??= loadMasterKeys());

interface EndpointMeta {
  url: string;
  intervalSec: number;
  expectStatus: number;
  timeoutMs: number;
  slowMs: number;
  headers?: Envelope | null;
  headerNames?: string[];
  failStreak?: number;
  lastLatencyMs?: number;
  lastHttpStatus?: number | null;
  lastError?: string | null;
}

const headerName = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,64}$/, "cabeçalho inválido");
const config = z
  .object({
    name: z.string().trim().min(1, "Dê um nome ao endereço.").max(60, "Nome muito longo (até 60 caracteres)."),
    url: z.string().trim().url("Endereço inválido. Use algo como https://seusite.com.br").max(2000),
    intervalSec: z.number().refine((v): v is 30 | 60 | 300 => (UPTIME_INTERVALS as readonly number[]).includes(v), "Escolha checar a cada 30 s, 1 min ou 5 min."),
    expectStatus: z.number().int().min(100, "Status HTTP entre 100 e 599.").max(599, "Status HTTP entre 100 e 599."),
    timeoutMs: z.number().int().min(1000, "Tempo máximo entre 1 e 30 s.").max(30_000, "Tempo máximo entre 1 e 30 s."),
    slowMs: z.number().int().min(100, "Limite de lentidão a partir de 100 ms.").max(30_000),
    headers: z
      .array(z.object({ name: headerName, value: z.string().max(4000) }))
      .max(5)
      .optional(),
  })
  .refine((c) => c.slowMs < c.timeoutMs, { message: "O limite de lentidão precisa ser menor que o tempo máximo.", path: ["slowMs"] });

/**
 * Uptime numbers for many endpoints at once: 24 h and 30 d availability, p95 and an hourly latency line.
 * 24 h figures read raw samples (kept 7 days); 30 d reads the hourly rollups (kept 90 days).
 */
export async function uptimeStats(db: Db, ids: string[]) {
  if (!ids.length)
    return new Map<string, { uptime24h: number | null; uptime30d: number | null; p95: number | null; checks24h: number; spark: { t: string; latency: number | null; up: number | null }[] }>();
  const arr = sql`${`{${ids.join(",")}}`}::uuid[]`;
  // The three reads are independent: run them together.
  const [dayRows, monthRows, hourRows] = await Promise.all([
    db.execute(sql`
      select resource_id as id,
             avg(value) filter (where name = 'http.up') as up,
             percentile_cont(0.95) within group (order by value) filter (where name = 'http.latency_ms') as p95,
             count(*) filter (where name = 'http.up')::int as n
      from metrics where resource_id = any(${arr}) and ts > now() - interval '24 hours' group by resource_id`),
    db.execute(sql`
      select resource_id as id, sum(avg * samples) / nullif(sum(samples), 0) as up from metrics_hourly
      where resource_id = any(${arr}) and name = 'http.up' and bucket > now() - interval '30 days' group by resource_id`),
    db.execute(sql`
      select resource_id as id, date_trunc('hour', ts) as t,
             avg(value) filter (where name = 'http.latency_ms') as latency,
             avg(value) filter (where name = 'http.up') as up
      from metrics where resource_id = any(${arr}) and ts > now() - interval '24 hours'
      group by 1, 2 order by 2`),
  ]);
  const day = dayRows as unknown as { id: string; up: number | null; p95: number | null; n: number }[];
  const month = monthRows as unknown as { id: string; up: number | null }[];
  const hours = hourRows as unknown as { id: string; t: Date | string; latency: number | null; up: number | null }[];
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(Number(v) * 10_000) / 100);
  return new Map(
    ids.map((id) => {
      const d = day.find((r) => r.id === id);
      const m = month.find((r) => r.id === id);
      return [
        id,
        {
          uptime24h: pct(d?.up),
          uptime30d: pct(m?.up),
          p95: d?.p95 === null || d?.p95 === undefined ? null : Math.round(Number(d.p95)),
          checks24h: d?.n ?? 0,
          spark: hours.filter((h) => h.id === id).map((h) => ({ t: new Date(h.t).toISOString(), latency: h.latency === null ? null : Math.round(Number(h.latency)), up: pct(h.up) })),
        },
      ] as const;
    }),
  );
}

export function registerUptimeRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  async function guard(request: FastifyRequest<{ Params: { siteId: string } }>, reply: FastifyReply, perm: Permission) {
    const u = await requireUser(request, reply);
    if (!u) return null;
    const access = (await accessFor(db, u.id)).find((a) => a.siteId === request.params.siteId);
    if (!access?.permissions.includes(perm)) {
      reply.status(access ? 403 : 404).send({ error: access ? "FORBIDDEN" : "NOT_FOUND" });
      return null;
    }
    return { user: u, access, organizationId: access.organizationId };
  }

  const siteEndpoints = (siteId: string) =>
    db
      .select({ r: resources })
      .from(resources)
      .innerJoin(siteResources, eq(siteResources.resourceId, resources.id))
      .where(and(eq(siteResources.siteId, siteId), eq(resources.kind, HTTP_KIND)))
      .then((rows) => rows.map((x) => x.r));

  async function view(rows: (typeof resources.$inferSelect)[], withNumbers: boolean) {
    const stats = withNumbers
      ? await uptimeStats(
          db,
          rows.map((r) => r.id),
        )
      : new Map();
    return rows
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .map((r) => {
        const m = r.meta as EndpointMeta;
        return {
          id: r.id,
          name: r.name,
          url: m.url,
          intervalSec: m.intervalSec,
          expectStatus: m.expectStatus,
          timeoutMs: m.timeoutMs,
          slowMs: m.slowMs,
          headerNames: m.headerNames ?? [],
          status: r.status,
          lastCheckAt: r.lastCheckAt,
          lastLatencyMs: withNumbers ? (m.lastLatencyMs ?? null) : null,
          lastHttpStatus: m.lastHttpStatus ?? null,
          lastError: m.lastError ?? null,
          ...(withNumbers ? stats.get(r.id) : { uptime24h: null, uptime30d: null, p95: null, checks24h: 0, spark: [] }),
        };
      });
  }

  async function log(g: NonNullable<Awaited<ReturnType<typeof guard>>>, action: string, targetId: string, meta?: unknown) {
    forget("uptime:"); // every endpoint change is logged here: the overview shows it at once
    await db.insert(activityLog).values({ organizationId: g.organizationId, siteId: g.access.siteId, actorId: g.user.id, action, targetType: "integration", targetId, meta });
  }

  async function validTarget(url: string, reply: FastifyReply) {
    const t = await checkTarget(url, { allowPrivate: allowPrivate() });
    if (!t.ok) reply.status(400).send({ error: "BAD_TARGET", message: t.error });
    return t.ok;
  }

  const sealHeaders = (orgId: string, h: { name: string; value: string }[]) =>
    h.length ? encryptSecret(keys()[0]!, Object.fromEntries(h.map((x) => [x.name.toLowerCase(), x.value])), secretContext.uptimeHeaders(orgId)) : null;

  /* ───────────── per site ───────────── */
  app.get<{ Params: { siteId: string } }>("/api/sites/:siteId/uptime", async (request, reply) => {
    const g = await guard(request, reply, "site.view");
    if (!g) return;
    return {
      canManage: g.access.permissions.includes("integrations.manage"),
      allowPrivate: allowPrivate(),
      endpoints: await view(await siteEndpoints(g.access.siteId), g.access.permissions.includes("metrics.view")),
    };
  });

  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/uptime", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const body = config.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: body.error.issues[0]?.message, issues: body.error.issues });
    if (!(await validTarget(body.data.url, reply))) return;
    if ((await siteEndpoints(g.access.siteId)).length >= MAX_ENDPOINTS_PER_SITE)
      return reply.status(409).send({ error: "LIMIT", message: `Cada site monitora até ${MAX_ENDPOINTS_PER_SITE} endereços.` });

    // One "Uptime HTTP" integration per organization; each endpoint is a resource linked to the site.
    let [integration] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.organizationId, g.organizationId), eq(integrations.provider, "http")));
    if (!integration)
      [integration] = await db
        .insert(integrations)
        .values({
          organizationId: g.organizationId,
          provider: "http",
          name: "Uptime HTTP",
          credentials: encryptSecret(keys()[0]!, {}, secretContext.integration(g.organizationId, "http")),
          pollIntervalSec: 60,
        })
        .returning();

    const { name, headers = [], ...cfg } = body.data;
    const meta: EndpointMeta = { ...cfg, headers: sealHeaders(g.organizationId, headers), headerNames: headers.map((h) => h.name), failStreak: 0 };
    const [r] = await db
      .insert(resources)
      .values({ organizationId: g.organizationId, integrationId: integration!.id, externalId: randomUUID(), kind: HTTP_KIND, name, status: "unknown", meta })
      .returning();
    await db.insert(siteResources).values({ siteId: g.access.siteId, resourceId: r!.id });
    await log(g, "uptime.endpoint_added", r!.id, { name, url: cfg.url });
    return reply.status(201).send((await view([r!], true))[0]);
  });

  app.patch<{ Params: { siteId: string; id: string } }>("/api/sites/:siteId/uptime/:id", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const current = (await siteEndpoints(g.access.siteId)).find((r) => r.id === request.params.id);
    if (!current) return reply.status(404).send({ error: "NOT_FOUND" });
    const body = config.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: body.error.issues[0]?.message, issues: body.error.issues });
    if (!(await validTarget(body.data.url, reply))) return;
    const old = current.meta as EndpointMeta;
    const { name, headers, ...cfg } = body.data;
    // headers omitted = keep the saved ones (we never send the values back to the browser).
    const meta: EndpointMeta = { ...old, ...cfg, ...(headers ? { headers: sealHeaders(g.organizationId, headers), headerNames: headers.map((h) => h.name) } : {}) };
    const urlChanged = old.url !== cfg.url;
    const [r] = await db
      .update(resources)
      .set({
        name,
        meta: urlChanged ? { ...meta, failStreak: 0, lastLatencyMs: undefined, lastHttpStatus: null, lastError: null } : meta,
        ...(urlChanged ? { status: "unknown", lastCheckAt: null } : {}),
      })
      .where(eq(resources.id, current.id))
      .returning();
    await log(g, "uptime.endpoint_updated", current.id, { name });
    return (await view([r!], true))[0];
  });

  app.delete<{ Params: { siteId: string; id: string } }>("/api/sites/:siteId/uptime/:id", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const current = (await siteEndpoints(g.access.siteId)).find((r) => r.id === request.params.id);
    if (!current) return reply.status(404).send({ error: "NOT_FOUND" });
    await db.delete(resources).where(eq(resources.id, current.id)); // metrics go with it (cascade)
    await log(g, "uptime.endpoint_removed", current.id, { name: current.name });
    return reply.status(204).send();
  });

  /** "Testar" in the form: one probe now, nothing saved. */
  app.post<{ Params: { siteId: string } }>("/api/sites/:siteId/uptime/test", async (request, reply) => {
    const g = await guard(request, reply, "integrations.manage");
    if (!g) return;
    const body = config.safeParse({ name: "teste", ...(request.body as object) });
    if (!body.success) return reply.status(400).send({ error: "INVALID", message: body.error.issues[0]?.message });
    if (!(await validTarget(body.data.url, reply))) return;
    const headers = body.data.headers?.length ? Object.fromEntries(body.data.headers.map((h) => [h.name, h.value])) : undefined;
    return probe(body.data.url, { ...body.data, headers });
  });

  /* ───────────── overview: every site I can see ───────────── */
  app.get("/api/me/uptime", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const visible = (await accessFor(db, u.id)).filter((a) => a.permissions.includes("metrics.view"));
    if (!visible.length) return { sites: [] };
    const siteIds = visible.map((s) => s.siteId).sort();
    // Same sites = same answer for a few seconds (checks run every 30 s at most).
    return memo(`uptime:${siteIds.join(",")}`, UPTIME_TTL_MS, async () => {
      const links = await db
        .select({ siteId: siteResources.siteId, r: resources })
        .from(siteResources)
        .innerJoin(resources, eq(resources.id, siteResources.resourceId))
        .where(and(inArray(siteResources.siteId, siteIds), eq(resources.kind, HTTP_KIND)));
      const all = await view(
        links.map((l) => l.r),
        true,
      );
      return {
        sites: visible.map((s) => ({ siteId: s.siteId, endpoints: all.filter((e) => links.some((l) => l.siteId === s.siteId && l.r.id === e.id)) })).filter((s) => s.endpoints.length),
      };
    });
  });
}
