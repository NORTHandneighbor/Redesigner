import type { NextFunction, Request, Response } from "express";
import { db, rateLimitHits } from "@workspace/db";
import { and, eq, gt, lt, asc, count, sql } from "drizzle-orm";

export type RateLimitCheck =
  | { ok: true }
  | { ok: false; retryAfterSec: number };

/**
 * Postgres-backed sliding-window rate limiter. Hits are stored in the
 * rate_limit_hits table so counters survive server restarts and are shared
 * across instances. `check(key)` consumes one slot when allowed.
 *
 * Fail-open: if the database is unavailable the request is allowed rather
 * than blocking legitimate traffic on an infrastructure hiccup.
 */
export function createRateLimiter(options: { scope: string; limit: number; windowMs: number }) {
  const { scope, limit, windowMs } = options;

  // Prune expired rows for this scope at most once per window so the table
  // can't grow unbounded, without a delete on every request.
  let lastPruneAt = 0;

  async function pruneIfDue(now: Date): Promise<void> {
    if (now.getTime() - lastPruneAt < windowMs) return;
    lastPruneAt = now.getTime();
    await db
      .delete(rateLimitHits)
      .where(and(eq(rateLimitHits.scope, scope), lt(rateLimitHits.hitAt, new Date(now.getTime() - windowMs))));
  }

  return {
    async check(key: string): Promise<RateLimitCheck> {
      try {
        const now = new Date();
        const windowStart = new Date(now.getTime() - windowMs);

        const result = await db.transaction(async (tx) => {
          // Serialize concurrent checks for the same scope+key (including
          // across instances) so count-then-insert cannot oversubscribe the
          // limit. The transaction-scoped advisory lock releases on commit.
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`rate-limit:${scope}:${key}`}, 0))`,
          );

          const inWindow = and(
            eq(rateLimitHits.scope, scope),
            eq(rateLimitHits.key, key),
            gt(rateLimitHits.hitAt, windowStart),
          );

          const [{ hits }] = await tx.select({ hits: count() }).from(rateLimitHits).where(inWindow);

          if (hits >= limit) {
            const [oldest] = await tx
              .select({ hitAt: rateLimitHits.hitAt })
              .from(rateLimitHits)
              .where(inWindow)
              .orderBy(asc(rateLimitHits.hitAt))
              .limit(1);
            const oldestMs = oldest?.hitAt.getTime() ?? now.getTime();
            return {
              ok: false as const,
              retryAfterSec: Math.max(1, Math.ceil((oldestMs + windowMs - now.getTime()) / 1000)),
            };
          }

          await tx.insert(rateLimitHits).values({ scope, key, hitAt: now });
          return { ok: true as const };
        });

        if (result.ok) await pruneIfDue(now);
        return result;
      } catch (err) {
        // Fail-open on DB errors so an infrastructure problem doesn't take
        // down the public endpoints; log so it is visible.
        console.error("rate-limit check failed, allowing request", err);
        return { ok: true };
      }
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
  scope: string;
  limit: number;
  windowMs: number;
  message: string;
  keyFor?: (req: Request) => string;
}) {
  const { scope, limit, windowMs, message, keyFor } = options;
  const limiter = createRateLimiter({ scope, limit, windowMs });

  return function rateLimit(req: Request, res: Response, next: NextFunction) {
    const key = keyFor?.(req) ?? req.ip ?? "anonymous";
    limiter
      .check(key)
      .then((result) => {
        if (!result.ok) {
          sendRateLimited(res, message, result.retryAfterSec);
          return;
        }
        next();
      })
      .catch(next);
  };
}
