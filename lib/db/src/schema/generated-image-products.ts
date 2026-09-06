import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Maps an AI-generated (restyled) room image to the catalog items that were
 * furnished into it, so "Shop This Look" can link to the actual products
 * instead of guessing. One row per generated image storage key, written at
 * generation time by both the web and mobile restyle routes.
 */
export const generatedImageProducts = pgTable("generated_image_products", {
  storageKey: text("storage_key").primaryKey(),
  catalogItemIds: text("catalog_item_ids").notNull().default("[]"), // JSON array of catalog item UUIDs, in match order
  renderMetadata: jsonb("render_metadata").notNull().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type GeneratedImageProducts = typeof generatedImageProducts.$inferSelect;
