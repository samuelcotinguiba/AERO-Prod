/**
 * Google Agenda as a notification channel (decisões 30/11).
 *
 * Least privilege: the only Calendar scope is `calendar.app.created`. The Aero creates its own
 * calendar ("Aero") and can only see and change that calendar and its events, never the rest of
 * the person's agenda. `openid email` only say which Google account authorized.
 *
 * What goes in:
 *  - incidents still open at sync time (critical, or warning and above), as a block from when they
 *    opened until now; when resolved, the block is closed at the resolution time and kept as history;
 *  - cards with a due date (mine or the whole board), as an all-day event on that date; done,
 *    archived or without a date → the event is removed.
 *
 * This file is pure rules + a thin REST client (fetch injectable, so tests never touch the network).
 */
import { createHash } from "node:crypto";

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.app.created";
export const GOOGLE_SCOPES = ["openid", "email", CALENDAR_SCOPE] as const;
export const CALENDAR_NAME = "Aero";
export const CALENDAR_TZ = "America/Sao_Paulo";

export const INCIDENT_MODES = ["off", "critical", "warning"] as const;
export const CARD_MODES = ["off", "mine", "all"] as const;
export type IncidentMode = (typeof INCIDENT_MODES)[number];
export type CardMode = (typeof CARD_MODES)[number];

/** At most this many calls to Google per person per sync (the rest waits for the next one). */
export const MAX_OPS_PER_SYNC = 40;
/** An open incident's block is stretched in steps of this size (so it isn't edited on every sync). */
export const OPEN_STEP_MS = 30 * 60_000;

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";

type Fetch = typeof fetch;

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** Same OAuth client as "Entrar com Google"; null when the owner hasn't set it up. */
export function googleFromEnv(env: Record<string, string | undefined> = process.env): GoogleClient | null {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  const origin = (env.BETTER_AUTH_URL ?? env.WEB_ORIGIN ?? "http://localhost:3000").replace(/\/+$/, "");
  return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri: `${origin}/api/calendar/google/callback` };
}

export function authUrl(c: GoogleClient, state: string, loginHint?: string): string {
  const q = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: c.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    // A refresh token, so the worker can write while nobody has the page open.
    access_type: "offline",
    // Ask again every time: Google only sends the refresh token on a fresh consent.
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  if (loginHint) q.set("login_hint", loginHint);
  return `${AUTH_URL}?${q}`;
}

/** What went wrong on Google's side, in categories the sync knows how to handle. */
export class GoogleError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** revoked: the person took access away (or the token expired) → reconnect. gone: not there anymore. */
    readonly reason: "revoked" | "gone" | "conflict" | "rate" | "other",
  ) {
    super(message);
  }
}

async function googleFail(res: Response, what: string): Promise<GoogleError> {
  let detail = "";
  try {
    const j = (await res.json()) as { error?: string | { message?: string }; error_description?: string };
    detail = typeof j.error === "string" ? `${j.error}${j.error_description ? `: ${j.error_description}` : ""}` : (j.error?.message ?? "");
  } catch {
    /* body isn't JSON */
  }
  const s = res.status;
  const reason = detail.startsWith("invalid_grant") || s === 401 ? "revoked" : s === 404 || s === 410 ? "gone" : s === 409 ? "conflict" : s === 429 || s === 403 ? "rate" : "other";
  return new GoogleError(`${what}: HTTP ${s}${detail ? ` (${detail.slice(0, 160)})` : ""}`, s, reason);
}

async function tokenCall(body: Record<string, string>, f: Fetch, what: string) {
  const res = await f(TOKEN_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  if (!res.ok) throw await googleFail(res, what);
  return (await res.json()) as { access_token: string; expires_in: number; refresh_token?: string; scope?: string; id_token?: string };
}

/** The e-mail inside Google's id_token. It came straight from Google's token endpoint over TLS, so no signature check is needed. */
export function emailFromIdToken(idToken: string | undefined): string | null {
  const part = idToken?.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { email?: unknown };
    return typeof claims.email === "string" ? claims.email : null;
  } catch {
    return null;
  }
}

export async function exchangeCode(c: GoogleClient, code: string, f: Fetch = fetch) {
  const t = await tokenCall({ code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: c.redirectUri, grant_type: "authorization_code" }, f, "troca do código");
  const scopes = (t.scope ?? "").split(" ");
  return {
    accessToken: t.access_token,
    expiresAt: Date.now() + t.expires_in * 1000,
    refreshToken: t.refresh_token ?? null,
    /** Google lets people untick a permission on the consent screen. */
    calendarGranted: scopes.includes(CALENDAR_SCOPE),
    email: emailFromIdToken(t.id_token),
  };
}

export async function refreshAccess(c: GoogleClient, refreshToken: string, f: Fetch = fetch) {
  const t = await tokenCall({ refresh_token: refreshToken, client_id: c.clientId, client_secret: c.clientSecret, grant_type: "refresh_token" }, f, "renovação do acesso");
  return { accessToken: t.access_token, expiresAt: Date.now() + t.expires_in * 1000 };
}

/** Best effort: the link is forgotten on our side even if Google can't be reached. */
export async function revokeToken(token: string, f: Fetch = fetch): Promise<boolean> {
  try {
    const res = await f(REVOKE_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }) });
    return res.ok;
  } catch {
    return false;
  }
}

export interface GoogleEvent {
  id?: string;
  summary: string;
  description: string;
  start: { dateTime: string; timeZone: string } | { date: string };
  end: { dateTime: string; timeZone: string } | { date: string };
  status?: "confirmed";
  transparency: "opaque" | "transparent";
  reminders: { useDefault: false; overrides: { method: "popup"; minutes: number }[] };
  source?: { title: string; url: string };
}

export function calendarApi(accessToken: string, f: Fetch = fetch) {
  const call = async <T>(method: string, path: string, what: string, body?: unknown): Promise<T | null> => {
    const res = await f(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${accessToken}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw await googleFail(res, what);
    return res.status === 204 ? null : ((await res.json()) as T);
  };
  const cal = (id: string) => `/calendars/${encodeURIComponent(id)}`;
  return {
    createCalendar: async () => (await call<{ id: string }>("POST", "/calendars", "criar o calendário", { summary: CALENDAR_NAME, description: "Incidentes e prazos do Aero. Atualizado sozinho.", timeZone: CALENDAR_TZ }))!.id,
    deleteCalendar: (id: string) => call("DELETE", cal(id), "apagar o calendário"),
    insertEvent: async (calendarId: string, ev: GoogleEvent) => (await call<{ id: string }>("POST", `${cal(calendarId)}/events`, "criar evento", ev))!.id,
    patchEvent: (calendarId: string, eventId: string, ev: GoogleEvent) => call("PATCH", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, "atualizar evento", ev),
    deleteEvent: (calendarId: string, eventId: string) => call("DELETE", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, "remover evento"),
  };
}
export type CalendarApi = ReturnType<typeof calendarApi>;

/* ───────────── what should be in the calendar (pure) ───────────── */

export type Source = "incident" | "card";

export interface IncidentInput {
  id: string;
  shortId: string;
  title: string;
  detail: string | null;
  severity: "info" | "warning" | "critical";
  status: "open" | "acknowledged" | "resolved";
  openedAt: Date;
  resolvedAt: Date | null;
  siteName: string;
}

export interface CardInput {
  id: string;
  /** e.g. LOJA-12 */
  key: string;
  title: string;
  dueAt: Date;
  siteName: string;
  boardHref: string;
}

export interface DesiredEvent {
  source: Source;
  sourceId: string;
  /** Deterministic id (Google accepts a-v and 0-9): creating twice is a conflict, not a duplicate. */
  eventId: string;
  event: GoogleEvent;
  hash: string;
  final: boolean;
}

export const SEVERITY_PT = { info: "informativo", warning: "atenção", critical: "crítico" } as const;

export function eventIdFor(source: Source, sourceId: string): string {
  return `aero${createHash("sha256").update(`${source}:${sourceId}`).digest("hex").slice(0, 40)}`;
}

const hashOf = (ev: GoogleEvent) => createHash("sha256").update(JSON.stringify(ev)).digest("hex").slice(0, 32);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** YYYY-MM-DD of an instant, in Brazil time. */
export function localDate(d: Date, tz = CALENDAR_TZ): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
function nextDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function incidentEvent(inc: IncidentInput, origin: string, now: Date): DesiredEvent {
  const resolved = inc.status === "resolved" && !!inc.resolvedAt;
  const start = inc.openedAt.getTime();
  // Open: up to the next 30-min step after now (edited at most every 30 min). Resolved: when it ended.
  const end = resolved ? Math.max(inc.resolvedAt!.getTime(), start + 5 * 60_000) : Math.max(Math.ceil(now.getTime() / OPEN_STEP_MS) * OPEN_STEP_MS, start + 15 * 60_000);
  const mark = resolved ? "✓" : inc.severity === "critical" ? "🔴" : "🟠";
  const url = `${origin}/incidentes/${inc.id}`;
  const event: GoogleEvent = {
    // What happened first, then where (the month view cuts long titles: the code goes in the description).
    summary: clip(`${mark} ${inc.title}${inc.siteName ? ` · ${inc.siteName}` : ""}${resolved ? " (resolvido)" : inc.status === "acknowledged" ? " (visto)" : ""}`, 200),
    description: [`${inc.shortId} · ${inc.siteName} · ${SEVERITY_PT[inc.severity]}${resolved ? " · resolvido" : ""}`, inc.detail ? clip(inc.detail, 600) : null, `Abrir no Aero: ${url}`].filter(Boolean).join("\n\n"),
    start: { dateTime: new Date(start).toISOString(), timeZone: CALENDAR_TZ },
    end: { dateTime: new Date(end).toISOString(), timeZone: CALENDAR_TZ },
    status: "confirmed",
    // Busy while it's open (it really takes your time); history doesn't block the agenda.
    transparency: resolved ? "transparent" : "opaque",
    // The push already rang; the calendar is for seeing it, not a second alarm.
    reminders: { useDefault: false, overrides: [] },
    source: { title: "Aero", url },
  };
  return { source: "incident", sourceId: inc.id, eventId: eventIdFor("incident", inc.id), event, hash: hashOf(event), final: resolved };
}

export function cardEvent(card: CardInput, origin: string): DesiredEvent {
  const date = localDate(card.dueAt);
  const url = `${origin}${card.boardHref}`;
  const event: GoogleEvent = {
    // What has to be done first, then the site; the card's code goes in the description.
    summary: clip(`📌 ${card.title}${card.siteName ? ` · ${card.siteName}` : ""}`, 200),
    description: [`Prazo do cartão ${card.key} · ${card.siteName}`, `Abrir no Aero: ${url}`].join("\n\n"),
    start: { date },
    end: { date: nextDay(date) },
    status: "confirmed",
    transparency: "transparent",
    // All-day: 15 h before midnight = 9 h of the day before.
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 * 60 }] },
    source: { title: "Aero", url },
  };
  return { source: "card", sourceId: card.id, eventId: eventIdFor("card", card.id), event, hash: hashOf(event), final: false };
}

/** Which open incidents a setting lets in. */
export function incidentAllowed(mode: IncidentMode, severity: IncidentInput["severity"]): boolean {
  if (mode === "off") return false;
  if (mode === "critical") return severity === "critical";
  return severity === "critical" || severity === "warning";
}

export interface ExistingEvent {
  source: Source;
  sourceId: string;
  eventId: string;
  hash: string;
  final: boolean;
  /** Last time we wrote it (for history: when the incident was closed). */
  updatedAt?: Date;
}

/** Resolved incidents stay in the calendar as history for this long, then are removed. */
export const HISTORY_DAYS = 30;

export interface SyncPlan {
  create: DesiredEvent[];
  update: DesiredEvent[];
  remove: ExistingEvent[];
}

/**
 * Turn "what should be there" + "what we put there" into calls.
 * - final rows (resolved incidents) are history: never touched again;
 * - an incident that only appears already resolved (opened and closed between two syncs) is not created;
 * - anything we put there that is no longer wanted (card done, setting off, site left) is removed;
 * - history (resolved incidents) leaves the calendar HISTORY_DAYS after it was closed.
 */
export function planSync(desired: DesiredEvent[], existing: ExistingEvent[], now = new Date()): SyncPlan {
  const key = (e: { source: Source; sourceId: string }) => `${e.source}:${e.sourceId}`;
  const have = new Map(existing.map((e) => [key(e), e]));
  const want = new Set(desired.map(key));
  const plan: SyncPlan = { create: [], update: [], remove: [] };
  for (const d of desired) {
    const e = have.get(key(d));
    if (!e) {
      if (!d.final) plan.create.push(d);
    } else if (!e.final && e.hash !== d.hash) plan.update.push(d);
  }
  const cutoff = now.getTime() - HISTORY_DAYS * 86_400_000;
  for (const e of existing) {
    if (!e.final && !want.has(key(e))) plan.remove.push(e);
    else if (e.final && e.updatedAt && e.updatedAt.getTime() < cutoff) plan.remove.push(e);
  }
  return plan;
}

export interface CardCheck {
  mode: CardMode;
  /** Card's site is among the chosen ones (or "all sites"). */
  siteChosen: boolean;
  done: boolean;
  archived: boolean;
  assignees: readonly string[];
  me: string;
  dueAt: Date;
  now: Date;
}

/**
 * Why a card with a due date is NOT in the calendar (null = it goes in). Same rule as the worker's query,
 * shown on Conta → Agenda so nobody has to guess.
 */
export function cardLeftOut(c: CardCheck): string | null {
  if (c.mode === "off") return "cartões desligados";
  if (!c.siteChosen) return "site fora da sua escolha";
  if (c.archived) return "arquivado";
  if (c.done) return "já está em Feito";
  if (c.mode === "mine" && c.assignees.length && !c.assignees.includes(c.me)) return "atribuído a outra pessoa";
  const day = 86_400_000;
  if (c.dueAt.getTime() < c.now.getTime() - 30 * day) return "prazo venceu há mais de 30 dias";
  if (c.dueAt.getTime() > c.now.getTime() + 365 * day) return "prazo daqui a mais de 1 ano";
  return null;
}
