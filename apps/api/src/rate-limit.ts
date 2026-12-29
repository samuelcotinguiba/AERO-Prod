/**
 * Requests per IP and per minute, in memory (one API process; good enough for one person + friends).
 * Login and account routes have their own, stricter limits in Better Auth (auth.ts).
 *
 *  - reads (GET/HEAD): 300 per minute;
 *  - writes (POST/PUT/PATCH/DELETE): 60 per minute.
 * Over the limit: 429 with Retry-After, and a message in Portuguese.
 */
import { createHash } from "node:crypto";

export const LIMITS = { read: 300, write: 60 } as const;
export const WINDOW_MS = 60_000;

export type Kind = keyof typeof LIMITS;

export interface Verdict {
  ok: boolean;
  remaining: number;
  /** Seconds until the window resets (for Retry-After). */
  retryAfter: number;
}

export function kindOf(method: string): Kind {
  return method === "GET" || method === "HEAD" || method === "OPTIONS" ? "read" : "write";
}

/**
 * Fixed one-minute windows per key. `hit` counts one request and says whether it passes.
 * Old windows are dropped as they're met, and the map is capped so it can't grow without end.
 */
export function createLimiter(limits: Record<Kind, number> = LIMITS, windowMs = WINDOW_MS, maxKeys = 50_000) {
  const buckets = new Map<string, { start: number; count: number }>();
  return {
    hit(key: string, kind: Kind, now = Date.now()): Verdict {
      const k = `${kind}|${key}`;
      let b = buckets.get(k);
      if (!b || now - b.start >= windowMs) {
        b = { start: now, count: 0 };
        buckets.set(k, b);
        if (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value!);
      }
      b.count++;
      const limit = limits[kind];
      return { ok: b.count <= limit, remaining: Math.max(0, limit - b.count), retryAfter: Math.max(1, Math.ceil((b.start + windowMs - now) / 1000)) };
    },
    size: () => buckets.size,
  };
}

/**
 * Who is asking. Behind the web app's proxy (same machine) the real client is the first
 * X-Forwarded-For entry; from anywhere else that header could be forged, so the socket address wins.
 */
export function clientIp(socketIp: string | undefined, forwardedFor: string | string[] | undefined): string {
  const ip = socketIp ?? "unknown";
  // The web app forwards /api/*: from this machine in development, from the Docker network in production
  // (the API port is never published there, so only the web container can reach it).
  const local = ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1" || isPrivate(ip);
  const header = Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor;
  const first = header?.split(",")[0]?.trim();
  return local && first ? first : ip;
}

/**
 * The rate limit key. Pages rendered by the web server call with its own address (this machine in development,
 * the Docker network in production) and no X-Forwarded-For: those count per session, or everyone would share one limit.
 */
export function limitKey(socketIp: string | undefined, forwardedFor: string | string[] | undefined, cookie: string | undefined): string {
  const ip = clientIp(socketIp, forwardedFor);
  const session = /better-auth\.session_token=([^;]+)/.exec(cookie ?? "")?.[1];
  const fromWebServer = !forwardedFor?.length && (ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1" || isPrivate(ip));
  return fromWebServer && session ? `ssr:${createHash("sha256").update(session).digest("hex").slice(0, 16)}` : ip;
}

/** RFC 1918 addresses (Docker networks), IPv4 or IPv4-mapped IPv6. */
function isPrivate(ip: string): boolean {
  const m = /^(?:::ffff:)?(\d+)\.(\d+)\.\d+\.\d+$/.exec(ip);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
