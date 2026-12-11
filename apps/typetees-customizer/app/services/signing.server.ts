// HMAC-signed, expiring URLs for files. The signature covers the file id and
// expiry, so a link can't be altered to reach another file or live forever.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function secret(): string {
  const value = process.env.FILE_SIGNING_SECRET || process.env.SHOPIFY_API_SECRET;
  if (!value) throw new Error("Set FILE_SIGNING_SECRET (or SHOPIFY_API_SECRET) to sign file URLs.");
  return value;
}

function mac(payload: string) {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function signFile(fileId: string, ttlSeconds: number, now = Date.now()) {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  return { exp, sig: mac(`file:${fileId}:${exp}`) };
}

export function verifyFileSignature(fileId: string, exp: unknown, sig: unknown, now = Date.now()) {
  const expNum = Number(exp);
  if (!Number.isInteger(expNum) || typeof sig !== "string" || !sig) return false;
  if (expNum < Math.floor(now / 1000)) return false;
  const expected = Buffer.from(mac(`file:${fileId}:${expNum}`));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Absolute app URL for a file, served by routes/files.$id.tsx. */
export function signedFileUrl(fileId: string, ttlSeconds = 60 * 60 * 24) {
  const { exp, sig } = signFile(fileId, ttlSeconds);
  const base = (process.env.SHOPIFY_APP_URL || "").replace(/\/+$/, "");
  return `${base}/files/${encodeURIComponent(fileId)}?exp=${exp}&sig=${encodeURIComponent(sig)}`;
}

/** Unguessable token for reopening a design without a customer account. */
export function newAccessToken() {
  return randomBytes(24).toString("base64url");
}
