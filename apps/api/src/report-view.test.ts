import { describe, expect, it } from "vitest";
import { availability, currentMonth, incidentStats, maintenanceHours, minutesPt, monthRange, shiftMonth } from "./report-view";

describe("months in Brazil time", () => {
  it("December starts at 03:00 UTC on the 1st and ends at 03:00 UTC on Jan 1st", () => {
    const r = monthRange("2026-12")!;
    expect(r.start.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(r.end.toISOString()).toBe("2027-01-01T03:00:00.000Z");
    expect(monthRange("2026-13")).toBeNull();
    expect(monthRange("dez")).toBeNull();
  });

  it("the current month follows Brazil, not UTC, and months shift across years", () => {
    expect(currentMonth(new Date("2026-12-01T02:00:00Z"))).toBe("2026-11");
    expect(currentMonth(new Date("2026-12-01T04:00:00Z"))).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });
});

describe("availability", () => {
  it("weights by probes and estimates downtime", () => {
    // 59 hours always up, 1 hour half down.
    const a = availability([...Array.from({ length: 59 }, () => ({ avg: 1, samples: 60 })), { avg: 0.5, samples: 60 }]);
    expect(a.pct).toBe(99.17);
    expect(a.downMinutes).toBe(30);
    expect(a.hoursWithData).toBe(60);
  });

  it("no probes: unknown, not 100%", () => {
    expect(availability([])).toEqual({ pct: null, downMinutes: 0, hoursWithData: 0 });
  });
});

describe("incidentStats", () => {
  it("counts, average and longest only over resolved ones", () => {
    const t = (iso: string) => new Date(iso);
    const s = incidentStats([
      { severity: "critical", openedAt: t("2026-12-02T10:00:00Z"), resolvedAt: t("2026-12-02T10:10:00Z") },
      { severity: "warning", openedAt: t("2026-12-03T10:00:00Z"), resolvedAt: t("2026-12-03T10:50:00Z") },
      { severity: "critical", openedAt: t("2026-12-04T10:00:00Z"), resolvedAt: null },
    ]);
    expect(s).toEqual({ total: 3, critical: 2, warning: 1, info: 0, open: 1, mttrMinutes: 30, longestMinutes: 50 });
    expect(incidentStats([]).mttrMinutes).toBeNull();
  });
});

describe("maintenanceHours / minutesPt", () => {
  it("clips windows to the month", () => {
    const r = monthRange("2026-12")!;
    expect(
      maintenanceHours(
        [
          { startsAt: new Date("2026-11-30T23:00:00Z"), endsAt: new Date("2026-12-01T05:00:00Z") },
          { startsAt: new Date("2026-12-10T20:00:00Z"), endsAt: new Date("2026-12-10T21:30:00Z") },
        ],
        r,
      ),
    ).toBe(3.5);
  });

  it("reads durations in Portuguese", () => {
    expect(minutesPt(3)).toBe("3 min");
    expect(minutesPt(85)).toBe("1 h 25 min");
    expect(minutesPt(3120)).toBe("2 d 4 h");
  });
});

describe("general report helpers", async () => {
  const { compare, costForMonth, rankSites, sumBy, unstableResources } = await import("./report-view");
  it("compare gives the change in % only when the previous month has data", () => {
    expect(compare(120, 100)).toEqual({ cur: 120, prev: 100, change: 20 });
    expect(compare(5, 0).change).toBeNull();
    expect(compare(5, null).change).toBeNull();
    expect(compare(99.5, 99.9).change).toBe(-0.4);
  });
  it("sumBy adds per key", () => {
    expect([...sumBy([{ p: "a", v: 1 }, { p: "b", v: 2 }, { p: "a", v: 3 }], (r) => r.p, (r) => r.v)]).toEqual([["a", 4], ["b", 2]]);
  });
  it("rankSites: lowest availability first, unmeasured last, then incidents, then name", () => {
    const out = rankSites([
      { id: "1", name: "Blog", uptimePct: 99.9, incidents: 1 },
      { id: "2", name: "Loja", uptimePct: 98.1, incidents: 4 },
      { id: "3", name: "SaaS", uptimePct: null, incidents: 9 },
      { id: "4", name: "Agenda", uptimePct: 99.9, incidents: 3 },
      { id: "5", name: "Ateliê", uptimePct: undefined, incidents: null },
    ]);
    expect(out.map((r) => r.name)).toEqual(["Loja", "Agenda", "Blog", "SaaS", "Ateliê"]);
  });
  it("unstableResources counts downs, slowdowns and sleeps; ignores recoveries and unknown resources", () => {
    const names = new Map([
      ["r1", { name: "API", provider: "http" }],
      ["r2", { name: "Render web", provider: "render" }],
    ]);
    const out = unstableResources(
      [
        { resourceId: "r1", to: "down" },
        { resourceId: "r1", to: "healthy" },
        { resourceId: "r1", to: "down" },
        { resourceId: "r2", to: "sleeping" },
        { resourceId: "r2", to: "degraded" },
        { resourceId: "rX", to: "down" },
      ],
      names,
    );
    expect(out).toEqual([
      { id: "r1", name: "API", provider: "http", down: 2, degraded: 0, sleeping: 0 },
      { id: "r2", name: "Render web", provider: "render", down: 0, degraded: 1, sleeping: 1 },
    ]);
  });
  it("costForMonth: live summary for its month, kept total (approximate) for past ones", () => {
    const cost = { currency: "USD", monthToDate: 3.2, forecast: 14, byService: [{ name: "EC2", amount: 3 }], period: { start: "2026-12-01" } };
    const hist = [{ month: "2026-11", total: 12.4, currency: "USD" }];
    expect(costForMonth("2026-12", cost, hist)).toMatchObject({ total: 3.2, forecast: 14, approx: false });
    expect(costForMonth("2026-11", cost, hist)).toMatchObject({ total: 12.4, forecast: null, approx: true });
    expect(costForMonth("2026-10", cost, hist)).toBeNull();
  });
});
