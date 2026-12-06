/**
 * GET /api/me/report?month=YYYY-MM: the general report, every site the person can see, side by side with
 * the previous month (rules in report-view.ts). Each block follows the permissions per site, cut here:
 *  - sites table: availability and traffic need metrics.view, incidents and maintenance incidents.view,
 *    the board board.view (a missing permission is null in that cell);
 *  - traffic and performance: only sites with metrics.view;
 *  - costs: cloud accounts only through sites with costs.view; Claude spend is always the person's own;
 *  - providers and resources: site.view.
 * No IP addresses or anything about the sites' visitors: only aggregated numbers (decisão 06/12).
 */
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { schema, type Db } from "@aero/db";
import type { Auth } from "../auth";
import { LATENCY_METRIC, REQUEST_METRICS, UP_METRIC } from "../overview-view";
import { compare, costForMonth, currentMonth, incidentStats, maintenanceHours, minutesPt, monthRange, rankSites, shiftMonth, unstableResources, type CostSummaryLike } from "../report-view";
import { sessionHelpers } from "../session";
import { accessFor } from "./me";

const { siteResources, resources, integrations, metricsHourly, incidents, boards, cards, activityLog, maintenanceWindows, aiUsage, events } = schema;

const PROVIDER_LABEL: Record<string, string> = {
  render: "Render",
  supabase: "Supabase",
  cloudflare: "Cloudflare",
  aws: "AWS",
  azure: "Azure",
  "mongodb-atlas": "MongoDB Atlas",
  oracle: "Oracle Cloud",
  http: "Uptime HTTP",
  github: "GitHub",
};
const label = (p: string) => PROVIDER_LABEL[p] ?? p;
const MODEL_LABEL: Record<string, string> = { "claude-opus-5-5": "Opus 5.5", "claude-sonnet-5-5": "Sonnet 5.5", "claude-haiku-5-5": "Haiku 5.5" };

interface IntegMeta {
  cost?: CostSummaryLike | null;
  costHistory?: { month: string; total: number; currency: string }[];
  syncStats?: Record<string, { ok: number; failed: number }>;
  failing?: boolean;
}

export function registerGeneralReportRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  app.get<{ Querystring: { month?: string } }>("/api/me/report", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const now = new Date();
    const month = request.query.month ?? currentMonth(now);
    const range = monthRange(month);
    if (!range) return reply.status(400).send({ error: "INVALID", message: "Mês inválido (use AAAA-MM)." });
    if (range.start > now) return reply.status(400).send({ error: "INVALID", message: "Esse mês ainda não começou." });
    const prevMonth = shiftMonth(month, -1);
    const prev = monthRange(prevMonth)!;
    const until = range.end > now ? now : range.end;

    const visible = (await accessFor(db, u.id)).filter((a) => a.permissions.includes("site.view"));
    const ids = (p: string) => visible.filter((a) => a.permissions.includes(p as never)).map((a) => a.siteId);
    const siteIds = visible.map((a) => a.siteId);
    const metricSites = new Set(ids("metrics.view"));
    const incSites = ids("incidents.view");
    const boardSites = ids("board.view");
    const costSites = new Set(ids("costs.view"));
    const orgIds = [...new Set(visible.map((a) => a.organizationId))];

    const head = {
      month,
      label: range.start.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "America/Sao_Paulo" }),
      prevLabel: prev.start.toLocaleDateString("pt-BR", { month: "long", timeZone: "America/Sao_Paulo" }),
      partial: range.end > now,
      until: until.toISOString(),
      prev: prevMonth,
      next: shiftMonth(month, 1) <= currentMonth(now) ? shiftMonth(month, 1) : null,
    };
    if (!visible.length) return { ...head, empty: true };

    const none = <T>() => Promise.resolve([] as T[]);
    // Inside raw sql`` a Date is not serialized by the driver: pass it as ISO text with a cast.
    const startTs = sql`${range.start.toISOString()}::timestamptz`;
    const [links, incs, boardRows, completed, windows, usage, integs, removed] = await Promise.all([
      db
        .select({
          siteId: siteResources.siteId,
          id: resources.id,
          name: resources.name,
          kind: resources.kind,
          meta: resources.meta,
          createdAt: resources.createdAt,
          integrationId: resources.integrationId,
          provider: sql<string>`${integrations.provider}::text`,
        })
        .from(siteResources)
        .innerJoin(resources, eq(resources.id, siteResources.resourceId))
        .innerJoin(integrations, eq(integrations.id, resources.integrationId))
        .where(inArray(siteResources.siteId, siteIds)),
      incSites.length
        ? db
            .select({ siteId: incidents.siteId, severity: incidents.severity, openedAt: incidents.openedAt, resolvedAt: incidents.resolvedAt })
            .from(incidents)
            .where(and(inArray(incidents.siteId, incSites), gte(incidents.openedAt, prev.start), lt(incidents.openedAt, range.end)))
        : none<{ siteId: string | null; severity: "info" | "warning" | "critical"; openedAt: Date; resolvedAt: Date | null }>(),
      boardSites.length ? db.select({ id: boards.id, siteId: boards.siteId }).from(boards).where(inArray(boards.siteId, boardSites)) : none<{ id: string; siteId: string }>(),
      // Cards completed per site and month, from the history (one count per card).
      boardSites.length
        ? db
            .select({
              siteId: activityLog.siteId,
              cur: sql<number>`count(distinct ${activityLog.targetId}) filter (where ${activityLog.ts} >= ${startTs})::int`,
              prev: sql<number>`count(distinct ${activityLog.targetId}) filter (where ${activityLog.ts} < ${startTs})::int`,
            })
            .from(activityLog)
            .where(and(inArray(activityLog.siteId, boardSites), eq(activityLog.action, "card.completed"), gte(activityLog.ts, prev.start), lt(activityLog.ts, range.end)))
            .groupBy(activityLog.siteId)
        : none<{ siteId: string | null; cur: number; prev: number }>(),
      incSites.length
        ? db
            .select({ siteId: maintenanceWindows.siteId, startsAt: maintenanceWindows.startsAt, endsAt: maintenanceWindows.endsAt })
            .from(maintenanceWindows)
            .where(and(inArray(maintenanceWindows.siteId, incSites), lt(maintenanceWindows.startsAt, range.end), gte(maintenanceWindows.endsAt, range.start)))
        : none<{ siteId: string; startsAt: Date; endsAt: Date }>(),
      // Claude: the person's own spend (their key, their money).
      db
        .select({
          kind: aiUsage.kind,
          model: aiUsage.model,
          cur: sql<number>`coalesce(sum(${aiUsage.costUsd}) filter (where ${aiUsage.createdAt} >= ${startTs}), 0)::float`,
          prev: sql<number>`coalesce(sum(${aiUsage.costUsd}) filter (where ${aiUsage.createdAt} < ${startTs}), 0)::float`,
          calls: sql<number>`count(*) filter (where ${aiUsage.createdAt} >= ${startTs})::int`,
        })
        .from(aiUsage)
        .where(and(eq(aiUsage.userId, u.id), gte(aiUsage.createdAt, prev.start), lt(aiUsage.createdAt, range.end)))
        .groupBy(aiUsage.kind, aiUsage.model),
      db
        .select({ id: integrations.id, name: integrations.name, provider: sql<string>`${integrations.provider}::text`, status: integrations.status, lastError: integrations.lastError, siteId: integrations.siteId, meta: integrations.meta })
        .from(integrations)
        .where(inArray(integrations.organizationId, orgIds)),
      db
        .select({ meta: activityLog.meta })
        .from(activityLog)
        .where(and(inArray(activityLog.siteId, siteIds), inArray(activityLog.action, ["integration.resource_removed", "uptime.endpoint_removed"]), gte(activityLog.ts, range.start), lt(activityLog.ts, range.end))),
    ]);

    // Metrics, aggregated in SQL per resource, metric and month (cur/prev): never the hourly rows.
    const metricIds = [...new Set(links.filter((l) => metricSites.has(l.siteId)).map((l) => l.id))];
    const allIds = [...new Set(links.map((l) => l.id))];
    const period = sql<string>`case when ${metricsHourly.bucket} >= ${startTs} then 'cur' else 'prev' end`;
    const [agg, peak, stateEvents, created] = await Promise.all([
      metricIds.length
        ? db
            .select({
              id: metricsHourly.resourceId,
              name: metricsHourly.name,
              period,
              total: sql<number>`sum(${metricsHourly.avg} * ${metricsHourly.samples})::float`,
              samples: sql<number>`sum(${metricsHourly.samples})::int`,
              downMin: sql<number>`sum((1 - ${metricsHourly.avg}) * 60)::float`,
              worstP95: sql<number>`max(${metricsHourly.p95})::float`,
            })
            .from(metricsHourly)
            .where(and(inArray(metricsHourly.resourceId, metricIds), inArray(metricsHourly.name, [UP_METRIC, LATENCY_METRIC, ...REQUEST_METRICS]), gte(metricsHourly.bucket, prev.start), lt(metricsHourly.bucket, range.end)))
            // By position: the same parametrized expression twice would not match in Postgres.
            .groupBy(sql`1, 2, 3`)
        : none<{ id: string; name: string; period: string; total: number; samples: number; downMin: number; worstP95: number }>(),
      metricIds.length
        ? db
            .select({ bucket: metricsHourly.bucket, total: sql<number>`sum(${metricsHourly.avg} * ${metricsHourly.samples})::float` })
            .from(metricsHourly)
            .where(and(inArray(metricsHourly.resourceId, metricIds), inArray(metricsHourly.name, [...REQUEST_METRICS]), gte(metricsHourly.bucket, range.start), lt(metricsHourly.bucket, range.end)))
            .groupBy(metricsHourly.bucket)
            .orderBy(sql`2 desc`)
            .limit(1)
        : none<{ bucket: Date; total: number }>(),
      allIds.length
        ? db
            .select({ resourceId: events.resourceId, to: sql<string>`${events.raw}->>'to'` })
            .from(events)
            .where(and(inArray(events.resourceId, allIds), eq(events.type, "state_change"), gte(events.ts, range.start), lt(events.ts, range.end)))
        : none<{ resourceId: string | null; to: string }>(),
      boardRows.length
        ? db
            .select({ boardId: cards.boardId, n: sql<number>`count(*)::int` })
            .from(cards)
            .where(and(inArray(cards.boardId, boardRows.map((b) => b.id)), gte(cards.createdAt, range.start), lt(cards.createdAt, range.end)))
            .groupBy(cards.boardId)
        : none<{ boardId: string; n: number }>(),
    ]);

    const metricOf = (resIds: readonly string[], name: string, p: "cur" | "prev") => agg.filter((a) => a.name === name && a.period === p && resIds.includes(a.id));
    const uptimeOf = (resIds: readonly string[], p: "cur" | "prev") => {
      const rows = metricOf(resIds, UP_METRIC, p);
      const samples = rows.reduce((a, r) => a + r.samples, 0);
      return samples ? { pct: Math.round((rows.reduce((a, r) => a + r.total, 0) / samples) * 10_000) / 100, downMin: Math.round(rows.reduce((a, r) => a + r.downMin, 0)) } : null;
    };
    const requestsOf = (resIds: readonly string[], p: "cur" | "prev") => {
      const rows = agg.filter((a) => a.period === p && resIds.includes(a.id) && (REQUEST_METRICS as readonly string[]).includes(a.name));
      return rows.length ? Math.round(rows.reduce((a, r) => a + r.total, 0)) : null;
    };
    const inMonth = <T extends { openedAt: Date }>(xs: T[], r: { start: Date; end: Date }) => xs.filter((x) => x.openedAt >= r.start && x.openedAt < r.end);

    /* ── sites side by side ── */
    const siteRows = rankSites(
      visible.map((s) => {
        const res = links.filter((l) => l.siteId === s.siteId);
        const endpoints = res.filter((l) => l.kind === "http.endpoint").map((l) => l.id);
        const can = (p: string) => s.permissions.includes(p as never);
        const sIncs = can("incidents.view") ? incs.filter((i) => i.siteId === s.siteId) : null;
        const stats = sIncs ? incidentStats(inMonth(sIncs, range)) : null;
        const board = boardRows.find((b) => b.siteId === s.siteId);
        const up = can("metrics.view") && endpoints.length ? uptimeOf(endpoints, "cur") : null;
        return {
          id: s.siteId,
          name: s.name,
          // undefined = not allowed; null = allowed, but nothing measured.
          uptimePct: can("metrics.view") ? (up?.pct ?? null) : undefined,
          downtime: up ? minutesPt(up.downMin) : null,
          incidents: stats?.total ?? (sIncs ? 0 : undefined),
          critical: stats?.critical ?? null,
          mttr: stats?.mttrMinutes != null ? minutesPt(stats.mttrMinutes) : null,
          prevIncidents: sIncs ? inMonth(sIncs, prev).length : null,
          cardsDone: can("board.view") ? (completed.find((c) => c.siteId === s.siteId)?.cur ?? 0) : undefined,
          cardsCreated: can("board.view") ? (board ? (created.find((c) => c.boardId === board.id)?.n ?? 0) : 0) : undefined,
          maintenanceHours: can("incidents.view") ? maintenanceHours(windows.filter((w) => w.siteId === s.siteId), range) : undefined,
          requests: can("metrics.view") ? requestsOf(res.map((r) => r.id), "cur") : undefined,
        };
      }),
    ).map((r) => ({ ...r, uptimePct: r.uptimePct ?? null, incidents: r.incidents ?? null, cardsDone: r.cardsDone ?? null, cardsCreated: r.cardsCreated ?? null, maintenanceHours: r.maintenanceHours ?? null, requests: r.requests ?? null, allowed: { uptime: r.uptimePct !== undefined, incidents: r.incidents !== undefined, board: r.cardsDone !== undefined } }));

    /* ── summary (all sites the person sees, each resource counted once) ── */
    const endpointIds = [...new Set(links.filter((l) => l.kind === "http.endpoint" && metricSites.has(l.siteId)).map((l) => l.id))];
    const curIncs = inMonth(incs, range);
    const prevIncs = inMonth(incs, prev);
    const curStats = incidentStats(curIncs);
    const prevStats = incidentStats(prevIncs);
    const upCur = endpointIds.length ? uptimeOf(endpointIds, "cur") : null;
    const upPrev = endpointIds.length ? uptimeOf(endpointIds, "prev") : null;
    const summary = {
      sites: visible.length,
      uptime: metricSites.size ? { ...compare(upCur?.pct ?? null, upPrev?.pct ?? null), downtime: upCur ? minutesPt(upCur.downMin) : null } : null,
      incidents: incSites.length ? { ...compare(curStats.total, prevStats.total), critical: curStats.critical, open: curStats.open } : null,
      mttr: incSites.length ? { ...compare(curStats.mttrMinutes, prevStats.mttrMinutes), text: curStats.mttrMinutes === null ? null : minutesPt(curStats.mttrMinutes) } : null,
      cardsDone: boardSites.length ? compare(completed.reduce((a, c) => a + c.cur, 0), completed.reduce((a, c) => a + c.prev, 0)) : null,
    };

    /* ── traffic and performance ── */
    let traffic = null;
    if (metricIds.length) {
      const byProvider = new Map<string, { cur: number; prev: number }>();
      const provOf = new Map(links.map((l) => [l.id, l.provider]));
      for (const a of agg) {
        if (!(REQUEST_METRICS as readonly string[]).includes(a.name)) continue;
        const p = label(provOf.get(a.id) ?? "outros");
        const row = byProvider.get(p) ?? { cur: 0, prev: 0 };
        row[a.period as "cur" | "prev"] += a.total;
        byProvider.set(p, row);
      }
      const lat = (p: "cur" | "prev") => {
        const rows = metricOf(endpointIds, LATENCY_METRIC, p);
        const n = rows.reduce((a, r) => a + r.samples, 0);
        return n ? { avg: Math.round(rows.reduce((a, r) => a + r.total, 0) / n), worstP95: Math.round(Math.max(...rows.map((r) => r.worstP95))) } : null;
      };
      const latCur = lat("cur");
      const latPrev = lat("prev");
      const reqCur = requestsOf(metricIds, "cur");
      traffic = {
        requests: compare(reqCur, requestsOf(metricIds, "prev")),
        byProvider: [...byProvider.entries()]
          .map(([name, v]) => ({ name, ...compare(Math.round(v.cur), Math.round(v.prev) || null) }))
          .sort((a, b) => (b.cur ?? 0) - (a.cur ?? 0)),
        peak: peak[0] && peak[0].total > 0 ? { at: peak[0].bucket.toISOString(), requests: Math.round(peak[0].total) } : null,
        latency: latCur || latPrev ? { avgMs: compare(latCur?.avg ?? null, latPrev?.avg ?? null), worstP95Ms: latCur?.worstP95 ?? null } : null,
      };
    }

    /* ── costs ── */
    const integById = new Map(integs.map((i) => [i.id, i]));
    const touching = (integId: string, allowed: Set<string> | null) =>
      links.some((l) => l.integrationId === integId && (!allowed || allowed.has(l.siteId))) || (!!integById.get(integId)?.siteId && (!allowed || allowed.has(integById.get(integId)!.siteId!)));
    const cloud = integs
      .filter((i) => touching(i.id, costSites))
      .map((i) => {
        const meta = (i.meta ?? {}) as IntegMeta;
        const cur = costForMonth(month, meta.cost, meta.costHistory);
        const before = costForMonth(prevMonth, meta.cost, meta.costHistory);
        return cur || before ? { name: i.name, provider: label(i.provider), ...compare(cur?.total ?? null, before?.total ?? null), forecast: cur?.forecast ?? null, currency: cur?.currency ?? before?.currency ?? "USD", approx: !!cur?.approx, services: cur?.services ?? [] } : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    const claudeCur = usage.reduce((a, r) => a + r.cur, 0);
    const claudePrev = usage.reduce((a, r) => a + r.prev, 0);
    const costs = {
      cloud,
      cloudAllowed: costSites.size > 0,
      claude: {
        ...compare(Math.round(claudeCur * 10_000) / 10_000, Math.round(claudePrev * 10_000) / 10_000),
        diagnoses: usage.filter((r) => r.kind === "diagnosis").reduce((a, r) => a + r.calls, 0),
        auto: usage.filter((r) => r.kind === "auto_diagnosis").reduce((a, r) => a + r.calls, 0),
        byModel: [...new Set(usage.map((r) => r.model))]
          .map((m) => ({ model: MODEL_LABEL[m] ?? m, cost: Math.round(usage.filter((r) => r.model === m).reduce((a, r) => a + r.cur, 0) * 10_000) / 10_000 }))
          .filter((m) => m.cost > 0)
          .sort((a, b) => b.cost - a.cost),
      },
    };

    /* ── providers and resources ── */
    const names = new Map(links.map((l) => [l.id, { name: l.name, provider: label(l.provider) }]));
    const providers = {
      integrations: integs
        .filter((i) => i.provider !== "github" && touching(i.id, null))
        .map((i) => {
          const meta = (i.meta ?? {}) as IntegMeta;
          const sync = meta.syncStats?.[month] ?? null;
          return {
            id: i.id,
            name: i.name,
            provider: label(i.provider),
            status: i.status,
            failing: !!meta.failing,
            lastError: meta.failing ? i.lastError : null,
            sync,
            resources: new Set(links.filter((l) => l.integrationId === i.id).map((l) => l.id)).size,
          };
        })
        .sort((a, b) => a.provider.localeCompare(b.provider, "pt-BR") || a.name.localeCompare(b.name, "pt-BR")),
      resources: {
        total: allIds.length,
        new: [...new Map(links.filter((l) => l.createdAt && l.createdAt >= range.start && l.createdAt < range.end).map((l) => [l.id, l.name])).values()].sort(),
        missing: [...new Map(links.filter((l) => (l.meta as { missingSince?: string } | null)?.missingSince).map((l) => [l.id, l.name])).values()].sort(),
        removed: [...new Set(removed.map((r) => String((r.meta as { resource?: string; name?: string } | null)?.resource ?? (r.meta as { name?: string } | null)?.name ?? "")).filter(Boolean))].sort(),
      },
      unstable: unstableResources(
        stateEvents.filter((e): e is { resourceId: string; to: string } => !!e.resourceId),
        names,
      ),
    };

    return { ...head, summary, sites: siteRows, traffic, costs, providers };
  });
}
