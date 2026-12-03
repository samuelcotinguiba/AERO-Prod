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
