/**
 * Requests per IP and per minute, in memory (one API process; good enough for one person + friends).
 * Login and account routes have their own, stricter limits in Better Auth (auth.ts).
 *
 *  - reads (GET/HEAD): 300 per minute;
 *  - writes (POST/PUT/PATCH/DELETE): 60 per minute.
 * Over the limit: 429 with Retry-After, and a message in Portuguese.
 */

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
  const local = ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
  const header = Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor;
  const first = header?.split(",")[0]?.trim();
  return local && first ? first : ip;
}
