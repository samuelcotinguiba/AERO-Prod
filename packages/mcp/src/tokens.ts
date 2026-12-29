/**
 * Personal aero-mcp tokens (Parte 6d): "aero_mcp_" + 32 random bytes (base64url). Only the SHA-256 is stored;
 * the token itself is shown once. A token is long and random, so a plain hash (no salt) is the standard choice.
 */
import { createHash, randomBytes } from "node:crypto";

export const TOKEN_PREFIX = "aero_mcp_";
const SHAPE = /^aero_mcp_[A-Za-z0-9_-]{43}$/;

/** Validity choices on the screen (days); 0 = never expires. */
export const TOKEN_DAYS = [30, 90, 365, 0] as const;
export const MAX_TOKENS_PER_USER = 10;
/** Warn (on screen, and by push from the worker) this many days before a token expires. */
export const EXPIRY_WARN_DAYS = 7;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const isTokenShape = (token: string) => SHAPE.test(token);

export function newToken() {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashToken(token), prefix: `${token.slice(0, TOKEN_PREFIX.length + 4)}…` };
}

/** "Bearer aero_mcp_…" → the token, or null when absent or not shaped like one (no DB lookup then). */
export function bearerToken(header: string | undefined): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "");
  return m && isTokenShape(m[1]!) ? m[1]! : null;
}

/** Why a stored token can't be used now, or null. */
export function tokenProblem(t: { revokedAt: Date | null; expiresAt: Date | null }, now = new Date()): "revoked" | "expired" | null {
  if (t.revokedAt) return "revoked";
  if (t.expiresAt && t.expiresAt <= now) return "expired";
  return null;
}
