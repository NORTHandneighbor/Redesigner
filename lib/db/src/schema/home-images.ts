import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const homeImagesTable = pgTable("home_images", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  storageKey: text("storage_key").notNull(),
  label: text("label"),
  /** JSON-encoded array of variant UUIDs defining the display order. Null = use creation order. */
  variantOrder: text("variant_order"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertHomeImageSchema = createInsertSchema(homeImagesTable).omit({
  id: true,
  createdAt: true,
});

export const selectHomeImageSchema = createSelectSchema(homeImagesTable);

export type InsertHomeImage = z.infer<typeof insertHomeImageSchema>;
export type HomeImage = typeof homeImagesTable.$inferSelect;
