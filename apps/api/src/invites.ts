import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Validity options offered when inviting (chosen per invite). */
export const INVITE_TTL_HOURS = { "48h": 48, "7d": 24 * 7, "30d": 24 * 30 } as const;
export type InviteTtl = keyof typeof INVITE_TTL_HOURS;

/** Raw token goes in the e-mail link once; only its SHA-256 is stored. */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashInviteToken(token) };
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function inviteExpiry(ttl: InviteTtl, now = new Date()): Date {
  return new Date(now.getTime() + INVITE_TTL_HOURS[ttl] * 3_600_000);
}

export function isExpired(expiresAt: Date, now = new Date()): boolean {
  return expiresAt.getTime() <= now.getTime();
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Constant-time comparison of normalized e-mails. */
export function emailMatches(a: string, b: string): boolean {
  const x = Buffer.from(normalizeEmail(a));
  const y = Buffer.from(normalizeEmail(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** "joao.silva@gmail.com" → "jo•••••••@gmail.com" — enough to recognise, not to harvest. */
export function maskEmail(email: string): string {
  const [user = "", domain = ""] = normalizeEmail(email).split("@");
  const keep = user.slice(0, Math.min(2, user.length));
  return `${keep}${"•".repeat(Math.max(1, user.length - keep.length))}@${domain}`;
}

export type AcceptCheck =
  | { ok: true }
  | { ok: false; code: "NOT_FOUND" | "REVOKED" | "ALREADY_ACCEPTED" | "EXPIRED" | "EMAIL_MISMATCH" | "EMAIL_NOT_VERIFIED" };

/** Everything that must be true before a signed-in user may accept an invite. */
export function checkAccept(
  invite: { status: "pending" | "accepted" | "revoked" | "expired"; email: string; expiresAt: Date } | undefined,
  user: { email: string; emailVerified: boolean },
  now = new Date(),
): AcceptCheck {
  if (!invite) return { ok: false, code: "NOT_FOUND" };
  if (invite.status === "revoked") return { ok: false, code: "REVOKED" };
  if (invite.status === "accepted") return { ok: false, code: "ALREADY_ACCEPTED" };
  if (invite.status === "expired" || isExpired(invite.expiresAt, now)) return { ok: false, code: "EXPIRED" };
  if (!emailMatches(invite.email, user.email)) return { ok: false, code: "EMAIL_MISMATCH" };
  // Proves the person controls that inbox (otherwise anyone could sign up with a friend's address).
  if (!user.emailVerified) return { ok: false, code: "EMAIL_NOT_VERIFIED" };
  return { ok: true };
}
