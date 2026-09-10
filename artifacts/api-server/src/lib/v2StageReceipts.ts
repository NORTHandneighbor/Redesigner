import { and, eq, sql } from "drizzle-orm";
import { db, restyleJobsTable } from "@workspace/db";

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
  failure?: { code: string; message: string };
}

export function sanitizeV2Failure(error: unknown, fallbackCode: string) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    code: fallbackCode.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 80),
    message: message.replace(/https?:\/\/\S+/gi, "[url]").replace(/\s+/g, " ").slice(0, 240),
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
      eq(restyleJobsTable.pipelineVersion, "v2"),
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