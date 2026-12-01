import { describe, expect, it } from "vitest";
import { bellItems, fromApi } from "./bell";
import type { Incident } from "./mock";

const inc = (id: string, severity: Incident["severity"], status: Incident["status"]): Incident => ({ id, siteId: "s", title: id, detail: "", provider: "p", resource: "r", severity, status, startedAt: "", duration: "" });

describe("bellItems", () => {
  it("open first, critical first, then seen, then resolved; at most 4", () => {
    const list = [inc("r1", "critical", "resolved"), inc("w-open", "warning", "open"), inc("c-seen", "critical", "acknowledged"), inc("c-open", "critical", "open"), inc("i-open", "info", "open"), inc("r2", "warning", "resolved")];
    expect(bellItems(list).map((i) => i.id)).toEqual(["c-open", "w-open", "i-open", "c-seen"]);
  });

  it("fills with recent resolved ones when little is open", () => {
    expect(bellItems([inc("r1", "warning", "resolved"), inc("o", "info", "open")]).map((i) => i.id)).toEqual(["o", "r1"]);
  });
});

describe("fromApi", () => {
  it("keeps the link to the incident and says how long", () => {
    const now = new Date("2026-12-01T12:00:00Z").getTime();
    const [open, done] = fromApi(
      [
        { id: "u1", shortId: "INC-1", siteId: "s", site: "Loja", title: "Fora do ar", severity: "critical", status: "open", resource: "api", provider: "render", openedAt: "2026-12-01T10:30:00Z", resolvedAt: null },
        { id: "u2", shortId: "INC-2", siteId: "s", site: "Loja", title: "Lento", severity: "warning", status: "resolved", resource: "api", provider: "render", openedAt: "2026-12-01T11:00:00Z", resolvedAt: "2026-12-01T11:12:00Z" },
      ],
      now,
    );
    expect(open).toMatchObject({ href: "/incidentes/u1", duration: "1 h 30 min" });
    expect(done!.duration).toBe("durou 12 min");
  });
});
