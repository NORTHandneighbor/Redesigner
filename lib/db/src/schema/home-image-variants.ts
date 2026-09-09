import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { homeImagesTable } from "./home-images";

/** Review states for a generated render (RoomLock Phase 1). */
export const REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const homeImageVariantsTable = pgTable("home_image_variants", {
  id: uuid("id").primaryKey().defaultRandom(),
  parentId: uuid("parent_id")
    .notNull()
    .references(() => homeImagesTable.id, { onDelete: "cascade" }),
  storageKey: text("storage_key").notNull(),
  kind: text("kind").notNull().default("restyle"),
  pipelineVersion: text("pipeline_version").notNull().default("v1"),
  label: text("label"),
  /**
   * Human-review gate: "pending" | "approved" | "rejected".
   * New AI renders start pending; only an admin can approve/reject.
   * Historical rows were backfilled to "approved" (migration 0008) so
   * nothing generated before this gate existed ever disappears.
   * DB default is "approved" so non-AI variants (manual saves/crops of the
   * user's own photo) are not review-gated; the restyle route explicitly
   * inserts "pending" for AI-generated renders.
   */
  reviewStatus: text("review_status").notNull().default("approved"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertHomeImageVariantSchema = createInsertSchema(
  homeImageVariantsTable
).omit({ id: true, createdAt: true });

export const selectHomeImageVariantSchema = createSelectSchema(
  homeImageVariantsTable
);

export type InsertHomeImageVariant = z.infer<
  typeof insertHomeImageVariantSchema
>;
export type HomeImageVariant = typeof homeImageVariantsTable.$inferSelect;
