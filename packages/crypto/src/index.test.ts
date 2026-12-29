import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, loadMasterKeys, openEnvelope, parseMasterKey, reencrypt, secretContext } from "./index";

describe("envelope encryption", () => {
  const master = randomBytes(32);

  it("round-trips a credential object", () => {
    const creds = { accessKeyId: "AKIA...", secretAccessKey: "s3cr3t" };
    const env = encryptSecret(master, creds);
    expect(env.data).not.toContain("s3cr3t");
    expect(decryptSecret(master, env)).toEqual(creds);
  });

  it("uses a fresh data key per secret", () => {
    const a = encryptSecret(master, "x");
    const b = encryptSecret(master, "x");
    expect(a.wrappedKey).not.toEqual(b.wrappedKey);
    expect(a.data).not.toEqual(b.data);
  });

  it("rejects the wrong master key", () => {
    const env = encryptSecret(master, "x");
    expect(() => decryptSecret(randomBytes(32), env)).toThrow();
  });

  it("rejects tampered ciphertext", () => {
    const env = encryptSecret(master, { a: 1 });
    const [iv, tag, ct] = env.data.split(".");
    const flipped = Buffer.from(ct!, "base64");
    flipped[0] = flipped[0]! ^ 0xff;
    expect(() => decryptSecret(master, { ...env, data: [iv, tag, flipped.toString("base64")].join(".") })).toThrow();
  });

  it("validates master key length", () => {
    expect(() => parseMasterKey(undefined)).toThrow();
    expect(() => parseMasterKey(randomBytes(16).toString("base64"))).toThrow();
    expect(parseMasterKey(master.toString("base64"))).toHaveLength(32);
  });
});

describe("security properties", () => {
  const master = randomBytes(32);
  const ctxA = secretContext.integration("org-a", "aws");
  const creds = { accessKeyId: "AKIAEXAMPLEKEY000001", secretAccessKey: "IscaSecreta/0123456789abcdefghijklmnopqrs" };

  it("nothing readable in the stored JSON (not even base64 of the secret)", () => {
    const stored = JSON.stringify(encryptSecret(master, creds, ctxA));
    for (const v of Object.values(creds)) {
      expect(stored).not.toContain(v);
      expect(stored).not.toContain(Buffer.from(v).toString("base64").slice(0, 16));
    }
  });

  it("an envelope copied to another organization or purpose does not open", () => {
    const env = encryptSecret(master, creds, ctxA);
    expect(decryptSecret(master, env, ctxA)).toEqual(creds);
    expect(() => decryptSecret(master, env, secretContext.integration("org-b", "aws"))).toThrow();
    expect(() => decryptSecret(master, env, secretContext.integration("org-a", "cloudflare"))).toThrow();
    expect(() => decryptSecret(master, env, secretContext.uptimeHeaders("org-a"))).toThrow();
    expect(() => decryptSecret(master, env)).toThrow(/context/);
  });

  it("a read key never opens as a write (action) key, nor the other way", () => {
    const read = encryptSecret(master, creds, secretContext.integration("org-a", "render"));
    const write = encryptSecret(master, creds, secretContext.integrationAction("org-a", "render"));
    expect(() => decryptSecret(master, read, secretContext.integrationAction("org-a", "render"))).toThrow();
    expect(() => decryptSecret(master, write, secretContext.integration("org-a", "render"))).toThrow();
    expect(decryptSecret(master, write, secretContext.integrationAction("org-a", "render"))).toEqual(creds);
  });

  it("swapping the wrapped key between two envelopes fails", () => {
    const a = encryptSecret(master, "a", ctxA);
    const b = encryptSecret(master, "b", ctxA);
    expect(() => decryptSecret(master, { ...a, wrappedKey: b.wrappedKey }, ctxA)).toThrow();
  });

  it("tampering with the tag, the IV or the wrapped key fails", () => {
    const env = encryptSecret(master, creds, ctxA);
    const flip = (sealed: string, part: number) => {
      const parts = sealed.split(".");
      const buf = Buffer.from(parts[part]!, "base64");
      buf[0] = buf[0]! ^ 0x01;
      parts[part] = buf.toString("base64");
      return parts.join(".");
    };
    for (const part of [0, 1, 2]) {
      expect(() => decryptSecret(master, { ...env, data: flip(env.data, part) }, ctxA)).toThrow();
      expect(() => decryptSecret(master, { ...env, wrappedKey: flip(env.wrappedKey, part) }, ctxA)).toThrow();
    }
    expect(() => decryptSecret(master, { ...env, data: "lixo" }, ctxA)).toThrow();
  });

  it("downgrading a v2 envelope to v1 (to skip the context) fails", () => {
    const env = encryptSecret(master, creds, ctxA);
    expect(() => decryptSecret(master, { ...env, v: 1 }, ctxA)).toThrow();
  });

  it("old v1 envelopes still open (data saved before the upgrade)", () => {
    const legacy = encryptSecret(master, creds);
    expect(legacy.v).toBe(1);
    expect(decryptSecret(master, legacy, ctxA)).toEqual(creds);
  });

  it("rotation: new key encrypts, old key still opens until re-encrypted", () => {
    const oldKey = randomBytes(32);
    const newKey = randomBytes(32);
    const env = encryptSecret(oldKey, creds, ctxA);
    expect(openEnvelope([newKey, oldKey], env, ctxA).keyIndex).toBe(1);
    const rotated = reencrypt([newKey, oldKey], env, ctxA);
    expect(openEnvelope([newKey], rotated, ctxA)).toEqual({ value: creds, keyIndex: 0 });
    expect(() => decryptSecret(oldKey, rotated, ctxA)).toThrow();
    // upgrade path: v1 → v2 bound to the context
    expect(reencrypt([newKey, oldKey], encryptSecret(oldKey, creds), ctxA).v).toBe(2);
  });

  it("refuses weak or misconfigured master keys", () => {
    expect(() => parseMasterKey(Buffer.alloc(32, 7).toString("base64"))).toThrow(/random/);
    const k = randomBytes(32).toString("base64");
    expect(loadMasterKeys({ MASTER_KEY: k })).toHaveLength(1);
    expect(() => loadMasterKeys({ MASTER_KEY: k, MASTER_KEY_PREVIOUS: k })).toThrow(/same/);
    expect(() => loadMasterKeys({ MASTER_KEY: k, MASTER_KEY_PREVIOUS: "curta" })).toThrow(/MASTER_KEY_PREVIOUS/);
  });
});
