import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { homeImagesTable } from "./home-images";

export const homeImageVariantsTable = pgTable("home_image_variants", {
  id: uuid("id").primaryKey().defaultRandom(),
  parentId: uuid("parent_id")
    .notNull()
    .references(() => homeImagesTable.id, { onDelete: "cascade" }),
  storageKey: text("storage_key").notNull(),
  kind: text("kind").notNull().default("restyle"),
  label: text("label"),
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
