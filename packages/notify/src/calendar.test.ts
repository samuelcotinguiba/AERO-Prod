import { describe, expect, it, vi } from "vitest";
import {
  CALENDAR_SCOPE,
  authUrl,
  calendarApi,
  cardLeftOut,
  cardEvent,
  emailFromIdToken,
  eventIdFor,
  exchangeCode,
  googleFromEnv,
  incidentAllowed,
  incidentEvent,
  localDate,
  planSync,
  refreshAccess,
  type IncidentInput,
} from "./calendar";

const origin = "https://aero.exemplo.com";
const inc = (over: Partial<IncidentInput> = {}): IncidentInput => ({
  id: "22f48f88-ca92-43bc-b12c-289f1bbb8aec",
  shortId: "INC-22F4",
  title: "Serviço desligado está fora do ar",
  detail: "Não respondeu em 3 checagens.",
  severity: "critical",
  status: "open",
  openedAt: new Date("2026-11-30T12:10:00Z"),
  resolvedAt: null,
  siteName: "Loja",
  ...over,
});
const card = { id: "0b8f3a52-8f62-4a43-9d0c-2f5b8e1a7c11", key: "LOJA-12", title: "Renovar domínio", dueAt: new Date("2026-12-05T15:00:00Z"), siteName: "Loja", boardHref: "/quadro?site=x&cartao=LOJA-12" };

describe("googleFromEnv / authUrl", () => {
  it("is off without both keys, and the callback sits on the app's own origin", () => {
    expect(googleFromEnv({ GOOGLE_CLIENT_ID: "x" })).toBeNull();
    const c = googleFromEnv({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s", BETTER_AUTH_URL: "http://localhost:3000/" });
    expect(c?.redirectUri).toBe("http://localhost:3000/api/calendar/google/callback");
  });

  it("asks only for the app-created-calendar scope, offline, with fresh consent", () => {
    const u = new URL(authUrl({ clientId: "id", clientSecret: "s", redirectUri: "http://l/cb" }, "st"));
    expect(u.searchParams.get("scope")).toBe(`openid email ${CALENDAR_SCOPE}`);
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("scope")).not.toContain("auth/calendar ");
  });
});

describe("token calls", () => {
  const client = { clientId: "id", clientSecret: "s", redirectUri: "http://l/cb" };
  const idToken = `x.${Buffer.from(JSON.stringify({ email: "pessoa@gmail.com" })).toString("base64url")}.y`;

  it("reads the refresh token, the granted scope and the e-mail", async () => {
    const f = vi.fn(async () => Response.json({ access_token: "a", expires_in: 3600, refresh_token: "r", scope: `openid ${CALENDAR_SCOPE}`, id_token: idToken }));
    const t = await exchangeCode(client, "code", f as unknown as typeof fetch);
    expect(t).toMatchObject({ refreshToken: "r", calendarGranted: true, email: "pessoa@gmail.com" });
  });

  it("notices when the person unticked the calendar permission", async () => {
    const f = async () => Response.json({ access_token: "a", expires_in: 3600, refresh_token: "r", scope: "openid email" });
    expect((await exchangeCode(client, "c", f as unknown as typeof fetch)).calendarGranted).toBe(false);
  });

  it("invalid_grant means access was taken away (reconnect)", async () => {
    const f = async () => Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 });
    await expect(refreshAccess(client, "r", f as unknown as typeof fetch)).rejects.toMatchObject({ reason: "revoked" });
  });

  it("bad id tokens give no e-mail instead of throwing", () => {
    expect(emailFromIdToken(undefined)).toBeNull();
    expect(emailFromIdToken("a.%%%.b")).toBeNull();
  });
});

describe("calendarApi", () => {
  it("sends the bearer token and maps 404/409 to reasons", async () => {
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).authorization).toBe("Bearer tok");
      return String(url).endsWith("/events") ? Response.json({ error: { message: "duplicate" } }, { status: 409 }) : new Response(null, { status: 404 });
    });
    const api = calendarApi("tok", f as unknown as typeof fetch);
    await expect(api.insertEvent("c@group", cardEvent(card, origin).event)).rejects.toMatchObject({ reason: "conflict" });
    await expect(api.deleteEvent("c@group", "e1")).rejects.toMatchObject({ reason: "gone" });
    expect(String(f.mock.calls[1]![0])).toContain("/calendars/c%40group/events/e1");
  });
});

describe("incidentEvent", () => {
  it("an open incident is a busy block from opening to the next half hour, with a link and no alarm", () => {
    const e = incidentEvent(inc(), origin, new Date("2026-11-30T12:41:00Z"));
    expect(e.event.summary).toBe("🔴 Serviço desligado está fora do ar · Loja");
    expect(e.event.start).toEqual({ dateTime: "2026-11-30T12:10:00.000Z", timeZone: "America/Sao_Paulo" });
    expect(e.event.end).toEqual({ dateTime: "2026-11-30T13:00:00.000Z", timeZone: "America/Sao_Paulo" });
    expect(e.event.transparency).toBe("opaque");
    expect(e.event.reminders.overrides).toEqual([]);
    expect(e.event.description).toContain(`${origin}/incidentes/${inc().id}`);
    expect(e.event.description).toContain("INC-22F4");
    expect(e.final).toBe(false);
  });

  it("doesn't change (same hash) inside the same half hour, so Google isn't called every sync", () => {
    const a = incidentEvent(inc(), origin, new Date("2026-11-30T12:41:00Z"));
    const b = incidentEvent(inc(), origin, new Date("2026-11-30T12:58:00Z"));
    const c = incidentEvent(inc(), origin, new Date("2026-11-30T13:02:00Z"));
    expect(a.hash).toBe(b.hash);
    expect(c.hash).not.toBe(a.hash);
  });

  it("resolved closes at the resolution time, frees the agenda and becomes history", () => {
    const e = incidentEvent(inc({ status: "resolved", resolvedAt: new Date("2026-11-30T12:52:00Z") }), origin, new Date("2026-11-30T14:00:00Z"));
    expect(e.event.summary).toBe("✓ Serviço desligado está fora do ar · Loja (resolvido)");
    expect(e.event.end).toMatchObject({ dateTime: "2026-11-30T12:52:00.000Z" });
    expect(e.event.transparency).toBe("transparent");
    expect(e.final).toBe(true);
  });

  it("a warning is orange and says when it was seen", () => {
    expect(incidentEvent(inc({ severity: "warning", status: "acknowledged" }), origin, new Date("2026-11-30T12:20:00Z")).event.summary).toMatch(/^🟠 .*\(visto\)$/);
  });
});

describe("cardEvent", () => {
  it("is an all-day event on the due date in Brazil time, reminded at 9 h the day before", () => {
    const e = cardEvent(card, origin);
    expect(e.event.start).toEqual({ date: "2026-12-05" });
    expect(e.event.end).toEqual({ date: "2026-12-06" });
    expect(e.event.reminders.overrides).toEqual([{ method: "popup", minutes: 900 }]);
    expect(e.event.summary).toBe("📌 Renovar domínio · Loja");
  });

  it("uses the Brazilian date near midnight UTC", () => {
    expect(localDate(new Date("2026-12-06T01:30:00Z"))).toBe("2026-12-05");
    expect(cardEvent({ ...card, dueAt: new Date("2026-12-31T12:00:00Z") }, origin).event.end).toEqual({ date: "2027-01-01" });
  });
});

describe("eventIdFor / incidentAllowed", () => {
  it("ids are stable and only use Google's allowed characters", () => {
    const id = eventIdFor("card", card.id);
    expect(id).toBe(eventIdFor("card", card.id));
    expect(id).not.toBe(eventIdFor("incident", card.id));
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
  });

  it("filters by severity", () => {
    expect(incidentAllowed("off", "critical")).toBe(false);
    expect(incidentAllowed("critical", "warning")).toBe(false);
    expect(incidentAllowed("warning", "warning")).toBe(true);
    expect(incidentAllowed("warning", "info")).toBe(false);
  });
});

describe("planSync", () => {
  const now = new Date("2026-11-30T12:41:00Z");
  const open = incidentEvent(inc(), origin, now);
  const c = cardEvent(card, origin);
  const row = (d: typeof open, over = {}) => ({ source: d.source, sourceId: d.sourceId, eventId: d.eventId, hash: d.hash, final: d.final, ...over });

  it("creates new, updates changed, leaves equal alone", () => {
    const p = planSync([open, c], [row(c, { hash: "old" })]);
    expect(p.create).toEqual([open]);
    expect(p.update).toEqual([c]);
    expect(p.remove).toEqual([]);
    expect(planSync([open], [row(open)])).toEqual({ create: [], update: [], remove: [] });
  });

  it("removes what is no longer wanted (card done, setting off)", () => {
    expect(planSync([], [row(c)]).remove).toHaveLength(1);
  });

  it("never touches history, and never creates an incident that was already over", () => {
    const resolved = incidentEvent(inc({ status: "resolved", resolvedAt: now }), origin, now);
    expect(planSync([resolved], [])).toEqual({ create: [], update: [], remove: [] });
    expect(planSync([], [row(resolved)])).toEqual({ create: [], update: [], remove: [] });
    expect(planSync([open], [row(resolved)])).toEqual({ create: [], update: [], remove: [] });
    // Open → resolved: one last update closes the block.
    expect(planSync([resolved], [row(open)]).update).toEqual([resolved]);
  });

  it("history leaves the calendar 30 days after the incident closed", () => {
    const resolved = incidentEvent(inc({ status: "resolved", resolvedAt: now }), origin, now);
    const at = (d: string) => planSync([], [row(resolved, { updatedAt: new Date(d) })], new Date("2026-12-31T12:00:00Z")).remove.length;
    expect(at("2026-12-10T12:00:00Z")).toBe(0);
    expect(at("2026-11-20T12:00:00Z")).toBe(1);
  });
});

describe("cardLeftOut", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const base = { mode: "mine" as const, siteChosen: true, done: false, archived: false, assignees: [] as string[], me: "u1", dueAt: new Date("2026-12-03T15:00:00Z"), now };

  it("'mine' takes my cards and the ones nobody took", () => {
    expect(cardLeftOut(base)).toBeNull();
    expect(cardLeftOut({ ...base, assignees: ["u1", "u2"] })).toBeNull();
    expect(cardLeftOut({ ...base, assignees: ["u2"] })).toBe("atribuído a outra pessoa");
    expect(cardLeftOut({ ...base, mode: "all", assignees: ["u2"] })).toBeNull();
  });

  it("explains every other reason", () => {
    expect(cardLeftOut({ ...base, mode: "off" })).toBe("cartões desligados");
    expect(cardLeftOut({ ...base, siteChosen: false })).toBe("site fora da sua escolha");
    expect(cardLeftOut({ ...base, done: true })).toBe("já está em Feito");
    expect(cardLeftOut({ ...base, archived: true })).toBe("arquivado");
    expect(cardLeftOut({ ...base, dueAt: new Date("2026-10-01T12:00:00Z") })).toMatch(/30 dias/);
  });
});
