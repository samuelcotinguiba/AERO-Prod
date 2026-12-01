/**
 * Alert engine (queue "evaluate-alerts", every 30 s, one at a time).
 *
 * Per site: its rules × the resources linked to it. The decisions are pure functions in
 * @aero/notify/alerts (tested); this file only reads rows, applies the decisions and records them.
 *  - Open: one incident per rule + resource (unique index on the live fingerprint, so even a race
 *    can't duplicate), activity log, automatic card if the board asks for it, push "opened".
 *  - Resolve: when the condition clears; the incident's card goes to the done column; push "resolved".
 */
import { and, asc, eq, gt, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { schema, type Db } from "@aero/db";
import { positionBetween, shouldAutoCreateCard } from "@aero/board";
import type { Severity } from "@aero/notify";
import { sitesInMaintenance } from "@aero/notify/maintenance";
import { DEFAULT_RULES, FRESH_MS, breaches, fingerprint, incidentDetail, incidentTitle, metricOf, step, waitSec, type Health, type Rule, type Sample, type WatchedResource } from "@aero/notify/alerts";

const { sites, siteResources, resources, metrics, alertRules, alertState, incidents, activityLog, boards, boardColumns, cards, maintenanceWindows } = schema;

export type Notify = (incidentId: string, kind: "opened" | "resolved") => Promise<unknown>;

/** Every site has the default rules (idempotent: one row per site + key). */
export async function ensureDefaultRules(db: Db, siteRows: { id: string; organizationId: string }[]) {
  if (!siteRows.length) return;
  await db
    .insert(alertRules)
    .values(
      siteRows.flatMap((s) =>
        DEFAULT_RULES.map((d) => ({ organizationId: s.organizationId, siteId: s.id, key: d.key, name: d.name, type: d.type, config: d.config, scope: d.scope, severity: d.severity })),
      ),
    )
    .onConflictDoNothing();
}

export async function evaluateAlerts(db: Db, notify: Notify, now = new Date()) {
  const siteRows = await db.select({ id: sites.id, organizationId: sites.organizationId, name: sites.name }).from(sites);
  await ensureDefaultRules(db, siteRows);

  const [ruleRows, links, memory, live, windows] = await Promise.all([
    db.select().from(alertRules),
    db.select({ siteId: siteResources.siteId, r: resources }).from(siteResources).innerJoin(resources, eq(resources.id, siteResources.resourceId)),
    db.select().from(alertState),
    db.select({ id: incidents.id, fingerprint: incidents.fingerprint }).from(incidents).where(ne(incidents.status, "resolved")),
    db
      .select({ siteId: maintenanceWindows.siteId, startsAt: maintenanceWindows.startsAt, endsAt: maintenanceWindows.endsAt })
      .from(maintenanceWindows)
      .where(and(lte(maintenanceWindows.startsAt, now), gt(maintenanceWindows.endsAt, now))),
  ]);
  // Sites in a maintenance window: watched as usual, but nothing opens (and nobody is pushed) until it ends.
  const quiet = sitesInMaintenance(windows, now);
  const rules = ruleRows.filter((r) => r.siteId) as ((typeof ruleRows)[number] & { siteId: string })[];

  // Samples for threshold rules: only the metrics and resources that matter, only recent ones.
  const wanted = [
    ...new Set(
      rules
        .filter((r) => r.enabled)
        .map((r) => metricOf(r as unknown as Rule))
        .filter((m): m is string => !!m),
    ),
  ];
  const maxWindow = Math.max(0, ...rules.map((r) => Number((r.config as { forSec?: number }).forSec ?? 0))) * 1000 + FRESH_MS;
  const ids = [...new Set(links.map((l) => l.r.id))];
  const sampleRows =
    wanted.length && ids.length
      ? await db
          .select({ resourceId: metrics.resourceId, name: metrics.name, ts: metrics.ts, value: metrics.value })
          .from(metrics)
          .where(and(inArray(metrics.name, wanted), inArray(metrics.resourceId, ids), gte(metrics.ts, new Date(now.getTime() - maxWindow))))
      : [];
  const samples = new Map<string, Sample[]>();
  for (const s of sampleRows) {
    const k = `${s.resourceId}|${s.name}`;
    (samples.get(k) ?? samples.set(k, []).get(k)!).push({ ts: s.ts, value: s.value });
  }
  const mem = new Map(memory.map((m) => [`${m.ruleId}|${m.resourceId}`, m]));
  const liveByFp = new Map(live.map((i) => [i.fingerprint, i.id]));
  const done = { opened: 0, resolved: 0 };

  for (const site of siteRows) {
    const watched: WatchedResource[] = links
      .filter((l) => l.siteId === site.id)
      .map(({ r }) => {
        const meta = (r.meta ?? {}) as { missingSince?: string; lastError?: string | null };
        return { id: r.id, name: r.name, kind: r.kind, status: r.status as Health, lastSeenAt: r.lastSeenAt, missing: !!meta.missingSince, lastError: meta.lastError ?? null };
      });
    for (const row of rules.filter((r) => r.siteId === site.id)) {
      const rule = row as unknown as Rule;
      const metric = metricOf(rule);
      for (const res of watched) {
        const s = metric ? (samples.get(`${res.id}|${metric}`) ?? []) : [];
        const m = mem.get(`${rule.id}|${res.id}`);
        const fp = fingerprint(rule.id, res.id);
        const liveId = liveByFp.get(fp);
        const decision = step(now, breaches(rule, res, now, s), m ? { since: m.since, fired: m.fired, liveIncident: !!liveId } : null, waitSec(rule));

        if (decision.do === "track") await db.insert(alertState).values({ ruleId: rule.id, resourceId: res.id, since: decision.since }).onConflictDoNothing();
        else if (decision.do === "forget") await db.delete(alertState).where(and(eq(alertState.ruleId, rule.id), eq(alertState.resourceId, res.id)));
        else if (decision.do === "open" && quiet.has(site.id)) {
          // Maintenance: keep the "since" so it opens right after the window if it's still broken.
          continue;
        } else if (decision.do === "open") {
          const [inc] = await db
            .insert(incidents)
            .values({
              organizationId: site.organizationId,
              siteId: site.id,
              ruleId: rule.id,
              resourceId: res.id,
              fingerprint: fp,
              title: incidentTitle(rule, res),
              detail: incidentDetail(rule, res, s),
              severity: rule.severity,
              openedAt: now,
            })
            .onConflictDoNothing()
            .returning();
          const incidentId = inc?.id ?? liveId ?? null;
          await db
            .insert(alertState)
            .values({ ruleId: rule.id, resourceId: res.id, since: m?.since ?? now, fired: true, incidentId })
            .onConflictDoUpdate({ target: [alertState.ruleId, alertState.resourceId], set: { fired: true, incidentId } });
          if (!inc) continue; // already live (a race): nothing new to tell
          done.opened++;
          await db
            .insert(activityLog)
            .values({ organizationId: site.organizationId, siteId: site.id, action: "incident.opened", targetType: "incident", targetId: inc.id, meta: { title: inc.title, severity: inc.severity } });
          await autoCard(db, site.id, site.organizationId, inc).catch((e) => console.error(`[alerts] cartão automático falhou: ${(e as Error).message}`));
          await notify(inc.id, "opened");
        } else if (decision.do === "resolve" && liveId) {
          const [inc] = await db
            .update(incidents)
            .set({ status: "resolved", resolvedAt: now })
            .where(and(eq(incidents.id, liveId), ne(incidents.status, "resolved")))
            .returning();
          await db.delete(alertState).where(and(eq(alertState.ruleId, rule.id), eq(alertState.resourceId, res.id)));
          if (!inc) continue;
          done.resolved++;
          await db
            .insert(activityLog)
            .values({ organizationId: site.organizationId, siteId: site.id, action: "incident.resolved", targetType: "incident", targetId: inc.id, meta: { title: inc.title, by: "Aero" } });
          await finishCard(db, site.organizationId, site.id, inc.id).catch((e) => console.error(`[alerts] concluir cartão falhou: ${(e as Error).message}`));
          await notify(inc.id, "resolved");
        }
      }
    }
  }
  return done;
}

/** A card for the incident, when the site's board asks for it ("Claude cria cartões de incidentes"). */
async function autoCard(db: Db, siteId: string, organizationId: string, inc: { id: string; title: string; detail: string | null; severity: Severity }) {
  const [board] = await db.select().from(boards).where(eq(boards.siteId, siteId));
  if (!board) return;
  const [existing] = await db.select({ id: cards.id }).from(cards).where(eq(cards.incidentId, inc.id)).limit(1);
  // No AI budget to check yet (Parte 6): creating a card costs nothing.
  if (!shouldAutoCreateCard({ setting: board.claudeAutoCards, severity: inc.severity, incidentHasCard: !!existing, aiBudgetLeft: true })) return;
  const cols = await db.select().from(boardColumns).where(eq(boardColumns.boardId, board.id)).orderBy(asc(boardColumns.position));
  const col = cols.find((c) => c.kind === "todo") ?? cols.find((c) => c.kind === "backlog") ?? cols[0];
  if (!col) return;
  // Top of the column: an incident comes first. (WIP limits are for people pulling work, not for alarms.)
  const [first] = await db
    .select({ position: cards.position })
    .from(cards)
    .where(and(eq(cards.columnId, col.id), isNull(cards.archivedAt)))
    .orderBy(asc(cards.position))
    .limit(1);
  const [b] = await db
    .update(boards)
    .set({ nextNumber: sql`${boards.nextNumber} + 1` })
    .where(eq(boards.id, board.id))
    .returning({ number: sql<number>`${boards.nextNumber} - 1` });
  const [card] = await db
    .insert(cards)
    .values({
      boardId: board.id,
      columnId: col.id,
      number: b!.number,
      title: inc.title,
      description: `${inc.detail ?? ""}\n\nAberto automaticamente pelo alerta. Concluir este cartão resolve o incidente.`.trim(),
      priority: inc.severity === "critical" ? "urgent" : "high",
      position: positionBetween(null, first?.position ?? null) ?? (first?.position ?? 1024) - 1,
      incidentId: inc.id,
      createdByClaude: true,
    })
    .returning();
  await db
    .insert(activityLog)
    .values({ organizationId, siteId, action: "card.created", targetType: "card", targetId: card!.id, meta: { key: `${board.prefix}-${card!.number}`, by: "Aero", incidentId: inc.id } });
}

/** The incident cleared by itself: its card goes to the first done column (if not there yet). */
async function finishCard(db: Db, organizationId: string, siteId: string, incidentId: string) {
  const rows = await db
    .select({ card: cards, kind: boardColumns.kind, from: boardColumns.name, boardId: boardColumns.boardId })
    .from(cards)
    .innerJoin(boardColumns, eq(boardColumns.id, cards.columnId))
    .where(and(eq(cards.incidentId, incidentId), isNull(cards.archivedAt)));
  for (const row of rows) {
    if (row.kind === "done") continue;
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
      .where(eq(cards.id, row.card.id));
    await db.insert(activityLog).values({ organizationId, siteId, action: "card.moved", targetType: "card", targetId: row.card.id, meta: { from: row.from, to: done.name, by: "Aero" } });
  }
}
