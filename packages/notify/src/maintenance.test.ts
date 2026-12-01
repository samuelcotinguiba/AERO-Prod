import { describe, expect, it } from "vitest";
import { checkWindow, sitesInMaintenance } from "./maintenance";

const now = new Date("2026-12-01T22:00:00Z");
const at = (iso: string) => new Date(iso);

describe("sitesInMaintenance", () => {
  it("only windows covering now, start inclusive, end exclusive", () => {
    const s = sitesInMaintenance(
      [
        { siteId: "loja", startsAt: at("2026-12-01T21:30:00Z"), endsAt: at("2026-12-01T23:00:00Z") },
        { siteId: "blog", startsAt: at("2026-12-01T23:00:00Z"), endsAt: at("2026-12-02T00:00:00Z") },
        { siteId: "saas", startsAt: at("2026-12-01T20:00:00Z"), endsAt: at("2026-12-01T22:00:00Z") },
        { siteId: "agora", startsAt: now, endsAt: at("2026-12-01T22:30:00Z") },
      ],
      now,
    );
    expect([...s].sort()).toEqual(["agora", "loja"]);
  });
});

describe("checkWindow", () => {
  it("accepts a normal window and moves a past start to now", () => {
    expect(checkWindow(at("2026-12-01T22:10:00Z"), at("2026-12-01T23:00:00Z"), now)).toMatchObject({ ok: true });
    const r = checkWindow(at("2026-12-01T21:00:00Z"), at("2026-12-01T23:00:00Z"), now);
    expect(r.ok && r.startsAt).toEqual(now);
  });

  it("refuses ended, inverted, too long and invalid windows", () => {
    expect(checkWindow(at("2026-12-01T20:00:00Z"), at("2026-12-01T21:00:00Z"), now)).toMatchObject({ ok: false, error: "O fim precisa ser no futuro." });
    expect(checkWindow(at("2026-12-02T10:00:00Z"), at("2026-12-02T09:00:00Z"), now)).toMatchObject({ ok: false });
    expect(checkWindow(now, at("2026-12-09T23:00:00Z"), now)).toMatchObject({ ok: false });
    expect(checkWindow(new Date("x"), now, now)).toMatchObject({ ok: false, error: "Data inválida." });
  });
});
