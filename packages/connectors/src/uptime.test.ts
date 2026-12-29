import { describe, expect, it } from "vitest";
import { probe } from "./http";
import { checkTarget, describeChange, isDue, isPrivateAddress, nextState, uptimePercent } from "./uptime";

describe("uptime scheduling", () => {
  const now = new Date("2026-11-26T12:00:00Z");
  it("is due when never checked or past the interval", () => {
    expect(isDue(null, 60, now)).toBe(true);
    expect(isDue(new Date(now.getTime() - 59_000), 60, now)).toBe(true); // within slack
    expect(isDue(new Date(now.getTime() - 30_000), 60, now)).toBe(false);
    expect(isDue(new Date(now.getTime() - 300_000), 300, now)).toBe(true);
  });
});

describe("uptime state", () => {
  it("needs two failures in a row to go down", () => {
    let s = { status: "healthy" as const, failStreak: 0 } as ReturnType<typeof nextState>;
    s = nextState(s, { status: "down" });
    expect(s).toMatchObject({ status: "healthy", failStreak: 1, changed: false });
    s = nextState(s, { status: "down" });
    expect(s).toMatchObject({ status: "down", failStreak: 2, changed: true });
    s = nextState(s, { status: "down" });
    expect(s).toMatchObject({ status: "down", changed: false });
  });

  it("recovers on the first success and resets the streak", () => {
    const s = nextState({ status: "down", failStreak: 5 }, { status: "healthy" });
    expect(s).toMatchObject({ status: "healthy", failStreak: 0, changed: true });
    // A slow answer still means it is up again.
    expect(nextState({ status: "down", failStreak: 3 }, { status: "degraded" })).toMatchObject({ status: "healthy", failStreak: 0, slowStreak: 1, changed: true });
  });

  it("a single blip between successes never flips the state", () => {
    let s = nextState({ status: "healthy", failStreak: 0 }, { status: "down" });
    s = nextState(s, { status: "healthy" });
    expect(s).toMatchObject({ status: "healthy", failStreak: 0, changed: false });
  });

  it("only turns 'lento' after 3 slow answers in a row, and back after 2 fast ones (no flapping at the limit)", () => {
    let s = nextState({ status: "healthy", failStreak: 0 }, { status: "degraded" });
    s = nextState(s, { status: "degraded" });
    expect(s).toMatchObject({ status: "healthy", slowStreak: 2, changed: false });
    s = nextState(s, { status: "healthy" }); // one fast answer breaks the streak
    s = nextState(s, { status: "degraded" });
    s = nextState(s, { status: "degraded" });
    expect(s.status).toBe("healthy");
    s = nextState(s, { status: "degraded" });
    expect(s).toMatchObject({ status: "degraded", changed: true });
    s = nextState(s, { status: "healthy" });
    expect(s).toMatchObject({ status: "degraded", fastStreak: 1, changed: false });
    s = nextState(s, { status: "degraded" }); // slow again: recovery starts over
    s = nextState(s, { status: "healthy" });
    expect(s).toMatchObject({ status: "degraded", fastStreak: 1 });
    s = nextState(s, { status: "healthy" });
    expect(s).toMatchObject({ status: "healthy", fastStreak: 0, slowStreak: 0, changed: true });
  });

  it("the old flapping pattern (slow, fast, slow, fast…) never leaves 'normal'", () => {
    let s = nextState({ status: "healthy", failStreak: 0 }, { status: "healthy" });
    for (let i = 0; i < 20; i++) {
      s = nextState(s, { status: i % 2 ? "healthy" : "degraded" });
      expect(s.status).toBe("healthy");
    }
  });

  it("a site that is 'lento' and fails once stays 'lento'; failing twice is 'fora do ar'", () => {
    let s = nextState({ status: "degraded", failStreak: 0 }, { status: "down" });
    expect(s).toMatchObject({ status: "degraded", failStreak: 1, changed: false });
    s = nextState(s, { status: "down" });
    expect(s).toMatchObject({ status: "down", changed: true });
  });

  it("computes uptime and describes changes", () => {
    expect(uptimePercent([])).toBeNull();
    expect(uptimePercent([1, 1, 1, 0])).toBe(75);
    expect(uptimePercent(Array(9999).fill(1).concat([0]))).toBe(99.99);
    expect(describeChange("Loja", "down", { error: "HTTP 503 (esperado 200)", latencyMs: 80 })).toBe("Loja: fora do ar (HTTP 503 (esperado 200))");
    expect(describeChange("Loja", "healthy", { latencyMs: 120 })).toBe("Loja: voltou ao normal (120 ms)");
  });
});

describe("uptime target safety", () => {
  const pub = async () => ["93.184.215.14"];
  it("accepts public http(s)", async () => {
    expect(await checkTarget("https://lojadojoao.com.br", { resolve: pub })).toEqual({ ok: true });
  });
  it("refuses other protocols, credentials and private addresses", async () => {
    expect((await checkTarget("ftp://x.com", { resolve: pub })).ok).toBe(false);
    expect((await checkTarget("https://user:pw@x.com", { resolve: pub })).ok).toBe(false);
    expect((await checkTarget("http://localhost:3000")).ok).toBe(false);
    expect((await checkTarget("http://10.0.0.5")).ok).toBe(false);
    expect((await checkTarget("http://[::1]/")).ok).toBe(false);
    expect((await checkTarget("https://evil.test", { resolve: async () => ["192.168.0.10"] })).ok).toBe(false);
    expect((await checkTarget("https://gone.test", { resolve: async () => Promise.reject(new Error("ENOTFOUND")) })).ok).toBe(false);
  });
  it("allows private targets when configured", async () => {
    expect(await checkTarget("http://localhost:4000/health", { allowPrivate: true })).toEqual({ ok: true });
  });
  it("classifies addresses", () => {
    expect(["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"].every(isPrivateAddress)).toBe(true);
    expect(["8.8.8.8", "172.32.0.1", "2606:4700::1111"].some(isPrivateAddress)).toBe(false);
  });
});

describe("probe details", () => {
  it("explains failures in Portuguese and sends headers", async () => {
    let seen: HeadersInit | undefined;
    const f = (async (_u: string, init: RequestInit) => {
      seen = init.headers;
      return new Response(null, { status: 503 });
    }) as unknown as typeof fetch;
    const r = await probe("https://x.test", { fetchImpl: f, headers: { authorization: "Bearer t" } });
    expect(r.error).toBe("HTTP 503 (esperado 200)");
    expect((seen as Record<string, string>).authorization).toBe("Bearer t");
    const timeout = (async () => {
      throw Object.assign(new Error("t"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    expect((await probe("https://x.test", { fetchImpl: timeout })).error).toBe("tempo esgotado");
  });
});

describe("target safety while probing", () => {
  it("sees IPv4 hidden inside IPv6", () => {
    expect(["::ffff:7f00:1", "::ffff:a9fe:a9fe", "0:0:0:0:0:ffff:0a00:0001", "fe90::1", "::"].every(isPrivateAddress)).toBe(true);
    expect(isPrivateAddress("::ffff:808:808")).toBe(false);
  });
  it("refuses a mapped loopback typed as a URL", async () => {
    expect((await checkTarget("http://[::ffff:127.0.0.1]/")).ok).toBe(false);
  });

  const redirecting = (to: string, calls: { url: string; headers: Record<string, string> }[]) =>
    (async (u: string, init: RequestInit) => {
      calls.push({ url: String(u), headers: init.headers as Record<string, string> });
      return calls.length === 1 ? new Response(null, { status: 302, headers: { location: to } }) : new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
  const guard = (url: string) => checkTarget(url, { resolve: async (h) => [h === "inside.test" ? "10.0.0.7" : "93.184.216.34"] });

  it("does not follow a redirect to an internal address", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const r = await probe("https://x.test/", { fetchImpl: redirecting("http://inside.test:6379/", calls), checkUrl: guard });
    expect(r.status).toBe("down");
    expect(calls.map((c) => c.url)).toEqual(["https://x.test/"]);
  });
  it("rechecks the first address too (DNS changed after it was saved)", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    expect((await probe("https://inside.test/", { fetchImpl: redirecting("/", calls), checkUrl: guard })).status).toBe("down");
    expect(calls).toHaveLength(0);
  });
  it("follows public redirects, without leaking saved headers to another site", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const r = await probe("https://x.test/a", { fetchImpl: redirecting("https://y.test/b", calls), checkUrl: guard, headers: { "x-key": "s" } });
    expect(r.status).toBe("healthy");
    expect(calls[0]!.headers["x-key"]).toBe("s");
    expect(calls[1]!.headers["x-key"]).toBeUndefined();
  });
});
