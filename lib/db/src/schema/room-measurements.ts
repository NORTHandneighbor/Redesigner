import { pgTable, text, timestamp, uuid, real, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { homeImagesTable } from "./home-images";

export type RoomMeasurementWall = {
  id: string;
  label: string;
  lengthIn: number | null;
};

export type RoomMeasurementOpening = {
  id: string;
  wallId: string;
  offsetIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
  sillHeightIn?: number | null;
  swing?: "in" | "out" | "left" | "right" | "none" | null;
};

export type RoomMeasurementObstacle = {
  id: string;
  type: string;
  label: string;
  wallId?: string | null;
  offsetIn?: number | null;
  xIn?: number | null;
  yIn?: number | null;
  widthIn: number | null;
  depthIn: number | null;
  heightIn?: number | null;
};

export type RoomMeasurementDeliveryPath = {
  doorwayWidthIn: number | null;
  hallwayWidthIn: number | null;
  stairWidthIn: number | null;
};

export type MeasurementIssue = {
  field: string;
  message: string;
  severity: "error" | "warning";
};

export const ROOM_MEASUREMENT_STATUSES = ["draft", "submitted"] as const;
export type RoomMeasurementStatus = (typeof ROOM_MEASUREMENT_STATUSES)[number];

export const roomMeasurementsTable = pgTable("room_measurements", {
  id: uuid("id").primaryKey().defaultRandom(),
  homeImageId: uuid("home_image_id")
    .notNull()
    .unique()
    .references(() => homeImagesTable.id, { onDelete: "cascade" }),
  roomName: text("room_name"),
  roomType: text("room_type"),
  lengthIn: real("length_in"),
  widthIn: real("width_in"),
  ceilingHeightIn: real("ceiling_height_in"),
  walls: jsonb("walls").$type<RoomMeasurementWall[]>().notNull().default([]),
  doors: jsonb("doors").$type<RoomMeasurementOpening[]>().notNull().default([]),
  windows: jsonb("windows").$type<RoomMeasurementOpening[]>().notNull().default([]),
  obstacles: jsonb("obstacles").$type<RoomMeasurementObstacle[]>().notNull().default([]),
  deliveryPath: jsonb("delivery_path").$type<RoomMeasurementDeliveryPath>().notNull().default({
    doorwayWidthIn: null,
    hallwayWidthIn: null,
    stairWidthIn: null,
  }),
  photoStorageKeys: text("photo_storage_keys").notNull().default("[]"),
  walkthroughVideoStorageKey: text("walkthrough_video_storage_key"),
  status: text("status").notNull().default("draft"),
  validationErrors: jsonb("validation_errors").$type<MeasurementIssue[]>().notNull().default([]),
  confirmedAt: timestamp("confirmed_at"),
  submittedAt: timestamp("submitted_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertRoomMeasurementSchema = createInsertSchema(roomMeasurementsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const selectRoomMeasurementSchema = createSelectSchema(roomMeasurementsTable);

export type InsertRoomMeasurement = z.infer<typeof insertRoomMeasurementSchema>;
export type RoomMeasurement = typeof roomMeasurementsTable.$inferSelect;