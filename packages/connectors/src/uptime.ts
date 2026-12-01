/**
 * Uptime HTTP: scheduling and state rules (pure, shared by API and worker).
 * A single failed check never pages anyone: "down" needs FAILS_TO_DOWN in a row.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { HealthStatus } from "./types";
import type { ProbeResult } from "./http";

export const UPTIME_INTERVALS = [30, 60, 300] as const;
export type UptimeInterval = (typeof UPTIME_INTERVALS)[number];
export const FAILS_TO_DOWN = 2;
/** "Lento" needs this many slow answers in a row, and leaving it needs FAST_TO_RECOVER fast ones (no flapping at the limit). */
export const SLOW_TO_DEGRADED = 3;
export const FAST_TO_RECOVER = 2;
/** Max endpoints per site (keeps a free personal install cheap and polite). */
export const MAX_ENDPOINTS_PER_SITE = 20;

export interface UptimeConfig {
  url: string;
  intervalSec: UptimeInterval;
  expectStatus: number;
  timeoutMs: number;
  slowMs: number;
}

export const UPTIME_DEFAULTS: Omit<UptimeConfig, "url"> = { intervalSec: 60, expectStatus: 200, timeoutMs: 10_000, slowMs: 1500 };

/** Due when never checked, or when the interval has passed (2 s slack for the scheduler tick). */
export function isDue(lastCheckAt: Date | null, intervalSec: number, now: Date): boolean {
  if (!lastCheckAt) return true;
  return now.getTime() - lastCheckAt.getTime() >= intervalSec * 1000 - 2000;
}

export interface EndpointState {
  status: HealthStatus;
  failStreak: number;
  /** Slow answers in a row (only counts while not "lento"). */
  slowStreak?: number;
  /** Fast answers in a row (only counts while "lento"). */
  fastStreak?: number;
}

/**
 * Next state after a probe.
 *  - Failures count up and only flip to "down" at FAILS_TO_DOWN.
 *  - Any answer ends "down" (a slow answer still means it is up).
 *  - A site that answers right around the slow limit would flip lento ↔ normal every minute, so:
 *    becoming "lento" needs SLOW_TO_DEGRADED slow answers in a row, and leaving it needs
 *    FAST_TO_RECOVER fast answers in a row.
 */
export function nextState(prev: EndpointState, probe: Pick<ProbeResult, "status">): Required<EndpointState> & { changed: boolean } {
  const done = (status: HealthStatus, failStreak: number, slowStreak: number, fastStreak: number) => ({
    status,
    failStreak,
    slowStreak,
    fastStreak,
    changed: status !== prev.status,
  });
  if (probe.status === "down") {
    const failStreak = prev.failStreak + 1;
    return done(failStreak >= FAILS_TO_DOWN ? "down" : prev.status, failStreak, 0, 0);
  }
  const slow = probe.status === "degraded";
  if (prev.status === "degraded") {
    const fastStreak = slow ? 0 : (prev.fastStreak ?? 0) + 1;
    return done(fastStreak >= FAST_TO_RECOVER ? "healthy" : "degraded", 0, 0, fastStreak >= FAST_TO_RECOVER ? 0 : fastStreak);
  }
  const slowStreak = slow ? (prev.slowStreak ?? 0) + 1 : 0;
  return done(slowStreak >= SLOW_TO_DEGRADED ? "degraded" : "healthy", 0, slowStreak >= SLOW_TO_DEGRADED ? 0 : slowStreak, 0);
}

/** Percentage of successful checks (http.up = 1), rounded to 2 decimals; null without data. */
export function uptimePercent(upValues: readonly number[]): number | null {
  if (!upValues.length) return null;
  return Math.round((upValues.reduce((a, v) => a + v, 0) / upValues.length) * 10_000) / 100;
}

/** Plain-language status line for events and push ("Loja: fora do ar (HTTP 503)"). */
export function describeChange(name: string, state: HealthStatus, probe: Pick<ProbeResult, "error" | "latencyMs">): string {
  switch (state) {
    case "down":
      return `${name}: fora do ar${probe.error ? ` (${probe.error})` : ""}`;
    case "degraded":
      return `${name}: lento (${probe.latencyMs} ms)`;
    case "healthy":
      return `${name}: voltou ao normal (${probe.latencyMs} ms)`;
    default:
      return `${name}: ${state}`;
  }
}

/* ───────────── target safety (no probing the server's own network) ───────────── */

function isPrivateV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
function isPrivateV6(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateV4(v.slice(7));
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
}
export function isPrivateAddress(ip: string): boolean {
  return isIP(ip) === 6 ? isPrivateV6(ip) : isPrivateV4(ip);
}

export type TargetCheck = { ok: true } | { ok: false; error: string };

/**
 * Only http(s) to public addresses. Private, loopback and link-local targets are refused
 * unless allowPrivate (dev, or a self-hosted install monitoring its own network).
 */
export async function checkTarget(rawUrl: string, opts: { allowPrivate?: boolean; resolve?: (host: string) => Promise<string[]> } = {}): Promise<TargetCheck> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, error: "Endereço inválido. Use algo como https://seusite.com.br" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "Use um endereço http:// ou https://" };
  if (url.username || url.password) return { ok: false, error: "Não coloque usuário e senha no endereço; use um cabeçalho de autorização." };
  if (opts.allowPrivate) return { ok: true };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return { ok: false, error: "Endereços internos não podem ser monitorados." };
  const resolve = opts.resolve ?? (async (h: string) => (await lookup(h, { all: true })).map((a) => a.address));
  let ips: string[];
  try {
    ips = isIP(host) ? [host] : await resolve(host);
  } catch {
    return { ok: false, error: "Domínio não encontrado." };
  }
  if (!ips.length || ips.some(isPrivateAddress)) return { ok: false, error: "Endereços internos não podem ser monitorados." };
  return { ok: true };
}
