/**
 * Incidents for people:
 *  - GET  /api/me/incidents          list (sites with incidents.view), filters: status, days, site;
 *  - GET  /api/me/incidents/:id      the full story: rule, resource facts, chart, timeline, repeats, card;
 *  - POST /api/me/incidents/:id/status   "Visto" / "Resolver" (incidents.manage on the incident's site).
 * Access is always checked against the incident's own site.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { positionBetween } from "@aero/board";
import type { Auth } from "../auth";
import { chartWindow, durationPt, metricFor, resourceFacts, ruleSentence, thin, timeline } from "../incident-view";
import { sessionHelpers } from "../session";
import { incidentActions } from "./actions";
import { diagnosisOut, latestDiagnosis } from "./diagnosis";
import { accessFor } from "./me";

const { incidents, resources, integrations, sites, alertRules, metrics, events, activityLog, cards, boards, boardColumns, user, aiSettings } = schema;

const listQuery = z.object({
  status: z.enum(["live", "open", "resolved", "all"]).default("live"),
  days: z.coerce.number().int().min(1).max(90).default(1),
  site: z.string().uuid().optional(),
});
const statusBody = z.object({ status: z.enum(["acknowledged", "resolved"]) }).strict();

export const shortId = (id: string) => `INC-${id.slice(0, 4).toUpperCase()}`;

export function registerIncidentRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser } = sessionHelpers(auth);

  /** The incident and the person's access to its site (404 when they can't see it: no leaking ids). */
  async function load(userId: string, id: string, need: "incidents.view" | "incidents.manage") {
    if (!z.string().uuid().safeParse(id).success) return null;
    const [[inc], access] = await Promise.all([db.select().from(incidents).where(eq(incidents.id, id)), accessFor(db, userId)]);
    if (!inc?.siteId) return null;
    const a = access.find((x) => x.siteId === inc.siteId && x.permissions.includes("incidents.view"));
    if (!a) return null;
    return { inc, access: a, allowed: a.permissions.includes(need) };
  }

  /* ───────────── list ───────────── */
  app.get("/api/me/incidents", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const q = listQuery.safeParse(request.query);
    if (!q.success) return reply.status(400).send({ error: "INVALID" });
    const { status, days, site } = q.data;
    const siteIds = (await accessFor(db, u.id)).filter((a) => a.permissions.includes("incidents.view") && (!site || a.siteId === site)).map((a) => a.siteId);
    if (!siteIds.length) return { incidents: [] };
    const since = new Date(Date.now() - days * 24 * 3600_000);
    const when =
      status === "live"
        ? or(ne(incidents.status, "resolved"), gte(incidents.resolvedAt, since)) // open ones + recently resolved (overview)
        : status === "open"
          ? ne(incidents.status, "resolved")
          : status === "resolved"
            ? and(eq(incidents.status, "resolved"), gte(incidents.openedAt, since))
            : or(ne(incidents.status, "resolved"), gte(incidents.openedAt, since));
    const rows = await db
      .select({ i: incidents, resource: resources.name, provider: integrations.provider, site: sites.name })
      .from(incidents)
      .innerJoin(sites, eq(sites.id, incidents.siteId))
      .leftJoin(resources, eq(resources.id, incidents.resourceId))
      .leftJoin(integrations, eq(integrations.id, resources.integrationId))
      .where(and(inArray(incidents.siteId, siteIds), when))
      // Open ones first, newest first.
      .orderBy(sql`${incidents.status} = 'resolved'`, desc(incidents.openedAt))
      .limit(status === "live" ? 50 : 200);
    return {
      incidents: rows.map(({ i, resource, provider, site }) => ({
        id: i.id,
        shortId: shortId(i.id),
        siteId: i.siteId,
        site,
        title: i.title,
        detail: i.detail ?? "",
        severity: i.severity,
        status: i.status,
        resource: resource ?? "—",
        provider: provider ?? "—",
        openedAt: i.openedAt.toISOString(),
        resolvedAt: i.resolvedAt?.toISOString() ?? null,
        hasDiagnosis: !!i.aiSummary,
      })),
    };
  });

  /* ───────────── detail ───────────── */
  app.get<{ Params: { id: string } }>("/api/me/incidents/:id", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const found = await load(u.id, request.params.id, "incidents.view");
    if (!found) return reply.status(404).send({ error: "NOT_FOUND" });
    const { inc, access } = found;
    const now = new Date();
    const win = chartWindow(inc.openedAt, inc.resolvedAt, now);

    const [[res], [rule], [site], activity, repeats, [card]] = await Promise.all([
      inc.resourceId
        ? db
            .select({ r: resources, provider: integrations.provider })
            .from(resources)
            .innerJoin(integrations, eq(integrations.id, resources.integrationId))
            .where(eq(resources.id, inc.resourceId))
        : Promise.resolve([]),
      inc.ruleId ? db.select().from(alertRules).where(eq(alertRules.id, inc.ruleId)) : Promise.resolve([]),
      db.select({ name: sites.name }).from(sites).where(eq(sites.id, inc.siteId!)),
      db
        .select({ ts: activityLog.ts, action: activityLog.action, meta: activityLog.meta, actor: user.name })
        .from(activityLog)
        .leftJoin(user, eq(user.id, activityLog.actorId))
        .where(
          and(
            eq(activityLog.siteId, inc.siteId!),
            or(
              and(eq(activityLog.targetType, "incident"), eq(activityLog.targetId, inc.id)),
              and(eq(activityLog.action, "card.created"), sql`${activityLog.meta}->>'incidentId' = ${inc.id}`),
            ),
          ),
        )
        .orderBy(asc(activityLog.ts))
        .limit(60),
      // The same problem before (same rule + resource) in the last 30 days.
      db
        .select({ id: incidents.id, openedAt: incidents.openedAt, resolvedAt: incidents.resolvedAt })
        .from(incidents)
        .where(and(eq(incidents.fingerprint, inc.fingerprint), ne(incidents.id, inc.id), eq(incidents.siteId, inc.siteId!), gte(incidents.openedAt, new Date(now.getTime() - 30 * 86_400_000))))
        .orderBy(desc(incidents.openedAt))
        .limit(20),
      access.permissions.includes("board.view")
        ? db
            .select({ id: cards.id, number: cards.number, title: cards.title, prefix: boards.prefix, column: boardColumns.name, kind: boardColumns.kind })
            .from(cards)
            .innerJoin(boards, eq(boards.id, cards.boardId))
            .innerJoin(boardColumns, eq(boardColumns.id, cards.columnId))
            .where(and(eq(cards.incidentId, inc.id), eq(boards.siteId, inc.siteId!), isNull(cards.archivedAt)))
            .limit(1)
        : Promise.resolve([]),
    ]);

    const ruleMetric = rule?.type === "threshold" ? ((rule.config as { metric?: string }).metric ?? null) : null;
    const spec = metricFor(ruleMetric, res?.r.kind ?? null, rule?.key ?? null);
    const withNumbers = access.permissions.includes("metrics.view");
    const [samples, stateEvents, lastDiagnosis, actions, [ai]] = await Promise.all([
      spec && res && withNumbers
        ? db
            .select({ ts: metrics.ts, value: metrics.value })
            .from(metrics)
            .where(and(eq(metrics.resourceId, res.r.id), eq(metrics.name, spec.name), gte(metrics.ts, win.start), lte(metrics.ts, win.end)))
            .orderBy(asc(metrics.ts))
            .limit(5000)
        : Promise.resolve([]),
      res
        ? db
            .select({ ts: events.ts, summary: events.summary })
            .from(events)
            .where(and(eq(events.resourceId, res.r.id), gte(events.ts, win.start), lte(events.ts, win.end)))
            .orderBy(asc(events.ts))
            .limit(40)
        : Promise.resolve([]),
      latestDiagnosis(db, inc.id),
      incidentActions(db, inc.id),
      db.select({ mode: aiSettings.mode, hasKey: sql<boolean>`${aiSettings.apiKey} is not null` }).from(aiSettings).where(eq(aiSettings.userId, u.id)),
    ]);

    const facts = res ? resourceFacts(res.r.kind, res.r.region, res.r.meta as Record<string, unknown> | null) : { facts: [], links: [] };
    const threshold = rule?.type === "threshold" ? ((rule.config as { value?: number }).value ?? null) : null;
    const perms = access.permissions;
    return {
      id: inc.id,
      shortId: shortId(inc.id),
      title: inc.title,
      detail: inc.detail ?? "",
      severity: inc.severity,
      status: inc.status,
      openedAt: inc.openedAt.toISOString(),
      resolvedAt: inc.resolvedAt?.toISOString() ?? null,
      duration: durationPt(inc.openedAt.getTime(), (inc.resolvedAt ?? now).getTime()),
      site: { id: inc.siteId, name: site?.name ?? "—" },
      rule: rule ? { name: rule.name, sentence: ruleSentence(rule), severity: rule.severity, enabled: rule.enabled } : null,
      resource: res
        ? { id: res.r.id, name: res.r.name, provider: res.provider, status: res.r.status, facts: facts.facts, links: facts.links }
        : null,
      chart: spec
        ? {
            metric: spec.name,
            label: spec.label,
            unit: spec.unit,
            threshold,
            start: win.start.toISOString(),
            end: win.end.toISOString(),
            hidden: !withNumbers,
            points: thin(samples, win, spec.mode).map((p) => ({ ts: p.ts.toISOString(), value: Math.round(p.value * (spec.scale ?? 1) * 10) / 10 })),
          }
        : null,
      timeline: timeline(activity.map((a) => ({ ...a, meta: (a.meta ?? null) as Record<string, unknown> | null })), stateEvents),
      repeats: repeats.map((r) => ({ id: r.id, openedAt: r.openedAt.toISOString(), duration: r.resolvedAt ? durationPt(r.openedAt.getTime(), r.resolvedAt.getTime()) : null })),
      card: card ? { id: card.id, key: `${card.prefix}-${card.number}`, title: card.title, column: card.column, done: card.kind === "done" } : null,
      diagnosis: lastDiagnosis ? diagnosisOut(lastDiagnosis.d, u.id, lastDiagnosis.name) : null,
      actions,
      can: {
        manage: perms.includes("incidents.manage"),
        comment: perms.includes("incidents.comment"),
        ask: perms.includes("claude.ask"),
        approve: perms.includes("claude.approve"),
        history: perms.includes("activity.view"),
      },
      meId: u.id,
      /** How this person uses Claude (Conta → Claude): which diagnose buttons the page shows. */
      claude: { mode: (ai?.mode ?? null) as "subscription" | "api" | "both" | null, hasKey: !!ai?.hasKey },
    };
  });

  /* ───────────── Visto / Resolver ───────────── */
  app.post<{ Params: { id: string } }>("/api/me/incidents/:id/status", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = statusBody.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "INVALID" });
    const found = await load(u.id, request.params.id, "incidents.manage");
    if (!found) return reply.status(404).send({ error: "NOT_FOUND" });
    if (!found.allowed) return reply.status(403).send({ error: "FORBIDDEN", message: "Você não pode mudar incidentes deste site." });
    const { inc, access } = found;
    const to = body.data.status;
    if (inc.status === "resolved") return reply.status(409).send({ error: "ALREADY_RESOLVED", message: "Este incidente já foi resolvido." });
    if (to === "acknowledged" && inc.status !== "open") return reply.status(409).send({ error: "ALREADY_SEEN", message: "Este incidente já foi marcado como visto." });

    const now = new Date();
    // Guarded update: two people clicking at once change it only once.
    const [done] = await db
      .update(incidents)
      .set(to === "resolved" ? { status: "resolved", resolvedAt: now } : { status: "acknowledged" })
      .where(and(eq(incidents.id, inc.id), to === "resolved" ? ne(incidents.status, "resolved") : eq(incidents.status, "open")))
      .returning();
    if (!done) return reply.status(409).send({ error: "CHANGED", message: "Alguém mudou este incidente agora. Recarregue." });
    await Promise.all([
      db.insert(activityLog).values({
        organizationId: access.organizationId,
        siteId: inc.siteId,
        actorId: u.id,
        action: to === "resolved" ? "incident.resolved" : "incident.acknowledged",
        targetType: "incident",
        targetId: inc.id,
        meta: { title: inc.title },
      }),
      // Resolving here finishes its card too (the board does the opposite: finishing the card resolves it).
      to === "resolved" ? finishCards(db, access.organizationId, inc.siteId!, inc.id, u.id) : null,
    ]);
    return { status: done.status, resolvedAt: done.resolvedAt?.toISOString() ?? null };
  });
}

/** Move the incident's open cards to the board's first "done" column (top). */
async function finishCards(db: Db, organizationId: string, siteId: string, incidentId: string, actorId: string) {
  const rows = await db
    .select({ id: cards.id, kind: boardColumns.kind, from: boardColumns.name, boardId: boardColumns.boardId })
    .from(cards)
    .innerJoin(boardColumns, eq(boardColumns.id, cards.columnId))
    .where(and(eq(cards.incidentId, incidentId), isNull(cards.archivedAt)));
  for (const row of rows.filter((r) => r.kind !== "done")) {
    const [done] = await db
      .select()
      .from(boardColumns)
      .where(and(eq(boardColumns.boardId, row.boardId), eq(boardColumns.kind, "done")))
      .orderBy(asc(boardColumns.position))
      .limit(1);
    if (!done) continue;
    const [first] = await db
      .select({ position: cards.position })
      .from(cards)
      .where(and(eq(cards.columnId, done.id), isNull(cards.archivedAt)))
      .orderBy(asc(cards.position))
      .limit(1);
    await db
      .update(cards)
      .set({ columnId: done.id, position: positionBetween(null, first?.position ?? null) ?? (first?.position ?? 1024) - 1 })
      .where(eq(cards.id, row.id));
    await db.insert(activityLog).values({ organizationId, siteId, actorId, action: "card.moved", targetType: "card", targetId: row.id, meta: { from: row.from, to: done.name } });
  }
}
