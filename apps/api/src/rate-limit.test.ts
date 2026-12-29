import { describe, expect, it } from "vitest";
import { clientIp, createLimiter, kindOf, limitKey } from "./rate-limit";

describe("createLimiter", () => {
  it("lets the limit through, blocks the next one, and tells when to retry", () => {
    const l = createLimiter({ read: 3, write: 1 }, 60_000);
    const t = 1_000_000;
    expect([1, 2, 3].map(() => l.hit("1.2.3.4", "read", t).ok)).toEqual([true, true, true]);
    const fourth = l.hit("1.2.3.4", "read", t + 20_000);
    expect(fourth).toMatchObject({ ok: false, remaining: 0, retryAfter: 40 });
    // Another person isn't affected; writes count apart.
    expect(l.hit("5.6.7.8", "read", t).ok).toBe(true);
    expect(l.hit("1.2.3.4", "write", t).ok).toBe(true);
    expect(l.hit("1.2.3.4", "write", t).ok).toBe(false);
  });

  it("a new minute starts clean", () => {
    const l = createLimiter({ read: 1, write: 1 }, 60_000);
    expect(l.hit("ip", "read", 0).ok).toBe(true);
    expect(l.hit("ip", "read", 59_999).ok).toBe(false);
    expect(l.hit("ip", "read", 60_000).ok).toBe(true);
  });

  it("never keeps more than maxKeys entries", () => {
    const l = createLimiter({ read: 1, write: 1 }, 60_000, 3);
    for (let i = 0; i < 10; i++) l.hit(`ip${i}`, "read", 0);
    expect(l.size()).toBe(3);
  });
});

describe("kindOf / clientIp", () => {
  it("GET reads, the rest writes", () => {
    expect(kindOf("GET")).toBe("read");
    expect(kindOf("POST")).toBe("write");
    expect(kindOf("DELETE")).toBe("write");
  });

  it("trusts X-Forwarded-For only from the local proxy", () => {
    expect(clientIp("127.0.0.1", "200.1.2.3, 10.0.0.1")).toBe("200.1.2.3");
    expect(clientIp("::1", ["200.1.2.3"])).toBe("200.1.2.3");
    expect(clientIp("8.8.8.8", "1.1.1.1")).toBe("8.8.8.8");
    // production: the web container on the Docker network forwards; Caddy set the first address
    expect(clientIp("172.18.0.5", "200.1.2.3, 172.18.0.2")).toBe("200.1.2.3");
    expect(clientIp("::ffff:10.0.0.7", "200.1.2.3")).toBe("200.1.2.3");
    expect(clientIp("172.32.0.1", "1.1.1.1")).toBe("172.32.0.1"); // not private: never trust its header
    expect(clientIp("127.0.0.1", undefined)).toBe("127.0.0.1");
  });
});

describe("limitKey", () => {
  const cookie = (t: string) => `__Secure-better-auth.session_token=${t}; other=1`;
  it("pages rendered by the web container count per person, not all together", () => {
    const ana = limitKey("172.18.0.5", undefined, cookie("ana"));
    expect(ana).toMatch(/^ssr:/);
    expect(limitKey("172.18.0.5", undefined, cookie("bia"))).not.toBe(ana);
    expect(limitKey("127.0.0.1", undefined, cookie("ana"))).toBe(ana);
  });
  it("forwarded browser requests count per address, whatever the cookie says", () => {
    expect(limitKey("172.18.0.5", "200.1.2.3, 172.18.0.2", cookie("x"))).toBe("200.1.2.3");
    expect(limitKey("8.8.8.8", undefined, cookie("x"))).toBe("8.8.8.8");
  });
});
