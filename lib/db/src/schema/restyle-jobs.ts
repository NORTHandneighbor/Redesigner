import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const RESTYLE_JOB_STATUSES = ["queued", "running", "completed", "failed"] as const;
export type RestyleJobStatus = (typeof RESTYLE_JOB_STATUSES)[number];
export const REDESIGN_PIPELINE_VERSIONS = ["v1", "v2", "v2-fresh"] as const;
export type RedesignPipelineVersion = (typeof REDESIGN_PIPELINE_VERSIONS)[number];

/**
 * A durable record for a guest-web redesign. The request stores the finalized
 * prompt and catalog snapshot before a provider call begins, letting the web
 * client reconnect to the same paid generation rather than submit it again.
 */
export const restyleJobsTable = pgTable("restyle_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  pipelineVersion: text("pipeline_version").notNull().default("v1"),
  requestKey: text("request_key").notNull(),
  accessToken: text("access_token").notNull(),
  libraryToken: text("library_token"),
  status: text("status").notNull().default("queued"),
  progress: text("progress").notNull().default("Queued"),
  sourceStorageKey: text("source_storage_key").notNull(),
  prompt: text("prompt").notNull(),
  products: jsonb("products").notNull().default([]),
  /** Immutable full job-time alternatives; products holds only final placements. */
  candidateSnapshot: jsonb("candidate_snapshot"),
  /** Structured, durable catalog/placement recovery diagnostics. */
  attemptLog: jsonb("attempt_log").notNull().default([]),
  /** Sanitized, diagnostic-only V2 stage receipts; never contains provider payloads or URLs. */
  stageReceipts: jsonb("stage_receipts").notNull().default({}),
  terminalFailureStage: text("terminal_failure_stage"),
  terminalFailureCode: text("terminal_failure_code"),
  styleId: text("style_id"),
  moodId: text("mood_id"),
  roomType: text("room_type").notNull(),
  roomDimensions: jsonb("room_dimensions"),
  /** Immutable source-room analysis used to derive the accepted program. */
  roomAnalysis: jsonb("room_analysis"),
  /** Immutable request-time design program derived before catalog matching. */
  roomProgram: jsonb("room_program"),
  /** Compact V2 creative decision checkpoint; never populated by V1. */
  designDirectorPlan: jsonb("design_director_plan"),
  /** Original pre-guardrail V2 plan and compact deterministic validation audit. */
  designDirectorOriginalPlan: jsonb("design_director_original_plan"),
  designDirectorValidation: jsonb("design_director_validation"),
  designDirectorConflicts: jsonb("design_director_conflicts").notNull().default([]),
  designDirectorCorrectionUsed: boolean("design_director_correction_used").notNull().default(false),
  designDirectorProvider: text("design_director_provider"),
  designDirectorLatencyMs: integer("design_director_latency_ms"),
  layoutPlan: jsonb("layout_plan"),
  /** Provider that produced the accepted layout plan; null for legacy jobs. */
  plannerProvider: text("planner_provider"),
  /** True only when Scout was eligible but the managed planner produced the accepted plan. */
  plannerFallbackUsed: boolean("planner_fallback_used").notNull().default(false),
  /** Immutable visual-composition decisions produced after validated layout planning. */
  compositionPlan: jsonb("composition_plan"),
  compositionPlannerProvider: text("composition_planner_provider"),
  compositionPlannerFallbackUsed: boolean("composition_planner_fallback_used").notNull().default(false),
  /** Durable create-once/poll-many Replicate Scout prediction checkpoints. */
  plannerPredictions: jsonb("planner_predictions").notNull().default([]),
  outputStorageKey: text("output_storage_key"),
  outputThumbnailStorageKey: text("output_thumbnail_storage_key"),
  gradingStatus: text("grading_status"),
  structuralGrade: jsonb("structural_grade"),
  graderOutcome: text("grader_outcome"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("restyle_jobs_request_key_idx").on(table.requestKey),
  index("restyle_jobs_library_token_idx").on(table.libraryToken),
  check("restyle_jobs_pipeline_version_check", sql`${table.pipelineVersion} in ('v1', 'v2', 'v2-fresh')`),
]);

export const insertRestyleJobSchema = createInsertSchema(restyleJobsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const selectRestyleJobSchema = createSelectSchema(restyleJobsTable);

export type InsertRestyleJob = z.infer<typeof insertRestyleJobSchema>;
export type RestyleJob = typeof restyleJobsTable.$inferSelect;