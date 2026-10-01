import { and, eq, inArray, sql } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";
import type { PipelineLogger } from "./interiorRestyle.js";
import { V2_PIPELINE_VERSIONS } from "./redesignPipelineVersion.js";

export const V2_RECEIPT_STAGES = [
  "room_analysis", "room_program", "catalog_snapshot", "design_director",
  "initial_validation", "correction", "corrected_validation",
  "renderer_compilation", "image_generation", "qc", "persistence",
] as const;
export type V2ReceiptStage = (typeof V2_RECEIPT_STAGES)[number];

export interface V2StageReceipt {
  stage: V2ReceiptStage;
  provider?: string | null;
  startedAt: string;
  completedAt: string | null;
  status: "started" | "success" | "failure";
  latencyMs: number;
  attempt: number;
  skipped: boolean;
  failure?: {
    code: string;
    message: string;
    sectionWordCounts?: Record<string, number>;
  };
}

export function sanitizeV2Failure(error: unknown, fallbackCode: string) {
  const message = error instanceof Error ? error.message : String(error);
  const sectionWordCounts = error && typeof error === "object" &&
    "sectionWordCounts" in error &&
    error.sectionWordCounts && typeof error.sectionWordCounts === "object"
      ? Object.fromEntries(Object.entries(error.sectionWordCounts)
        .filter(([key, value]) =>
          typeof key === "string" && typeof value === "number" && Number.isFinite(value))
        .map(([key, value]) => [key.slice(0, 80), value]))
      : undefined;
  return {
    code: fallbackCode.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 80),
    message: message.replace(/https?:\/\/\S+/gi, "[url]").replace(/\s+/g, " ").slice(0, 240),
    ...(sectionWordCounts && Object.keys(sectionWordCounts).length
      ? { sectionWordCounts } : {}),
  };
}

export async function persistV2StageReceipt(
  jobId: string,
  receipt: V2StageReceipt,
): Promise<void> {
  // A stage receipt is intentionally a small, sanitized object. Never add
  // provider responses, signed URLs, image bytes, or secrets here.
  const receiptKey = `${receipt.stage}:${receipt.attempt}`;
  const nextReceipt = { [receiptKey]: receipt };
  try {
    const stageReceipts = typeof sql === "function"
      ? sql`${restyleJobsTable.stageReceipts} || ${JSON.stringify(nextReceipt)}::jsonb`
      : nextReceipt;
    await db.update(restyleJobsTable).set({
      stageReceipts,
      updatedAt: new Date(),
    }).where(and(
      eq(restyleJobsTable.id, jobId),
      inArray(restyleJobsTable.pipelineVersion, [...V2_PIPELINE_VERSIONS]),
    ));
  } catch {
    // Receipts are diagnostics only. Their persistence must never change
    // provider calls, validation, rendering, or the terminal job outcome.
  }
}

export async function runV2Stage<T>(
  jobId: string,
  stage: V2ReceiptStage,
  operation: () => Promise<T>,
  options: { provider?: string | null; attempt?: number; skipped?: boolean } = {},
): Promise<T> {
  const started = new Date();
  await persistV2StageReceipt(jobId, {
    stage, provider: options.provider ?? null, startedAt: started.toISOString(),
    completedAt: null, status: "started", latencyMs: 0,
    attempt: options.attempt ?? 1, skipped: options.skipped ?? false,
  });
  try {
    const value = await operation();
    const completed = new Date();
    await persistV2StageReceipt(jobId, {
      stage, provider: options.provider ?? null, startedAt: started.toISOString(),
      completedAt: completed.toISOString(), status: "success",
      latencyMs: Math.max(0, completed.getTime() - started.getTime()),
      attempt: options.attempt ?? 1, skipped: options.skipped ?? false,
    });
    return value;
  } catch (error) {
    const completed = new Date();
    await persistV2StageReceipt(jobId, {
      stage, provider: options.provider ?? null, startedAt: started.toISOString(),
      completedAt: completed.toISOString(), status: "failure",
      latencyMs: Math.max(0, completed.getTime() - started.getTime()),
      attempt: options.attempt ?? 1, skipped: false,
      failure: sanitizeV2Failure(error, `${stage}_failed`),
    });
    throw error;
  }
}

/**
 * The correction provider is deliberately kept behind one timed call. This
 * must not be implemented as a second correction attempt: the wrapper only
 * records diagnostics around the provider's existing correctPlan call.
 */
export async function runV2CorrectionStage<TRequest, TResult>(
  jobId: string,
  provider: {
    readonly id: string;
    correctPlan(request: TRequest, log: PipelineLogger): Promise<TResult>;
  },
  request: TRequest,
  log: PipelineLogger,
  receiptWriter: typeof persistV2StageReceipt = persistV2StageReceipt,
): Promise<TResult> {
  const started = new Date();
  await receiptWriter(jobId, {
    stage: "correction",
    provider: provider.id,
    startedAt: started.toISOString(),
    completedAt: null,
    status: "started",
    latencyMs: 0,
    attempt: 1,
    skipped: false,
  });
  // The receipt must exist before the provider call begins, but receipt
  // persistence time is not provider latency.
  const startedClock = process.hrtime.bigint();
  try {
    const value = await provider.correctPlan(request, log);
    const completed = new Date();
    const latencyMs = Math.max(
      1,
      Math.ceil(Number(process.hrtime.bigint() - startedClock) / 1_000_000),
    );
    await receiptWriter(jobId, {
      stage: "correction",
      provider: provider.id,
      startedAt: started.toISOString(),
      completedAt: completed.toISOString(),
      status: "success",
      latencyMs,
      attempt: 1,
      skipped: false,
    });
    return value;
  } catch (error) {
    const completed = new Date();
    const latencyMs = Math.max(
      1,
      Math.ceil(Number(process.hrtime.bigint() - startedClock) / 1_000_000),
    );
    await receiptWriter(jobId, {
      stage: "correction",
      provider: provider.id,
      startedAt: started.toISOString(),
      completedAt: completed.toISOString(),
      status: "failure",
      latencyMs,
      attempt: 1,
      skipped: false,
      failure: sanitizeV2Failure(error, "V2_CORRECTION_FAILED"),
    });
    throw error;
  }
}