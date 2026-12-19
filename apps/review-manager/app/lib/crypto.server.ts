import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Email handling (spec 3.4, 7.2, 9.2):
// - normalizeEmail: trim + lowercase. No provider-specific rewriting (dots, +tags):
//   the address must match the one on the Shopify order.
// - emailHash: keyed HMAC, so a database leak doesn't reveal addresses and they
//   can't be found by hashing a guessed address without the key.
// - encrypt/decrypt: AES-256-GCM for the one place the address is kept (review_customers).

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v.length < 3 || v.length > 254) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}

function secret(name: string, minBytes: number): Buffer {
  const raw = process.env[name];
  if (!raw) throw new Error(`${name} is not set`);
  const buf = /^[0-9a-f]+$/i.test(raw) && raw.length % 2 === 0 ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (buf.length < minBytes) throw new Error(`${name} must be at least ${minBytes} bytes`);
  return buf;
}

export function emailHash(normalized: string): string {
  return createHmac("sha256", secret("EMAIL_HASH_SECRET", 32)).update(`email:${normalized}`).digest("hex");
}

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

export function encrypt(plain: string): string {
  const key = secret("DATA_ENCRYPTION_KEY", 32).subarray(0, 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64")}.${cipher.getAuthTag().toString("base64")}.${body.toString("base64")}`;
}

export function decrypt(token: string): string {
  const [v, iv, tag, body] = token.split(".");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("bad ciphertext");
  const key = secret("DATA_ENCRYPTION_KEY", 32).subarray(0, 32);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
}
