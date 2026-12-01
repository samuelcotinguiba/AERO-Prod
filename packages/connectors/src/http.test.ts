import { describe, expect, it } from "vitest";
import { httpConnector, probe } from "./http";

const fakeFetch = (status: number, delayMs = 0) =>
  (async () => {
    await new Promise((r) => setTimeout(r, delayMs));
    return new Response(null, { status });
  }) as unknown as typeof fetch;

describe("http probe", () => {
  it("is healthy on expected status", async () => {
    expect((await probe("https://x.test", { fetchImpl: fakeFetch(200) })).status).toBe("healthy");
  });

  it("is down on unexpected status", async () => {
    const r = await probe("https://x.test", { fetchImpl: fakeFetch(503) });
    expect(r).toMatchObject({ status: "down", httpStatus: 503 });
  });

  it("is degraded when slow", async () => {
    const r = await probe("https://x.test", { fetchImpl: fakeFetch(200, 30), slowMs: 10 });
    expect(r.status).toBe("degraded");
  });

  it("is down on network error", async () => {
    const failing = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    expect((await probe("https://x.test", { fetchImpl: failing })).status).toBe("down");
  });
});

describe("http connector validate", () => {
  it("rejects empty and invalid endpoints", async () => {
    expect((await httpConnector.validate({ endpoints: [] })).ok).toBe(false);
    expect((await httpConnector.validate({ endpoints: [{ name: "a", url: "nope" }] })).ok).toBe(false);
    expect((await httpConnector.validate({ endpoints: [{ name: "a", url: "https://a.dev" }] })).ok).toBe(true);
  });
});
