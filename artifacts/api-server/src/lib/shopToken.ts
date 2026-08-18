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

/**
 * Verify only the HMAC signature, ignoring expiry. Used to re-issue fresh
 * tokens/URLs for history entries persisted client-side: the signature proves
 * this server originally issued a token for this storage key, so renewal never
 * grants access to arbitrary keys. Callers must issue a NEW short-lived token
 * rather than accepting the old one for privileged operations.
 */
export function isShopTokenForKey(storageKey: string, token: string): boolean {
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!match) return false;
  const expected = signShopToken(storageKey, Number(match[1]));
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(match[2], "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Generation tokens — a separate, expiry-enforced capability required to run
// paid AI generation (restyle/process) against an uploaded source image.
// Issued ONLY by the upload endpoint and never renewable via /rehydrate, so a
// leaked or persisted token cannot invoke paid generation indefinitely.
// ---------------------------------------------------------------------------

const GENERATE_TTL_SECONDS = 24 * 60 * 60; // 24 hours

function signGenerateToken(storageKey: string, expiresAt: number): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return createHmac("sha256", secret)
    .update(`generate:${storageKey}:${expiresAt}`)
    .digest("hex");
}

export function generateTokenFor(storageKey: string, ttlSeconds: number = GENERATE_TTL_SECONDS): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `${expiresAt}.${signGenerateToken(storageKey, expiresAt)}`;
}

/** Verify a generation token: correct scope, correct key, and NOT expired. */
export function isValidGenerateToken(storageKey: string, token: string): boolean {
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!match) return false;

  const expiresAt = Number(match[1]);
  if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) {
    return false; // expired
  }

  const expected = signGenerateToken(storageKey, expiresAt);
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(match[2], "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Status tokens — a narrow capability that lets the guest web studio check the
// human-review status of a render it generated, and receive a shop token once
// (and only once) the render is approved. Issued by the restyle endpoint;
// grants no shop access by itself.
// ---------------------------------------------------------------------------

function signStatusToken(storageKey: string, expiresAt: number): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return createHmac("sha256", secret)
    .update(`render-status:${storageKey}:${expiresAt}`)
    .digest("hex");
}

const STATUS_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days — reviews may take a while

export function statusTokenFor(storageKey: string, ttlSeconds: number = STATUS_TTL_SECONDS): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `${expiresAt}.${signStatusToken(storageKey, expiresAt)}`;
}

/** Verify a status token: correct scope, correct key, and NOT expired. */
export function isValidStatusToken(storageKey: string, token: string): boolean {
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!match) return false;
  const expiresAt = Number(match[1]);
  if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = signStatusToken(storageKey, expiresAt);
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(match[2], "hex");
  return a.length === b.length && timingSafeEqual(a, b);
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
