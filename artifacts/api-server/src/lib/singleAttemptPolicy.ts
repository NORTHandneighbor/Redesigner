/** Immutable, job-scoped opt-out from paid corrections, retries, and recovery. */
export function isSingleAttemptJob(job: { id?: unknown; candidateSnapshot?: unknown }): boolean {
  const snapshot = job.candidateSnapshot;
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return false;
  const policy = (snapshot as Record<string, unknown>).executionPolicy;
  return Boolean(policy && typeof policy === "object" && !Array.isArray(policy) &&
    (policy as Record<string, unknown>).mode === "single-attempt");
}