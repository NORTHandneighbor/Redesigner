import { jsonb, pgTable, text, timestamp, uuid, real } from "drizzle-orm/pg-core";

/**
 * Product catalog for Client Mode redesigns (Room_Rules.md Section 7):
 * real, purchasable furniture/decor the AI renders into redesigned rooms.
 * Dimensions are inches so items appear at true real-world scale.
 *
 * Item images come from either an uploaded object (image_storage_key) or an
 * external hosted URL (external_image_url); the API resolves whichever is set.
 */
export const catalogItems = pgTable("catalog_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  retailer: text("retailer"),
  brand: text("brand"),
  shopUrl: text("shop_url").notNull(),
  archivedAt: timestamp("archived_at"),
  importMetadata: jsonb("import_metadata"),
  imageStorageKey: text("image_storage_key"),
  externalImageUrl: text("external_image_url"),
  externalImageUrls: text("external_image_urls").notNull().default("[]"),
  category: text("category").notNull(), // sofa, rug, lamp, art, ...
  productSubcategory: text("product_subcategory").notNull().default("uncategorized"),
  styleTags: text("style_tags").notNull().default("[]"),
  referenceImagePreference: text("reference_image_preference").notNull().default("auto"),
  designDirections: text("design_directions").notNull().default("[]"), // JSON array of design direction ids; item can belong to several // light-timeless | warm-collected | moody-cozy
  roomTypes: text("room_types").notNull().default("[]"), // JSON array of room type ids; [] = any room
  styles: text("styles").notNull().default("[]"),
  extraImageKeys: text("extra_image_keys").notNull().default("[]"), // JSON array of storage keys — additional angles/detail photos for AI reference // JSON array of app style ids (classic, coastal, ...); [] = any style within the direction
  price: real("price"),
  widthIn: real("width_in"),
  depthIn: real("depth_in"),
  heightIn: real("height_in"),
  diameterIn: real("diameter_in"),
  dimensionsNote: text("dimensions_note"),
  availableVariants: text("available_variants").notNull().default("[]"),
  packagedWidthIn: real("packaged_width_in"),
  packagedDepthIn: real("packaged_depth_in"),
  packagedHeightIn: real("packaged_height_in"),
  requiredFrontClearanceIn: real("required_front_clearance_in"),
  requiredSideClearanceIn: real("required_side_clearance_in"),
  requiredBackClearanceIn: real("required_back_clearance_in"),
  measurementSource: text("measurement_source"),
  dimensionsVerifiedAt: timestamp("dimensions_verified_at"),
  notes: text("notes"),
  visualAttributes: jsonb("visual_attributes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
