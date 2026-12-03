/**
 * GET /api/sites/:siteId/report?month=YYYY-MM: the site's month (rules in report-view.ts).
 * Each block follows the person's permissions: availability needs metrics.view, incidents need
 * incidents.view (maintenance windows too), the board needs board.view. A block without permission comes back as null.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { schema, type Db } from "@aero/db";
import type { Auth } from "../auth";
import { availability, currentMonth, incidentStats, maintenanceHours, minutesPt, monthRange, shiftMonth } from "../report-view";
import { sessionHelpers } from "../session";
import { shortId } from "./incidents";
import { accessFor } from "./me";

const { siteResources, resources, metricsHourly, incidents, boards, boardColumns, cards, activityLog, maintenanceWindows } = schema;

export function registerReportRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  app.get<{ Params: { siteId: string }; Querystring: { month?: string } }>("/api/sites/:siteId/report", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const access = (await accessFor(db, u.id)).find((a) => a.siteId === request.params.siteId);
    if (!access) return reply.status(404).send({ error: "NOT_FOUND" });
    const now = new Date();
    const month = request.query.month ?? currentMonth(now);
    const range = monthRange(month);
    if (!range) return reply.status(400).send({ error: "INVALID", message: "Mês inválido (use AAAA-MM)." });
    if (range.start > now) return reply.status(400).send({ error: "INVALID", message: "Esse mês ainda não começou." });
    const can = (p: string) => access.permissions.includes(p as never);
    const siteId = access.siteId;
    // The month so far, for the current one.
    const until = range.end > now ? now : range.end;

    const [endpoints, incs, board, windows] = await Promise.all([
      can("metrics.view")
        ? db
            .select({ id: resources.id, name: resources.name })
            .from(siteResources)
            .innerJoin(resources, eq(resources.id, siteResources.resourceId))
            .where(and(eq(siteResources.siteId, siteId), eq(resources.kind, "http.endpoint")))
        : Promise.resolve(null),
      can("incidents.view")
        ? db
            .select({ id: incidents.id, title: incidents.title, severity: incidents.severity, openedAt: incidents.openedAt, resolvedAt: incidents.resolvedAt })
            .from(incidents)
            .where(and(eq(incidents.siteId, siteId), gte(incidents.openedAt, range.start), lt(incidents.openedAt, range.end)))
            .orderBy(desc(incidents.openedAt))
        : Promise.resolve(null),
      can("board.view") ? db.select({ id: boards.id }).from(boards).where(eq(boards.siteId, siteId)) : Promise.resolve(null),
      // Same rule as the maintenance routes: whoever sees incidents sees the windows.
      can("incidents.view")
        ? db
            .select({ startsAt: maintenanceWindows.startsAt, endsAt: maintenanceWindows.endsAt })
            .from(maintenanceWindows)
            .where(and(eq(maintenanceWindows.siteId, siteId), lt(maintenanceWindows.startsAt, range.end), gte(maintenanceWindows.endsAt, range.start)))
        : Promise.resolve(null),
    ]);

    // Availability per endpoint, from the hourly rollup of http.up.
    let uptime: { overall: ReturnType<typeof availability>; endpoints: { name: string; pct: number | null; down: string }[] } | null = null;
    if (endpoints) {
      const rows = endpoints.length
        ? await db
            .select({ id: metricsHourly.resourceId, avg: metricsHourly.avg, samples: metricsHourly.samples })
            .from(metricsHourly)
            .where(and(inArray(metricsHourly.resourceId, endpoints.map((e) => e.id)), eq(metricsHourly.name, "http.up"), gte(metricsHourly.bucket, range.start), lt(metricsHourly.bucket, range.end)))
        : [];
      uptime = {
        overall: availability(rows),
        endpoints: endpoints
          .map((e) => {
            const a = availability(rows.filter((r) => r.id === e.id));
            return { name: e.name, pct: a.pct, down: minutesPt(a.downMinutes) };
          })
          .sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101)),
      };
    }

    // Board: created, completed (from the history) and overdue now.
    let cardsBlock: { created: number; completed: number; overdue: number } | null = null;
    const b = board?.[0];
    if (board) {
      const [[created], [completed], [overdue]] = b
        ? await Promise.all([
            db.select({ n: sql<number>`count(*)::int` }).from(cards).where(and(eq(cards.boardId, b.id), gte(cards.createdAt, range.start), lt(cards.createdAt, range.end))),
            db
              .select({ n: sql<number>`count(distinct ${activityLog.targetId})::int` })
              .from(activityLog)
              .where(and(eq(activityLog.siteId, siteId), eq(activityLog.action, "card.completed"), gte(activityLog.ts, range.start), lt(activityLog.ts, range.end))),
            db
              .select({ n: sql<number>`count(*)::int` })
              .from(cards)
              .innerJoin(boardColumns, eq(boardColumns.id, cards.columnId))
              .where(and(eq(cards.boardId, b.id), isNull(cards.archivedAt), isNotNull(cards.dueAt), lte(cards.dueAt, now), ne(boardColumns.kind, "done"))),
          ])
        : [[{ n: 0 }], [{ n: 0 }], [{ n: 0 }]];
      cardsBlock = { created: created?.n ?? 0, completed: completed?.n ?? 0, overdue: overdue?.n ?? 0 };
    }

    const stats = incs ? incidentStats(incs) : null;
    return {
      site: { id: siteId, name: access.name },
      month,
      label: range.start.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "America/Sao_Paulo" }),
      partial: range.end > now,
      until: until.toISOString(),
      prev: shiftMonth(month, -1),
      next: shiftMonth(month, 1) <= currentMonth(now) ? shiftMonth(month, 1) : null,
      uptime,
      incidents: stats
        ? {
            ...stats,
            mttr: stats.mttrMinutes === null ? null : minutesPt(stats.mttrMinutes),
            longest: stats.longestMinutes === null ? null : minutesPt(stats.longestMinutes),
            list: incs!.slice(0, 10).map((i) => ({
              id: i.id,
              shortId: shortId(i.id),
              title: i.title,
              severity: i.severity,
              openedAt: i.openedAt.toISOString(),
              duration: i.resolvedAt ? minutesPt(Math.round((i.resolvedAt.getTime() - i.openedAt.getTime()) / 60_000)) : null,
            })),
          }
        : null,
      cards: cardsBlock,
      maintenance: windows ? { windows: windows.length, hours: maintenanceHours(windows, range) } : null,
    };
  });
}
