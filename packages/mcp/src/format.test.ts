import { describe, expect, it } from "vitest";
import { downsample, estimateTokens, fit, pickFields, round, safeMeta, stableStringify, stats } from "./format";

describe("stableStringify", () => {
  it("sorts keys at every level, so equal data serializes equally", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: [{ y: 1, x: 2 }] } })).toBe('{"a":{"c":[{"x":2,"y":1}],"d":2},"b":1}');
    expect(stableStringify({ a: 1, b: 2 })).toBe(stableStringify({ b: 2, a: 1 }));
  });
  it("drops undefined values", () => {
    expect(stableStringify({ a: undefined, b: null })).toBe('{"b":null}');
  });
});

describe("round", () => {
  it("keeps 3 significant digits", () => {
    expect(round(0.123456)).toBe(0.123);
    expect(round(1234.56)).toBe(1235);
    expect(round(12.3456)).toBe(12.3);
    expect(round(0)).toBe(0);
    expect(round(Number.NaN)).toBe(0);
  });
});

describe("stats", () => {
  it("min/avg/p95/max/n", () => {
    const s = stats(Array.from({ length: 100 }, (_, i) => i + 1))!;
    expect(s).toEqual({ avg: 50.5, max: 100, min: 1, n: 100, p95: 95 });
  });
  it("null without data", () => {
    expect(stats([])).toBeNull();
  });
});

describe("downsample", () => {
  const start = new Date("2026-12-03T10:00:00Z");
  const end = new Date("2026-12-03T12:00:00Z");
  it("at most 24 points, keeping each bucket's peak", () => {
    const pts = Array.from({ length: 240 }, (_, i) => ({ ts: new Date(start.getTime() + i * 30_000), value: i === 100 ? 999 : 10 }));
    const out = downsample(pts, start, end);
    expect(out.length).toBeLessThanOrEqual(24);
    expect(Math.max(...out.map((p) => p.max))).toBe(999);
  });
  it("skips empty buckets and points outside the window", () => {
    const out = downsample([{ ts: new Date("2026-12-03T09:00:00Z"), value: 5 }, { ts: start, value: 7 }], start, end);
    expect(out).toEqual([{ avg: 7, max: 7, ts: "2026-12-03T10:00Z" }]);
  });
});

describe("safeMeta", () => {
  it("keeps plain facts and drops secret-like keys, objects and tokens", () => {
    const meta = {
      url: "https://loja.example.com/health",
      plan: "free",
      instances: 1,
      headers: { iv: "x", data: "sealed" },
      authorization: "Bearer abc",
      apiKey: "zzz",
      note: "sk-ant-abcdef",
      list: [1, 2],
    };
    expect(safeMeta(meta)).toEqual({ instances: 1, plan: "free", url: "https://loja.example.com/health" });
  });
  it("empty for non-objects", () => {
    expect(safeMeta(null)).toEqual({});
    expect(safeMeta([1])).toEqual({});
  });
});

describe("pickFields", () => {
  it("only the requested top-level fields", () => {
    expect(pickFields({ a: 1, b: 2, c: 3 }, ["a", "c", "zz"])).toEqual({ a: 1, c: 3 });
    expect(pickFields({ a: 1 }, [])).toEqual({ a: 1 });
  });
});

describe("fit", () => {
  it("returns the answer untouched when it fits", () => {
    expect(fit({ a: 1 }, 100)).toBe('{"a":1}');
  });
  it("drops list items from the end with truncated + next_cursor", () => {
    const items = Array.from({ length: 200 }, (_, i) => ({ id: `res-${i}`, name: `Recurso número ${i}` }));
    const json = fit({ items }, 300, { listKey: "items", offset: 50 });
    const out = JSON.parse(json);
    expect(estimateTokens(json)).toBeLessThanOrEqual(300);
    expect(out.truncated).toBe(true);
    expect(out.next_cursor).toBe(50 + out.items.length);
    expect(out.items[0].id).toBe("res-0");
  });
  it("shortens long strings when there is no list", () => {
    const out = JSON.parse(fit({ detail: "x".repeat(5000) }, 100));
    expect(out.truncated).toBe(true);
    expect(out.detail.length).toBeLessThanOrEqual(200);
  });
});
