/**
 * Google Agenda, per person (decisões 30/11):
 *  - GET    /api/me/calendar                 configured? connected? settings, sites to pick from;
 *  - PUT    /api/me/calendar                 what goes in (incidents, cards) and from which sites;
 *  - GET    /api/me/calendar/connect         → Google consent (scope: only calendars the Aero creates);
 *  - GET    /api/calendar/google/callback    ← Google: saves the refresh token (encrypted) and asks the worker to sync;
 *  - POST   /api/me/calendar/sync            sync within ~30 s (also re-creates a deleted "Aero" calendar);
 *  - DELETE /api/me/calendar?apagarCalendario=1   revoke on Google, forget here, optionally delete the "Aero" calendar.
 * The worker (apps/worker/src/calendar.ts) does the writing; nothing here reads the person's agenda.
 *
 * CSRF on the OAuth round trip: `state` is HMAC(userId.nonce.exp) and the nonce also sits in an
 * httpOnly cookie, so a callback only completes in the browser that started it, for the same account.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { schema, type Db } from "@aero/db";
import { encryptSecret, loadMasterKeys, openEnvelope, secretContext, type Envelope } from "@aero/crypto";
import { CARD_MODES, INCIDENT_MODES, cardLeftOut, localDate, type CardMode, authUrl, calendarApi, exchangeCode, googleFromEnv, refreshAccess, revokeToken } from "@aero/notify/calendar";
import type { Auth } from "../auth";
import { sessionHelpers } from "../session";
import { logForUser } from "./ai";
import { accessFor } from "./me";

const { calendarLinks, calendarEvents, cards, boards, boardColumns, cardAssignees, incidents } = schema;

const COOKIE = "aero_cal_state";
const STATE_TTL_MS = 10 * 60_000;
const web = () => (process.env.BETTER_AUTH_URL ?? process.env.WEB_ORIGIN ?? "http://localhost:3000").replace(/\/+$/, "");

export const calendarBody = z
  .object({
    incidents: z.enum(INCIDENT_MODES),
    cards: z.enum(CARD_MODES),
    siteIds: z.array(z.string().uuid()).max(200).nullable(),
  })
  .partial()
  .strict();

let masterKeys: Buffer[] | null = null;
const keys = () => (masterKeys ??= loadMasterKeys());

const secret = () => {
  const s = process.env.BETTER_AUTH_SECRET;
  if (!s) throw new Error("BETTER_AUTH_SECRET is not set");
  return s;
};
const sign = (payload: string) => createHmac("sha256", secret()).update(`calendar-state:${payload}`).digest("base64url");

export function makeState(userId: string, nonce: string, now = Date.now()): string {
  const payload = `${userId}.${nonce}.${now + STATE_TTL_MS}`;
  return `${Buffer.from(payload).toString("base64url")}.${sign(payload)}`;
}

/** The user id inside a state, if it is ours, unexpired, and matches the browser's nonce cookie. */
export function readState(state: string, cookieNonce: string | undefined, now = Date.now()): string | null {
  const [b64, mac] = state.split(".");
  if (!b64 || !mac || !cookieNonce) return null;
  const payload = Buffer.from(b64, "base64url").toString("utf8");
  const want = Buffer.from(sign(payload));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const [userId, nonce, exp] = payload.split(".");
  if (!userId || nonce !== cookieNonce || !(Number(exp) > now)) return null;
  return userId;
}

function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

const secure = () => web().startsWith("https://");
const setStateCookie = (reply: FastifyReply, value: string, maxAge: number) =>
  reply.header("set-cookie", `${COOKIE}=${value}; Path=/api/calendar; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure() ? "; Secure" : ""}`);

const back = (reply: FastifyReply, q: string) => reply.redirect(`${web()}/conta/agenda?${q}`);

export function registerCalendarRoutes(app: FastifyInstance, db: Db, auth: Auth) {
  const { requireUser, sessionUser } = sessionHelpers(auth);

  app.get("/api/me/calendar", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const [access, [link], written] = await Promise.all([
      accessFor(db, u.id),
      db.select().from(calendarLinks).where(eq(calendarLinks.userId, u.id)),
      // What the Aero put in this person's calendar, with what it was about (titles only of what they still see).
      db
        .select({
          source: calendarEvents.source,
          final: calendarEvents.final,
          cardNumber: cards.number,
          cardTitle: cards.title,
          cardDue: cards.dueAt,
          prefix: boards.prefix,
          cardSite: boards.siteId,
          incTitle: incidents.title,
          incOpened: incidents.openedAt,
          incSite: incidents.siteId,
          incId: incidents.id,
        })
        .from(calendarEvents)
        .leftJoin(cards, and(eq(calendarEvents.source, "card"), eq(cards.id, calendarEvents.sourceId)))
        .leftJoin(boards, eq(boards.id, cards.boardId))
        .leftJoin(incidents, and(eq(calendarEvents.source, "incident"), eq(incidents.id, calendarEvents.sourceId)))
        .where(eq(calendarEvents.userId, u.id)),
    ]);
    const boardSites = access.filter((a) => a.permissions.includes("board.view"));
    const visible = new Set(access.map((a) => a.siteId));
    const siteName = new Map(access.map((a) => [a.siteId, a.name]));
    // Same as the event title on Google: what to do first, then the site (no codes).
    const label = (title: string, siteId: string) => `${title} · ${siteName.get(siteId) ?? ""}`;

    // Cards with a due date on boards this person sees, to explain the ones left out.
    const dated = link && boardSites.length
      ? await db
          .select({
            id: cards.id,
            number: cards.number,
            title: cards.title,
            dueAt: cards.dueAt,
            archived: sql<boolean>`${cards.archivedAt} is not null`,
            done: sql<boolean>`${boardColumns.kind} = 'done'`,
            prefix: boards.prefix,
            siteId: boards.siteId,
            assignees: sql<string[]>`coalesce((select array_agg(${cardAssignees.userId}) from ${cardAssignees} where ${cardAssignees.cardId} = ${cards.id}), '{}')`,
          })
          .from(cards)
          .innerJoin(boards, eq(boards.id, cards.boardId))
          .innerJoin(boardColumns, eq(boardColumns.id, cards.columnId))
          .where(and(inArray(boards.siteId, boardSites.map((a) => a.siteId)), isNotNull(cards.dueAt), sql`${cards.archivedAt} is null`))
          .limit(200)
      : [];
    const now = new Date();
    const inCalendar = new Set(written.filter((w) => w.source === "card").map((w) => `${w.prefix}-${w.cardNumber}`));

    return {
      configured: !!googleFromEnv(),
      link: link
        ? {
            accountEmail: link.accountEmail,
            status: link.status as "ok" | "revoked" | "error",
            lastError: link.lastError,
            lastSyncAt: link.lastSyncAt?.toISOString() ?? null,
            connectedAt: link.connectedAt.toISOString(),
            hasCalendar: !!link.calendarId,
            incidents: link.incidents,
            cards: link.cards,
            siteIds: link.siteIds ?? null,
            events: written.length,
          }
        : null,
      agenda: link
        ? {
            events: written
              .flatMap((w): { kind: "card" | "incident"; label: string; when: string; final: boolean; href: string }[] =>
                w.source === "card" && w.cardTitle && w.cardSite && visible.has(w.cardSite)
                  ? [{ kind: "card", label: label(w.cardTitle, w.cardSite), when: localDate(w.cardDue!), final: false, href: `/quadro?site=${w.cardSite}` }]
                  : w.source === "incident" && w.incTitle && w.incSite && visible.has(w.incSite)
                    ? [{ kind: "incident", label: label(w.incTitle, w.incSite), when: w.incOpened!.toISOString(), final: w.final, href: `/incidentes/${w.incId}` }]
                    : [],
              )
              .sort((a, b) => a.when.localeCompare(b.when)),
            // Cards with a date that are not (yet) there, and why. "a caminho" = goes in on the next sync.
            leftOut: dated
              .map((c) => {
                const key = `${c.prefix}-${c.number}`;
                const reason = cardLeftOut({
                  mode: link.cards as CardMode,
                  siteChosen: !link.siteIds || link.siteIds.includes(c.siteId),
                  done: c.done,
                  archived: c.archived,
                  assignees: c.assignees,
                  me: u.id,
                  dueAt: c.dueAt!,
                  now,
                });
                return { label: label(c.title, c.siteId), when: localDate(c.dueAt!), reason: reason ?? (inCalendar.has(key) ? null : "a caminho: entra na próxima sincronização") };
              })
              .filter((c): c is typeof c & { reason: string } => c.reason !== null)
              .sort((a, b) => a.when.localeCompare(b.when)),
          }
        : null,
      sites: access
        .filter((a) => a.permissions.includes("incidents.view") || a.permissions.includes("board.view"))
        .map((a) => ({ id: a.siteId, name: a.name, incidents: a.permissions.includes("incidents.view"), board: a.permissions.includes("board.view") })),
    };
  });

  app.put("/api/me/calendar", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const body = calendarBody.safeParse(request.body);
    if (!body.success || !Object.keys(body.data).length) return reply.status(400).send({ error: "INVALID", message: "Dados inválidos." });
    if (body.data.siteIds) {
      const mine = new Set((await accessFor(db, u.id)).map((a) => a.siteId));
      if (body.data.siteIds.some((id) => !mine.has(id))) return reply.status(400).send({ error: "INVALID", message: "Site que você não vê." });
    }
    // lastSyncAt null: the worker applies the change on its next round (~30 s).
    const res = await db
      .update(calendarLinks)
      .set({ ...body.data, lastSyncAt: null, updatedAt: new Date() })
      .where(eq(calendarLinks.userId, u.id))
      .returning({ userId: calendarLinks.userId });
    if (!res.length) return reply.status(409).send({ error: "NOT_CONNECTED", message: "Conecte o Google Agenda primeiro." });
    return { ok: true };
  });

  app.get("/api/me/calendar/connect", async (request, reply) => {
    const u = await sessionUser(request);
    if (!u) return reply.redirect(`${web()}/entrar`);
    const google = googleFromEnv();
    if (!google) return back(reply, "erro=nao-configurado");
    const nonce = randomBytes(16).toString("base64url");
    setStateCookie(reply, nonce, STATE_TTL_MS / 1000);
    return reply.redirect(authUrl(google, makeState(u.id, nonce), u.email));
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/api/calendar/google/callback", async (request, reply) => {
    const google = googleFromEnv();
    const nonce = cookieValue(request.headers.cookie, COOKIE);
    setStateCookie(reply, "", 0);
    if (!google) return back(reply, "erro=nao-configurado");
    if (request.query.error) return back(reply, "erro=cancelado");
    const u = await sessionUser(request);
    if (!u) return reply.redirect(`${web()}/entrar`);
    if (!request.query.code || !request.query.state || readState(request.query.state, nonce) !== u.id) return back(reply, "erro=sessao");

    let t: Awaited<ReturnType<typeof exchangeCode>>;
    try {
      t = await exchangeCode(google, request.query.code);
    } catch (e) {
      request.log.warn({ err: (e as Error).message }, "calendar: code exchange failed");
      return back(reply, "erro=google");
    }
    if (!t.calendarGranted) {
      void revokeToken(t.refreshToken ?? t.accessToken);
      return back(reply, "erro=permissao");
    }
    if (!t.refreshToken) return back(reply, "erro=google");

    const sealed = encryptSecret(keys()[0]!, t.refreshToken, secretContext.calendar(u.id));
    const [old] = await db.select().from(calendarLinks).where(eq(calendarLinks.userId, u.id));
    // Same Google account → keep the existing "Aero" calendar and its events; another account → start over.
    const sameAccount = !!old && old.accountEmail === t.email;
    const now = new Date();
    const values = { refreshToken: sealed, accountEmail: t.email, status: "ok", lastError: null, lastSyncAt: null, updatedAt: now, ...(sameAccount ? {} : { calendarId: null }) };
    await Promise.all([
      db
        .insert(calendarLinks)
        .values({ userId: u.id, ...values, connectedAt: now })
        .onConflictDoUpdate({ target: calendarLinks.userId, set: values }),
      sameAccount ? Promise.resolve() : db.delete(calendarEvents).where(eq(calendarEvents.userId, u.id)),
    ]);
    await logForUser(db, u.id, "calendar.connected");
    return back(reply, "conectado=1");
  });

  app.post("/api/me/calendar/sync", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const [link] = await db.select({ status: calendarLinks.status }).from(calendarLinks).where(eq(calendarLinks.userId, u.id));
    if (!link) return reply.status(409).send({ error: "NOT_CONNECTED", message: "Conecte o Google Agenda primeiro." });
    if (link.status === "revoked") return reply.status(409).send({ error: "RECONNECT", message: "O Google não aceita mais o acesso. Conecte de novo." });
    await db.update(calendarLinks).set({ status: "ok", lastError: null, lastSyncAt: null, updatedAt: new Date() }).where(eq(calendarLinks.userId, u.id));
    return { ok: true };
  });

  app.delete<{ Querystring: { apagarCalendario?: string } }>("/api/me/calendar", async (request, reply) => {
    const u = await requireUser(request, reply);
    if (!u) return;
    const [link] = await db.select().from(calendarLinks).where(eq(calendarLinks.userId, u.id));
    if (!link) return reply.status(204).send();
    let calendarDeleted = false;
    try {
      const refresh = openEnvelope<string>(keys(), link.refreshToken as Envelope, secretContext.calendar(u.id)).value;
      const google = googleFromEnv();
      if (google && request.query.apagarCalendario === "1" && link.calendarId) {
        try {
          const { accessToken } = await refreshAccess(google, refresh);
          await calendarApi(accessToken).deleteCalendar(link.calendarId);
          calendarDeleted = true;
        } catch (e) {
          request.log.warn({ err: (e as Error).message }, "calendar: could not delete the Aero calendar");
        }
      }
      await revokeToken(refresh);
    } catch {
      /* the envelope doesn't open (key rotated away): still forget it here */
    }
    await Promise.all([db.delete(calendarLinks).where(eq(calendarLinks.userId, u.id)), db.delete(calendarEvents).where(eq(calendarEvents.userId, u.id))]);
    await logForUser(db, u.id, "calendar.disconnected");
    return { ok: true, calendarDeleted };
  });
}
