const UNSUPPORTED_INSTALLATION_FAILURE =
  "The corrected plan was blocked by the installation safety check (a validator flag for unauthorized millwork/infrastructure, not a finding that construction occurred). Rendering never started; no generated image was saved. Code: V2_UNSUPPORTED_INSTALLATION.";

interface RestyleFailureRecord {
  pipelineVersion: unknown;
  status: unknown;
  designDirectorValidation: unknown;
  errorMessage: string | null;
}

function hasUnsupportedInstallationCorrectionConflict(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const correctedConflicts = (value as Record<string, unknown>).correctedConflicts;
  return Array.isArray(correctedConflicts) && correctedConflicts.some((conflict) =>
    Boolean(conflict) &&
    typeof conflict === "object" &&
    !Array.isArray(conflict) &&
    (conflict as Record<string, unknown>).code === "V2_UNSUPPORTED_INSTALLATION",
  );
}

/**
 * Convert the known V2 corrected-plan installation validator failure into a
 * safe explanation for users. Keep all other persisted failure messages
 * unchanged and never surface raw validator diagnostics.
 */
export function userFacingRestyleFailureReason(job: RestyleFailureRecord): string | null {
  if (
    job.pipelineVersion === "v2" &&
    job.status === "failed" &&
    hasUnsupportedInstallationCorrectionConflict(job.designDirectorValidation)
  ) {
    return UNSUPPORTED_INSTALLATION_FAILURE;
  }

  return job.errorMessage;
}