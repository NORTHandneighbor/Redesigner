import { pgTable, uuid, text, integer, timestamp, jsonb, primaryKey } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

// Stable library identities are independent of any particular render attempt.
export const customerProjects = pgTable("customer_projects", {
  id: uuid("id").defaultRandom().primaryKey(),
  tokenHash: text("token_hash").notNull(),
  ownerUserId: uuid("owner_user_id").references(() => usersTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
export const customerFinds = pgTable("customer_finds", {
  id: uuid("id").defaultRandom().primaryKey(),
  originProjectId: uuid("origin_project_id").notNull().references(() => customerProjects.id),
  ownerUserId: uuid("owner_user_id").references(() => usersTable.id),
  data: jsonb("data").notNull().$type<Record<string, unknown>>(),
  imageStorageKey: text("image_storage_key"),
  version: integer("version").default(1).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
// Future account-owned reuse can attach the same find ID to another project.
export const customerProjectFinds = pgTable("customer_project_finds", {
  projectId: uuid("project_id").notNull().references(() => customerProjects.id),
  findId: uuid("find_id").notNull().references(() => customerFinds.id),
}, t => [primaryKey({ columns: [t.projectId, t.findId] })]);