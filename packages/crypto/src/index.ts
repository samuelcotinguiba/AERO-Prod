import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Envelope encryption for credentials (cloud keys, uptime headers).
 *
 * Each secret gets its own random data key (DEK). The secret is encrypted with the DEK, and the
 * DEK is encrypted with the master key (KEK). Only the KEK lives outside the database (env var
 * now, KMS later). AES-256-GCM everywhere: tampering with any byte makes decryption fail.
 *
 * v2 binds both layers to a context string ("integration:<org>:aws") as GCM additional data:
 * an envelope copied into another organization's row, or used for another purpose, won't open.
 * v1 envelopes (no context) still open, and `reencrypt` upgrades them.
 *
 * Rotation: put the new key in MASTER_KEY and the old one in MASTER_KEY_PREVIOUS; everything
 * keeps opening (both are tried), and `npm run keys:rotate` re-encrypts with the new one.
 */

const ALGO = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;

export interface Envelope {
  v: 1 | 2;
  /** DEK encrypted with the master key: iv.tag.ciphertext (base64) */
  wrappedKey: string;
  /** Secret encrypted with the DEK: iv.tag.ciphertext (base64) */
  data: string;
}

/** What an envelope is bound to. Build it with these helpers so writer and reader agree. */
export const secretContext = {
  integration: (organizationId: string, provider: string) => `integration:${organizationId}:${provider}`,
  /** The separate write credential for approved Claude actions (Parte 6c): never opens as the read key, nor vice versa. */
  integrationAction: (organizationId: string, provider: string) => `integration-action:${organizationId}:${provider}`,
  uptimeHeaders: (organizationId: string) => `uptime-headers:${organizationId}`,
  /** A person's own Claude API key: opens only for that user (copied to another row, it fails). */
  aiKey: (userId: string) => `ai-key:${userId}`,
  /** A person's Google Agenda refresh token: opens only for that user. */
  calendar: (userId: string) => `calendar:${userId}`,
};

function seal(key: Buffer, plaintext: Buffer, aad?: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGO, key, iv);
  if (aad !== undefined) cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ct].map((b) => b.toString("base64")).join(".");
}

function open(key: Buffer, sealed: string, aad?: string): Buffer {
  const [iv, tag, ct] = sealed.split(".").map((p) => Buffer.from(p, "base64"));
  if (!iv || !tag || ct === undefined || iv.length !== IV_BYTES || tag.length !== 16) throw new Error("Malformed sealed value");
  const decipher = createDecipheriv(ALGO, key, iv);
  if (aad !== undefined) decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export function parseMasterKey(base64: string | undefined, name = "MASTER_KEY"): Buffer {
  if (!base64) throw new Error(`${name} is not set`);
  const key = Buffer.from(base64, "base64");
  if (key.length !== KEY_BYTES) throw new Error(`${name} must be ${KEY_BYTES} bytes (base64), got ${key.length}`);
  // A key typed by hand ("aaaa…") or zeroed is not random: refuse it.
  if (new Set(key).size < 16) throw new Error(`${name} does not look random; generate one with: openssl rand -base64 32`);
  return key;
}

/** [current, previous?] from the environment. Encrypt with [0]; decrypt tries all. */
export function loadMasterKeys(env: Record<string, string | undefined> = process.env): Buffer[] {
  const current = parseMasterKey(env.MASTER_KEY);
  if (!env.MASTER_KEY_PREVIOUS) return [current];
  const previous = parseMasterKey(env.MASTER_KEY_PREVIOUS, "MASTER_KEY_PREVIOUS");
  if (previous.equals(current)) throw new Error("MASTER_KEY_PREVIOUS is the same as MASTER_KEY");
  return [current, previous];
}

export function encryptSecret(masterKey: Buffer, secret: unknown, context?: string): Envelope {
  const dek = randomBytes(KEY_BYTES);
  const v = context === undefined ? 1 : 2;
  return {
    v,
    wrappedKey: seal(masterKey, dek, context),
    data: seal(dek, Buffer.from(JSON.stringify(secret), "utf8"), context),
  };
}

/** Which of the keys opened it (0 = current), so callers can tell when a re-encrypt is due. */
export function openEnvelope<T = unknown>(masterKeys: Buffer | Buffer[], envelope: Envelope, context?: string): { value: T; keyIndex: number } {
  if (!envelope || typeof envelope.wrappedKey !== "string" || typeof envelope.data !== "string") throw new Error("Not an encrypted envelope");
  if (envelope.v === 2 && context === undefined) throw new Error("This envelope is bound to a context; pass it");
  const aad = envelope.v === 2 ? context : undefined;
  const keys = Array.isArray(masterKeys) ? masterKeys : [masterKeys];
  for (let i = 0; i < keys.length; i++) {
    let dek: Buffer;
    try {
      dek = open(keys[i]!, envelope.wrappedKey, aad);
    } catch {
      continue; // not this key (or wrong context): try the next
    }
    return { value: JSON.parse(open(dek, envelope.data, aad).toString("utf8")) as T, keyIndex: i };
  }
  throw new Error("Envelope does not open with the configured master key(s) for this context");
}

export function decryptSecret<T = unknown>(masterKeys: Buffer | Buffer[], envelope: Envelope, context?: string): T {
  return openEnvelope<T>(masterKeys, envelope, context).value;
}

/** Re-encrypt with the current key and bind to the context (rotation + v1 → v2 upgrade). */
export function reencrypt(masterKeys: Buffer[], envelope: Envelope, context: string): Envelope {
  return encryptSecret(masterKeys[0]!, decryptSecret(masterKeys, envelope, context), context);
}
