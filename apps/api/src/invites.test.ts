import { describe, expect, it } from "vitest";
import { checkAccept, emailMatches, hashInviteToken, inviteExpiry, maskEmail, newInviteToken } from "./invites";

const now = new Date("2026-11-25T12:00:00Z");
const pending = { status: "pending" as const, email: "Joao@Gmail.com", expiresAt: new Date("2026-12-02T12:00:00Z") };
const joao = { email: "joao@gmail.com", emailVerified: true };

describe("invite tokens", () => {
  it("stores only a hash that matches the raw token", () => {
    const { token, hash } = newInviteToken();
    expect(token).not.toEqual(hash);
    expect(hashInviteToken(token)).toEqual(hash);
    expect(newInviteToken().token).not.toEqual(token);
  });

  it("expiry follows the option chosen when inviting", () => {
    expect(inviteExpiry("48h", now).toISOString()).toBe("2026-11-27T12:00:00.000Z");
    expect(inviteExpiry("7d", now).toISOString()).toBe("2026-12-02T12:00:00.000Z");
    expect(inviteExpiry("30d", now).toISOString()).toBe("2026-12-25T12:00:00.000Z");
  });
});

describe("accepting", () => {
  it("accepts the invited, verified e-mail (case-insensitive)", () => {
    expect(checkAccept(pending, joao, now)).toEqual({ ok: true });
    expect(emailMatches(" JOAO@gmail.com ", "joao@gmail.com")).toBe(true);
  });

  it("rejects anyone else holding the link", () => {
    expect(checkAccept(pending, { email: "outro@gmail.com", emailVerified: true }, now)).toEqual({ ok: false, code: "EMAIL_MISMATCH" });
  });

  it("requires a verified e-mail", () => {
    expect(checkAccept(pending, { ...joao, emailVerified: false }, now)).toEqual({ ok: false, code: "EMAIL_NOT_VERIFIED" });
  });

  it("rejects expired, revoked, used and unknown invites", () => {
    expect(checkAccept({ ...pending, expiresAt: now }, joao, now)).toEqual({ ok: false, code: "EXPIRED" });
    expect(checkAccept({ ...pending, status: "revoked" }, joao, now)).toEqual({ ok: false, code: "REVOKED" });
    expect(checkAccept({ ...pending, status: "accepted" }, joao, now)).toEqual({ ok: false, code: "ALREADY_ACCEPTED" });
    expect(checkAccept(undefined, joao, now)).toEqual({ ok: false, code: "NOT_FOUND" });
  });
});

describe("masking", () => {
  it("keeps the e-mail recognisable without exposing it", () => {
    expect(maskEmail("joao.silva@gmail.com")).toBe("jo••••••••@gmail.com");
    expect(maskEmail("a@x.io")).toBe("a•@x.io");
  });
});
