import { describe, expect, it } from "vitest";
import { bellItems } from "./bell";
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
