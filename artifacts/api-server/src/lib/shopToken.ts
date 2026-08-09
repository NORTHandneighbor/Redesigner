import { createHmac, timingSafeEqual } from "crypto";

/**
 * Short-lived HMAC token binding a shop-the-look request to a storage key this
 * server actually generated — prevents arbitrary private objects from being
 * signed and sent to the vision model, and prevents indefinite replay.
 *
 * Format: `${expiresAtEpochSeconds}.${hmacHex}` where the HMAC covers both the
 * storage key and the expiry, so neither can be tampered with independently.
 */

const DEFAULT_TTL_SECONDS = 2 * 60 * 60; // 2 hours

function signShopToken(storageKey: string, expiresAt: number): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return createHmac("sha256", secret)
    .update(`shop-the-look:${storageKey}:${expiresAt}`)
    .digest("hex");
}

export function shopTokenFor(storageKey: string, ttlSeconds: number = DEFAULT_TTL_SECONDS): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `${expiresAt}.${signShopToken(storageKey, expiresAt)}`;
}

export function isValidShopToken(storageKey: string, token: string): boolean {
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!match) return false;

  const expiresAt = Number(match[1]);
  if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) {
    return false; // expired
  }

  const expected = signShopToken(storageKey, expiresAt);
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(match[2], "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
