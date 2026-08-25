import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { homeImagesTable } from "./home-images";
import { catalogItems } from "./catalog-items";
import { usersTable } from "./users";

export const fitCheckOverridesTable = pgTable("fit_check_overrides", {
  id: uuid("id").primaryKey().defaultRandom(),
  homeImageId: uuid("home_image_id")
    .notNull()
    .references(() => homeImagesTable.id, { onDelete: "cascade" }),
  productId: uuid("product_id")
    .notNull()
    .references(() => catalogItems.id, { onDelete: "cascade" }),
  originalStatus: text("original_status").notNull(),
  overrideStatus: text("override_status").notNull(),
  note: text("note").notNull(),
  reviewerUserId: uuid("reviewer_user_id")
    .notNull()
    .references(() => usersTable.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertFitCheckOverrideSchema = createInsertSchema(fitCheckOverridesTable).omit({
  id: true,
  createdAt: true,
});
export const selectFitCheckOverrideSchema = createSelectSchema(fitCheckOverridesTable);

export type InsertFitCheckOverride = z.infer<typeof insertFitCheckOverrideSchema>;
export type FitCheckOverride = typeof fitCheckOverridesTable.$inferSelect;