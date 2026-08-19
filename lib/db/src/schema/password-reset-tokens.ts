import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * One-time password reset credentials.
 *
 * Only a SHA-256 digest of the emailed token is persisted. A token is usable
 * while it is unconsumed and unexpired; successful resets mark every
 * outstanding token for the account as consumed.
 */
export const passwordResetTokensTable = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("password_reset_tokens_token_hash_idx").on(table.tokenHash),
    index("password_reset_tokens_user_created_at_idx").on(table.userId, table.createdAt),
  ],
);

export type PasswordResetToken = typeof passwordResetTokensTable.$inferSelect;