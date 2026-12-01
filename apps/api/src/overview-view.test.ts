import { describe, expect, it } from "vitest";
import { bucketLabel, bucketStarts, buildTraffic, likePattern, parseCardCode } from "./overview-view";

const now = new Date("2026-12-01T15:40:00Z"); // 12:40 in São Paulo

describe("bucketStarts", () => {
  it("24 h in 10-minute blocks ending in the current one", () => {
    const s = bucketStarts("24h", now);
    expect(s).toHaveLength(144);
    expect(new Date(s.at(-1)!).toISOString()).toBe("2026-12-01T15:40:00.000Z");
    expect(new Date(s[0]!).toISOString()).toBe("2026-11-30T15:50:00.000Z");
  });

  it("30 days split at midnight in Brazil, not UTC", () => {
    const s = bucketStarts("30d", now);
    expect(s).toHaveLength(30);
    expect(new Date(s.at(-1)!).toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(bucketLabel("30d", s.at(-1)!)).toBe("01/12");
  });

  it("7 days in 6-hour blocks", () => {
    const s = bucketStarts("7d", now);
    expect(s).toHaveLength(28);
    expect(bucketLabel("7d", s.at(-1)!)).toBe("01/12 12h");
  });
});

describe("buildTraffic", () => {
  const h = (iso: string, name: string, total: number, p95 = 0) => ({ bucket: new Date(iso), name, total, p95 });

  it("7 d: adds counters from every provider and keeps the worst hourly latency", () => {
    const pts = buildTraffic(
      [
        h("2026-12-01T15:00:00Z", "render.requests", 120),
        h("2026-12-01T15:00:00Z", "supabase.requests", 30),
        h("2026-12-01T15:00:00Z", "http.latency_ms", 0, 210),
        h("2026-12-01T15:00:00Z", "http.latency_ms", 0, 480),
        h("2026-12-01T15:00:00Z", "cpu.percent", 99),
      ],
      "7d",
      now,
    );
    expect(pts.at(-1)).toMatchObject({ requests: 150, latency: 480 });
  });

  it("24 h: a spike or a failure at 12:30 shows in the 12:30 block, requests sit on the hour", () => {
    const raw = [
      { ts: new Date("2026-12-01T15:31:00Z"), name: "http.latency_ms", value: 2400 },
      { ts: new Date("2026-12-01T15:34:00Z"), name: "http.latency_ms", value: 300 },
      { ts: new Date("2026-12-01T15:35:00Z"), name: "http.up", value: 0 },
      { ts: new Date("2026-12-01T15:05:00Z"), name: "http.latency_ms", value: 120 },
    ];
    const pts = buildTraffic([h("2026-12-01T15:00:00Z", "render.requests", 60)], "24h", now, raw);
    const at = (iso: string) => pts.find((p) => p.ts === iso)!;
    expect(at("2026-12-01T15:30:00.000Z")).toMatchObject({ latency: 2400, down: true, label: "12:30", full: "01/12 12:30–12:40", reqSlot: false });
    expect(at("2026-12-01T15:00:00.000Z")).toMatchObject({ latency: 120, down: false, requests: 60, reqSlot: true });
    expect(at("2026-12-01T15:10:00.000Z")).toMatchObject({ latency: null, requests: null, reqSlot: false });
  });

  it("7 d marks a block where an endpoint was down (hourly minimum 0)", () => {
    const pts = buildTraffic([{ bucket: new Date("2026-12-01T13:00:00Z"), name: "http.up", total: 0, p95: 1, min: 0 }], "7d", now);
    expect(pts.filter((p) => p.down).map((p) => p.ts)).toEqual(["2026-12-01T09:00:00.000Z"]);
  });

  it("keeps each service apart and dates the tooltip", () => {
    const pts = buildTraffic(
      [
        { bucket: new Date("2026-12-01T15:00:00Z"), name: "render.requests", total: 7, p95: 0, source: "Render" },
        { bucket: new Date("2026-12-01T15:00:00Z"), name: "supabase.requests", total: 3, p95: 0, source: "Supabase" },
      ],
      "24h",
      now,
    );
    expect(pts.find((p) => p.reqSlot && p.requests !== null)).toMatchObject({ bySource: { Render: 7, Supabase: 3 }, requests: 10, full: "01/12 12:00–12:10" });
    // Midnight in Brazil shows the date on the axis.
    expect(pts.find((p) => p.full.startsWith("01/12 00:00"))?.label).toBe("01/12");
  });

  it("no data is a gap (null), never a fake zero", () => {
    const pts = buildTraffic([h("2026-12-01T15:00:00Z", "render.requests", 5)], "24h", now);
    expect(pts[0]).toMatchObject({ requests: null, latency: null });
  });

  it("hours fold into their 6-hour or daily block; older rows are left out", () => {
    const pts = buildTraffic(
      [h("2026-12-01T13:00:00Z", "render.requests", 10), h("2026-12-01T14:00:00Z", "render.requests", 15), h("2026-11-01T14:00:00Z", "render.requests", 999)],
      "30d",
      now,
    );
    expect(pts.at(-1)!.requests).toBe(25);
    expect(pts.reduce((a, p) => a + (p.requests ?? 0), 0)).toBe(25);
  });
});

describe("search helpers", () => {
  it("reads a card code in a few shapes", () => {
    expect(parseCardCode("TARC-12")).toEqual({ prefix: "TARC", n: 12 });
    expect(parseCardCode("loja 3")).toEqual({ prefix: "LOJA", n: 3 });
    expect(parseCardCode("loja3")).toEqual({ prefix: "LOJA", n: 3 });
    expect(parseCardCode("checkout")).toBeNull();
  });

  it("takes % and _ literally", () => {
    expect(likePattern(" 100%_ok ")).toBe("%100\\%\\_ok%");
  });
});
