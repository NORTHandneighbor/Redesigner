import { createHash } from "node:crypto";
import { isSingleAttemptJob } from "./singleAttemptPolicy.js";

type SavedExecutionJob = {
  id?: string;
  candidateSnapshot?: unknown;
  designDirectorPlan?: unknown;
  designDirectorValidation?: unknown;
};

export function savedPlanHash(plan: unknown): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]));
    return value;
  };
  return createHash("sha256").update(JSON.stringify(canonical(plan))).digest("hex");
}

export function hasSavedPlanExecution(job: SavedExecutionJob): boolean {
  return Boolean(job.candidateSnapshot && typeof job.candidateSnapshot === "object" &&
    Object.hasOwn(job.candidateSnapshot, "savedPlanExecution"));
}

/** A malformed execution marker must fail, never fall through to new planning. */
export function assertSavedPlanExecution(job: SavedExecutionJob): void {
  const snapshot = job.candidateSnapshot as {
    savedPlanExecution?: { sourceJobId?: string; planHash?: string };
  };
  const execution = snapshot?.savedPlanExecution;
  const validation = job.designDirectorValidation as { status?: string } | null;
  if (!isSingleAttemptJob(job) || !execution ||
    !/^[a-f0-9-]{36}$/i.test(execution.sourceJobId ?? "") ||
    execution.sourceJobId === job.id || !job.designDirectorPlan ||
    validation?.status !== "valid" ||
    execution.planHash !== savedPlanHash(job.designDirectorPlan)) {
    throw new Error("Saved-plan execution identity/validation is invalid; no planning or render is authorized.");
  }
}