import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, applyRulePatch, breaches, pushFor, pushForTokenExpiry, step, waitSec, type Rule, type WatchedResource } from "./alerts";
import { isAllowedPushEndpoint, normalizeSubject, pushHint, pushService } from "./push";

const rule = (key: string, over: Partial<Rule> = {}): Rule => {
  const d = DEFAULT_RULES.find((r) => r.key === key)!;
  return { id: `r-${key}`, enabled: true, ...d, ...over } as Rule;
};
const res = (over: Partial<WatchedResource> = {}): WatchedResource => ({ id: "x", name: "api.loja", kind: "http.endpoint", status: "healthy", lastSeenAt: null, ...over });
const now = new Date("2026-11-30T12:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000);

describe("conditions", () => {
  it("down/degraded follow the resource state, one alert per problem", () => {
    expect(breaches(rule("down"), res({ status: "down" }), now)).toBe(true);
    expect(breaches(rule("down"), res({ status: "degraded" }), now)).toBe(false);
    expect(breaches(rule("degraded"), res({ status: "down" }), now)).toBe(false); // already "Fora do ar"
    expect(breaches(rule("degraded"), res({ status: "degraded" }), now)).toBe(true);
    expect(breaches(rule("degraded"), res({ status: "healthy" }), now)).toBe(false);
  });
  it("sleeping, disabled or missing resources never alert", () => {
    expect(breaches(rule("down"), res({ status: "sleeping" }), now)).toBe(false);
    expect(breaches(rule("down", { enabled: false }), res({ status: "down" }), now)).toBe(false);
    expect(breaches(rule("down"), res({ status: "down", missing: true }), now)).toBe(false);
  });
  it("threshold: every sample in the window crosses, the window is covered and data is fresh", () => {
    const cpu = rule("cpu"); // > 85 for 10 min
    const s = (min: number, value: number) => ({ ts: ago(min), value });
    expect(breaches(cpu, res(), now, [s(15, 90), s(10, 92), s(5, 95)])).toBe(true);
    expect(breaches(cpu, res(), now, [s(15, 90), s(10, 50), s(5, 95)])).toBe(false); // one dip
    expect(breaches(cpu, res(), now, [s(5, 95)])).toBe(false); // too short to know
    expect(breaches(cpu, res(), now, [s(65, 90), s(60, 92), s(55, 95)])).toBe(false); // stale
    expect(breaches(cpu, res(), now, [])).toBe(false);
  });
  it("scope limits a rule to some kinds", () => {
    const l = rule("lambda_errors");
    expect(breaches(l, res({ kind: "lambda.function" }), now, [{ ts: ago(5), value: 9 }])).toBe(true);
    expect(breaches(l, res({ kind: "ec2.instance" }), now, [{ ts: ago(5), value: 9 }])).toBe(false);
  });
});

describe("open / resolve without duplicates", () => {
  it("opens at once when there is no wait", () => {
    expect(step(now, true, null, 0)).toEqual({ do: "open" });
  });
  it("waits forSec before opening, then opens once", () => {
    const wait = waitSec(rule("degraded")); // 300 s
    expect(step(now, true, null, wait)).toEqual({ do: "track", since: now });
    expect(step(now, true, { since: ago(2), fired: false, liveIncident: false }, wait)).toEqual({ do: "none" });
    expect(step(now, true, { since: ago(6), fired: false, liveIncident: false }, wait)).toEqual({ do: "open" });
    expect(step(now, true, { since: ago(9), fired: true, liveIncident: true }, wait)).toEqual({ do: "none" });
  });
  it("a short blip that clears before the wait never opens anything", () => {
    expect(step(now, false, { since: ago(1), fired: false, liveIncident: false }, 300)).toEqual({ do: "forget" });
  });
  it("resolves when the condition clears", () => {
    expect(step(now, false, { since: ago(9), fired: true, liveIncident: true }, 0)).toEqual({ do: "resolve" });
  });
  it("resolved by hand while still failing: not reopened until it clears first", () => {
    expect(step(now, true, { since: ago(9), fired: true, liveIncident: false }, 0)).toEqual({ do: "none" });
    expect(step(now, false, { since: ago(9), fired: true, liveIncident: false }, 0)).toEqual({ do: "forget" });
  });
});

describe("editing rules", () => {
  it("only changes what is allowed", () => {
    const out = applyRulePatch(rule("cpu"), { value: 70, forSec: 300, severity: "critical", enabled: false });
    expect(out).toEqual({ config: { metric: "cpu.percent", op: ">", value: 70, forSec: 300 }, severity: "critical", enabled: false });
    expect(applyRulePatch(rule("down"), { value: 1 }).config).toEqual({ status: "down", forSec: 0 });
  });
});

describe("push", () => {
  it("resolved replaces the opened notification (same tag) and is never urgent", () => {
    const inc = { id: "i1", title: "api fora do ar", severity: "critical" as const };
    const a = pushFor("opened", inc, "Loja", "s1");
    const b = pushFor("resolved", inc, "Loja", "s1");
    expect(a.title).toBe("Crítico · Loja");
    expect(b.title).toBe("Resolvido · Loja");
    expect(a.tag).toBe(b.tag);
    expect(b.resolved).toBe(true);
    expect(a.url).toBe(`/incidentes/${inc.id}`);
  });
  it("only sends to real push services (no SSRF through a fake subscription)", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QGx")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
    expect(isAllowedPushEndpoint("https://wns2-bl2p.notify.windows.com/w/?token=x")).toBe(true);
    for (const bad of [
      "http://fcm.googleapis.com/x",
      "https://localhost:4000/x",
      "https://169.254.169.254/latest",
      "https://fcm.googleapis.com.evil.com/x",
      "https://evilpush.apple.com.attacker.io/",
      "https://fcm.googleapis.com:8443/x",
      "nada",
    ])
      expect(isAllowedPushEndpoint(bad)).toBe(false);
  });
});

describe("push failures explained", () => {
  it("names the service and says what to do", () => {
    expect(pushService("web.push.apple.com")).toBe("Apple (Safari / iPhone)");
    expect(pushService("fcm.googleapis.com")).toMatch(/Google/);
    expect(pushHint('push recusado por web.push.apple.com (403): {"reason":"BadJwtToken"}')).toMatch(/VAPID_SUBJECT/);
    expect(pushHint("push recusado por fcm.googleapis.com (403): credentials")).toMatch(/desative e ative/);
  });
});

describe("VAPID contact", () => {
  it("accepts an e-mail with or without mailto:, refuses junk", () => {
    expect(normalizeSubject("voce@exemplo.com")).toBe("mailto:voce@exemplo.com");
    expect(normalizeSubject(" mailto:voce@exemplo.com ")).toBe("mailto:voce@exemplo.com");
    expect(normalizeSubject('"voce@exemplo.com"')).toBe("mailto:voce@exemplo.com");
    expect(normalizeSubject("https://aero.exemplo.com")).toBe("https://aero.exemplo.com");
    expect(normalizeSubject("")).toBeNull();
    expect(normalizeSubject("qualquer coisa")).toBeNull();
  });
});

describe("pushForTokenExpiry", () => {
  it("names the token, counts the days and opens Conta → Claude", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const p = pushForTokenExpiry({ id: "t1", name: "Claude Code no Mac", expiresAt: new Date("2026-12-14T12:00:00Z") }, now);
    expect(p).toMatchObject({ url: "/claude", tag: "mcp-token-t1", severity: "info" });
    expect(p.body).toContain('"Claude Code no Mac"');
    expect(p.body).toContain("em 6 dias");
    expect(pushForTokenExpiry({ id: "t1", name: "x", expiresAt: new Date("2026-12-08T20:00:00Z") }, now).body).toContain("em menos de 1 dia");
  });
});
