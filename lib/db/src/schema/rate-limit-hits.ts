import { pgTable, text, timestamp, uuid, index } from "drizzle-orm/pg-core";

/**
 * Persistent sliding-window rate-limit hits for the public API endpoints
 * (upload/restyle/process). Each allowed request inserts one row; the
 * limiter counts rows newer than the window. Rows outside the window are
 * pruned opportunistically, so counters survive server restarts and are
 * shared across instances.
 */
export const rateLimitHits = pgTable(
  "rate_limit_hits",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scope: text("scope").notNull(), // e.g. "upload" | "generation"
    key: text("key").notNull(), // user id or client IP
    hitAt: timestamp("hit_at").defaultNow().notNull(),
  },
  (t) => [index("rate_limit_hits_scope_key_hit_at_idx").on(t.scope, t.key, t.hitAt)],
);
