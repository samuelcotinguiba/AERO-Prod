import { describe, expect, it } from "vitest";
import { bumpSyncStats, monthBr, rollCostHistory } from "./history";

describe("monthBr", () => {
  it("uses Brazil time: 01/12 at 01:00 UTC is still November", () => {
    expect(monthBr(new Date("2026-12-01T01:00:00Z"))).toBe("2026-11");
    expect(monthBr(new Date("2026-12-01T03:00:00Z"))).toBe("2026-12");
  });
});

describe("bumpSyncStats", () => {
  it("counts per month and keeps the last 3", () => {
    let s = bumpSyncStats(undefined, new Date("2026-12-06T12:00:00Z"), true);
    s = bumpSyncStats(s, new Date("2026-12-06T12:05:00Z"), false);
    expect(s).toEqual({ "2026-12": { ok: 1, failed: 1 } });
    s = { "2026-08": { ok: 1, failed: 0 }, "2026-09": { ok: 1, failed: 0 }, "2026-10": { ok: 1, failed: 0 }, ...s };
    expect(Object.keys(bumpSyncStats(s, new Date("2026-12-07T12:00:00Z"), true))).toEqual(["2026-09", "2026-10", "2026-12"]);
  });
});

describe("rollCostHistory", () => {
  const nov = { currency: "USD", monthToDate: 41.2, period: { start: "2026-11-01" } };
  const dec = { currency: "USD", monthToDate: 1.1, period: { start: "2026-12-01" } };
  it("same month: nothing kept", () => {
    expect(rollCostHistory([], nov, { ...nov, monthToDate: 42 })).toEqual([]);
  });
  it("month turned: the last value of the old month becomes its total", () => {
    expect(rollCostHistory([], nov, dec)).toEqual([{ month: "2026-11", total: 41.2, currency: "USD" }]);
  });
  it("replaces an existing month and keeps the last 12", () => {
    const old = Array.from({ length: 12 }, (_, i) => ({ month: `2025-${String(i + 1).padStart(2, "0")}`, total: i, currency: "USD" }));
    const out = rollCostHistory([...old, { month: "2026-11", total: 1, currency: "USD" }], nov, dec);
    expect(out).toHaveLength(12);
    expect(out.at(-1)).toEqual({ month: "2026-11", total: 41.2, currency: "USD" });
  });
  it("no summary on either side: unchanged", () => {
    expect(rollCostHistory(undefined, null, dec)).toEqual([]);
  });
});
