import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Human-review records for AI renders generated OUTSIDE the account system
 * (the guest web studio). Account renders are gated via the reviewStatus
 * column on home_image_variants; guest renders have no variant row, so this
 * table keys review state directly on the generated image's storage key.
 *
 * Rows generated before this table existed have no record and are treated as
 * approved (historical behavior). New guest renders insert "pending".
 */
/**
 * Grading status records whether the structural-fidelity QC grader ran
 * successfully before the render was admitted to pending review.
 *   'graded'   — grader ran and produced a usable scorecard (may have passed
 *               or triggered an architectural retry; either way, QC ran).
 *   'ungraded' — all grader attempts returned unusable output; the render
 *               still reaches review but this flag alerts the admin that
 *               automated QC was skipped.
 *   null       — pre-existing row written before this column existed; grading
 *               status is unknown.
 */
export const renderReviewsTable = pgTable("render_reviews", {
  storageKey: text("storage_key").primaryKey(),
  reviewStatus: text("review_status").notNull().default("pending"),
  gradingStatus: text("grading_status"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertRenderReviewSchema = createInsertSchema(
  renderReviewsTable
).omit({ createdAt: true });

export const selectRenderReviewSchema = createSelectSchema(renderReviewsTable);

export type InsertRenderReview = z.infer<typeof insertRenderReviewSchema>;
export type RenderReview = typeof renderReviewsTable.$inferSelect;
