/**
 * Google Agenda sync (rules in @aero/notify/calendar).
 * Every 30 s a tick finds connected people whose last sync is older than 2 min (or who changed a
 * setting / pressed "Sincronizar agora": lastSyncAt = null) and runs one job each:
 *   what should be there (open incidents + cards with a due date, only on sites they still see)
 *   vs what we put there (calendar_events) → create / update / remove, at most 40 calls per round.
 */
import type { Queue } from "bullmq";
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { schema, type Db } from "@aero/db";
import { loadMasterKeys, openEnvelope, secretContext, type Envelope } from "@aero/crypto";
import {
  GoogleError,
  MAX_OPS_PER_SYNC,
  calendarApi,
  cardEvent,
  googleFromEnv,
  incidentAllowed,
  incidentEvent,
  planSync,
  refreshAccess,
  type CardMode,
  type DesiredEvent,
  type ExistingEvent,
  type IncidentMode,
  type Source,
} from "@aero/notify/calendar";
import { ALL_PERMISSIONS, effectivePermissions, type Permission, type Role } from "@aero/permissions";

const { calendarLinks, calendarEvents, incidents, sites, siteMembers, member, cards, boards, boardColumns, cardAssignees } = schema;

export const CALENDAR_EVERY_MS = 2 * 60_000;
const shortId = (id: string) => `INC-${id.slice(0, 4).toUpperCase()}`;
const origin = () => (process.env.BETTER_AUTH_URL ?? process.env.WEB_ORIGIN ?? "http://localhost:3000").replace(/\/+$/, "");

let masterKeys: Buffer[] | null = null;
const keys = () => (masterKeys ??= loadMasterKeys());
/** Access tokens last 1 h: reuse them instead of asking Google on every round. */
const tokens = new Map<string, { token: string; until: number }>();

export async function scheduleCalendarSyncs(db: Db, queue: Queue, now = new Date()) {
  if (!googleFromEnv()) return 0;
  const due = await db
    .select({ userId: calendarLinks.userId })
    .from(calendarLinks)
    .where(and(eq(calendarLinks.status, "ok"), or(isNull(calendarLinks.lastSyncAt), lt(calendarLinks.lastSyncAt, new Date(now.getTime() - CALENDAR_EVERY_MS + 2_000)))));
  if (!due.length) return 0;
  await queue.addBulk(
    due.map((d) => ({
      name: "calendar",
      data: { userId: d.userId },
      opts: { jobId: `cal-${d.userId}-${Math.floor(now.getTime() / 30_000)}`, removeOnComplete: 200, removeOnFail: 200 },
    })),
  );
  return due.length;
}

/** Sites this person sees, with their permissions (same rule as the API's accessFor). */
async function siteAccess(db: Db, userId: string) {
  const owned = db
    .select({ id: member.organizationId })
    .from(member)
    .where(and(eq(member.userId, userId), eq(member.role, "owner")));
  const rows = await db
    .select({ id: sites.id, name: sites.name, isOwner: sql<boolean>`${sites.organizationId} in (${owned})`, m: siteMembers })
    .from(sites)
    .leftJoin(siteMembers, and(eq(siteMembers.siteId, sites.id), eq(siteMembers.userId, userId)))
    .where(or(inArray(sites.organizationId, owned), isNotNull(siteMembers.id)));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    perms: r.isOwner ? new Set<Permission>(ALL_PERMISSIONS) : r.m ? effectivePermissions({ role: r.m.role as Role, grants: r.m.grants as Permission[], revokes: r.m.revokes as Permission[] }) : new Set<Permission>(),
  }));
}

type Link = typeof calendarLinks.$inferSelect;
const setLink = (db: Db, userId: string, set: Partial<Link>) => db.update(calendarLinks).set({ ...set, updatedAt: new Date() }).where(eq(calendarLinks.userId, userId));

export async function runCalendarSync(db: Db, userId: string, now = new Date(), f: typeof fetch = fetch) {
  const google = googleFromEnv();
  const [link] = await db.select().from(calendarLinks).where(eq(calendarLinks.userId, userId));
  if (!google || !link || link.status !== "ok") return { skipped: true };

  // 1. Access token (refresh token opens only for this user).
  let token = tokens.get(userId);
  if (!token || token.until < now.getTime() + 60_000) {
    try {
      const refresh = openEnvelope<string>(keys(), link.refreshToken as Envelope, secretContext.calendar(userId)).value;
      const t = await refreshAccess(google, refresh, f);
      token = { token: t.accessToken, until: t.expiresAt };
      tokens.set(userId, token);
    } catch (e) {
      tokens.delete(userId);
      if (e instanceof GoogleError && e.reason === "revoked") {
        await setLink(db, userId, { status: "revoked", lastError: "O Google não aceita mais o acesso (permissão removida ou expirada). Conecte de novo.", lastSyncAt: now });
        return { revoked: true };
      }
      await setLink(db, userId, { lastError: `Google indisponível: ${(e as Error).message.slice(0, 200)}`, lastSyncAt: now });
      return { error: (e as Error).message };
    }
  }
  const api = calendarApi(token.token, f);

  // 2. The "Aero" calendar (created on first sync, or after "Criar de novo").
  let calendarId = link.calendarId;
  if (!calendarId) {
    calendarId = await api.createCalendar();
    await Promise.all([setLink(db, userId, { calendarId }), db.delete(calendarEvents).where(eq(calendarEvents.userId, userId))]);
  }

  // 3. What should be there.
  const access = (await siteAccess(db, userId)).filter((s) => !link.siteIds || link.siteIds.includes(s.id));
  const incSites = access.filter((s) => s.perms.has("incidents.view")).map((s) => s.id);
  const boardSites = access.filter((s) => s.perms.has("board.view")).map((s) => s.id);
  const siteName = new Map(access.map((s) => [s.id, s.name]));
  const existing = (await db.select().from(calendarEvents).where(eq(calendarEvents.userId, userId))).map((e) => ({ ...e, source: e.source as Source }));
  const trackedIncidents = existing.filter((e) => e.source === "incident" && !e.final).map((e) => e.sourceId);
  const incidentMode = link.incidents as IncidentMode;
  const cardMode = link.cards as CardMode;

  const [incRows, cardRows] = await Promise.all([
    incSites.length
      ? db
          .select()
          .from(incidents)
          .where(
            and(
              inArray(incidents.siteId, incSites),
              or(
                and(ne(incidents.status, "resolved"), gte(incidents.openedAt, new Date(now.getTime() - 30 * 86_400_000))),
                trackedIncidents.length ? inArray(incidents.id, trackedIncidents) : sql`false`,
              ),
            ),
          )
      : Promise.resolve([]),
    cardMode !== "off" && boardSites.length
      ? db
          .select({ id: cards.id, number: cards.number, title: cards.title, dueAt: cards.dueAt, prefix: boards.prefix, siteId: boards.siteId })
          .from(cards)
          .innerJoin(boards, eq(boards.id, cards.boardId))
          .innerJoin(boardColumns, eq(boardColumns.id, cards.columnId))
          .where(
            and(
              inArray(boards.siteId, boardSites),
              ne(boardColumns.kind, "done"),
              isNull(cards.archivedAt),
              gte(cards.dueAt, new Date(now.getTime() - 30 * 86_400_000)),
              lte(cards.dueAt, new Date(now.getTime() + 365 * 86_400_000)),
              // "Mine" = assigned to me, or to nobody yet (on a personal board nobody assigns themselves).
              cardMode === "mine"
                ? sql`(exists (select 1 from ${cardAssignees} where ${cardAssignees.cardId} = ${cards.id} and ${cardAssignees.userId} = ${userId})
                       or not exists (select 1 from ${cardAssignees} where ${cardAssignees.cardId} = ${cards.id}))`
                : sql`true`,
            ),
          )
      : Promise.resolve([]),
  ]);

  const desired: DesiredEvent[] = [];
  for (const i of incRows) {
    const resolved = i.status === "resolved";
    // Open: only what the setting lets in. Resolved: only to close a block already in the calendar.
    if (!resolved && !incidentAllowed(incidentMode, i.severity)) continue;
    desired.push(
      incidentEvent(
        { id: i.id, shortId: shortId(i.id), title: i.title, detail: i.detail, severity: i.severity, status: i.status, openedAt: i.openedAt, resolvedAt: i.resolvedAt, siteName: siteName.get(i.siteId!) ?? "" },
        origin(),
        now,
      ),
    );
  }
  for (const c of cardRows)
    desired.push(cardEvent({ id: c.id, key: `${c.prefix}-${c.number}`, title: c.title, dueAt: c.dueAt!, siteName: siteName.get(c.siteId) ?? "", boardHref: `/quadro?site=${c.siteId}` }, origin()));

  // 4. Apply, removals first (they free the agenda), then updates, then new ones.
  const plan = planSync(desired, existing, now);
  const save = (d: DesiredEvent) =>
    db
      .insert(calendarEvents)
      .values({ userId, source: d.source, sourceId: d.sourceId, eventId: d.eventId, hash: d.hash, final: d.final })
      .onConflictDoUpdate({ target: [calendarEvents.userId, calendarEvents.source, calendarEvents.sourceId], set: { eventId: d.eventId, hash: d.hash, final: d.final, updatedAt: new Date() } });
  const forget = (e: ExistingEvent) => db.delete(calendarEvents).where(and(eq(calendarEvents.userId, userId), eq(calendarEvents.source, e.source), eq(calendarEvents.sourceId, e.sourceId)));
  const gone = (e: unknown) => e instanceof GoogleError && e.reason === "gone";

  const ops: (() => Promise<unknown>)[] = [
    ...plan.remove.map((e) => async () => {
      await api.deleteEvent(calendarId!, e.eventId).catch((err) => {
        if (!gone(err)) throw err;
      });
      await forget(e);
    }),
    ...plan.update.map((d) => async () => {
      // Deleted by the person on Google: respect it (remember the new state, don't put it back).
      await api.patchEvent(calendarId!, d.eventId, d.event).catch((err) => {
        if (!gone(err)) throw err;
      });
      await save(d);
    }),
    ...plan.create.map((d) => async () => {
      try {
        await api.insertEvent(calendarId!, { ...d.event, id: d.eventId });
      } catch (err) {
        // Same id already there (a crash before we saved it, or deleted and coming back): update it instead.
        if (!(err instanceof GoogleError && err.reason === "conflict")) throw err;
        await api.patchEvent(calendarId!, d.eventId, d.event);
      }
      await save(d);
    }),
  ];

  let done = 0;
  try {
    for (const op of ops.slice(0, MAX_OPS_PER_SYNC)) {
      await op();
      done++;
    }
  } catch (e) {
    // Calendar deleted on Google: stop and let the person choose to create it again.
    if (gone(e) && plan.create.length + plan.update.length > 0) {
      await Promise.all([
        setLink(db, userId, { status: "error", calendarId: null, lastError: 'O calendário "Aero" foi apagado no Google. Use "Criar de novo" para voltar a sincronizar.', lastSyncAt: now }),
        db.delete(calendarEvents).where(eq(calendarEvents.userId, userId)),
      ]);
      return { calendarGone: true };
    }
    await setLink(db, userId, { lastError: `Parou no meio: ${(e as Error).message.slice(0, 200)}`, lastSyncAt: now });
    return { done, error: (e as Error).message };
  }
  // More than one round's worth: come back on the next tick instead of waiting 2 min.
  await setLink(db, userId, { lastError: null, lastSyncAt: ops.length > MAX_OPS_PER_SYNC ? null : now });
  return { created: plan.create.length, updated: plan.update.length, removed: plan.remove.length, done };
}
