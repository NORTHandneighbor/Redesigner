import type { NextFunction, Request, Response } from "express";

export type RateLimitCheck =
  | { ok: true }
  | { ok: false; retryAfterSec: number };

/**
 * Simple in-memory sliding-window rate limiter. Suitable for a
 * single-process server. `check(key)` consumes one slot when allowed.
 */
export function createRateLimiter(options: { limit: number; windowMs: number }) {
  const { limit, windowMs } = options;
  const buckets = new Map<string, number[]>();

  return {
    check(key: string): RateLimitCheck {
      const now = Date.now();
      const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);

      if (hits.length >= limit) {
        buckets.set(key, hits);
        const oldest = hits[0] ?? now;
        return { ok: false, retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) };
      }

      hits.push(now);
      buckets.set(key, hits);

      // Opportunistic cleanup so the map can't grow unbounded.
      if (buckets.size > 10_000) {
        for (const [k, v] of buckets) {
          if (v.every((t) => now - t >= windowMs)) buckets.delete(k);
        }
      }

      return { ok: true };
    },
  };
}

/** Send the standard 429 response for a failed rate-limit check. */
export function sendRateLimited(res: Response, message: string, retryAfterSec: number): void {
  res.setHeader("Retry-After", String(retryAfterSec));
  res.status(429).json({ error: message, retryAfterSec });
}

/**
 * Express middleware wrapper around createRateLimiter. Only use this for
 * endpoints where counting every request (even invalid ones) is desirable,
 * e.g. protecting the upload pipeline itself. For paid endpoints, call the
 * limiter's `check` after request validation instead, so malformed requests
 * cannot exhaust a victim IP's quota.
 */
export function createRateLimitMiddleware(options: {
  limit: number;
  windowMs: number;
  message: string;
  keyFor?: (req: Request) => string;
}) {
  const { limit, windowMs, message, keyFor } = options;
  const limiter = createRateLimiter({ limit, windowMs });

  return function rateLimit(req: Request, res: Response, next: NextFunction) {
    const key = keyFor?.(req) ?? req.ip ?? "anonymous";
    const result = limiter.check(key);
    if (!result.ok) {
      sendRateLimited(res, message, result.retryAfterSec);
      return;
    }
    next();
  };
}
