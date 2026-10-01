export interface CatalogReferenceWarning {
  productId: string;
  productName: string;
  reason: string;
  stage: "planning" | "rendering";
}

function safePublicText(value: string): string {
  return value.replace(/https?:\/\/[^\s]+/gi, "[image reference]")
    .replace(/[\r\n\t]+/g, " ").trim().slice(0, 300);
}

/** Expose omission reasons, never storage credentials or signed reference URLs. */
export function publicCatalogWarnings(job: {
  candidateSnapshot?: unknown;
  designDirectorValidation?: unknown;
}): CatalogReferenceWarning[] {
  const warnings: CatalogReferenceWarning[] = [];
  for (const container of [job.candidateSnapshot, job.designDirectorValidation]) {
    if (!container || typeof container !== "object" || Array.isArray(container)) continue;
    const entries = (container as Record<string, unknown>).catalogReferenceWarnings;
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const warning = entry as Record<string, unknown>;
      if (typeof warning.productId !== "string" ||
        typeof warning.productName !== "string" || typeof warning.reason !== "string" ||
        (warning.stage !== "planning" && warning.stage !== "rendering")) continue;
      const normalized: CatalogReferenceWarning = {
        productId: safePublicText(warning.productId),
        productName: safePublicText(warning.productName),
        reason: safePublicText(warning.reason),
        stage: warning.stage,
      };
      if (!normalized.productId || !normalized.productName || !normalized.reason) continue;
      if (!warnings.some((existing) => existing.productId === normalized.productId &&
        existing.stage === normalized.stage && existing.reason === normalized.reason)) {
        warnings.push(normalized);
      }
    }
  }
  return warnings;
}