import {
  REDESIGN_PIPELINE_VERSIONS,
  type RedesignPipelineVersion,
} from "@workspace/db";

export const REDESIGN_PIPELINE_VERSION_ENV = "REDESIGN_PIPELINE_VERSION";
export const V2_PIPELINE_VERSIONS = ["v2", "v2-fresh"] as const;

export function isV2PipelineVersion(value: string): value is (typeof V2_PIPELINE_VERSIONS)[number] {
  return (V2_PIPELINE_VERSIONS as readonly string[]).includes(value);
}

export function parseRedesignPipelineVersion(
  value: string | undefined,
): RedesignPipelineVersion {
  const normalized = value?.trim().toLowerCase() || "v2-fresh";
  if (!REDESIGN_PIPELINE_VERSIONS.includes(normalized as RedesignPipelineVersion)) {
    throw new Error(
      `${REDESIGN_PIPELINE_VERSION_ENV} must be one of: ${REDESIGN_PIPELINE_VERSIONS.join(", ")}`,
    );
  }
  return normalized as RedesignPipelineVersion;
}

export function configuredRedesignPipelineVersion(): RedesignPipelineVersion {
  const configured = parseRedesignPipelineVersion(process.env[REDESIGN_PIPELINE_VERSION_ENV]);
  // Existing stored V2 jobs retain their policy. New requests using the former
  // V2 configuration adopt the explicit fresh-catalog policy.
  return configured === "v2" ? "v2-fresh" : configured;
}

export function isDesignDirectorV2Enabled(): boolean {
  return isV2PipelineVersion(configuredRedesignPipelineVersion());
}