import {
  REDESIGN_PIPELINE_VERSIONS,
  type RedesignPipelineVersion,
} from "@workspace/db";

export const REDESIGN_PIPELINE_VERSION_ENV = "REDESIGN_PIPELINE_VERSION";

export function parseRedesignPipelineVersion(
  value: string | undefined,
): RedesignPipelineVersion {
  const normalized = value?.trim().toLowerCase() || "v1";
  if (!REDESIGN_PIPELINE_VERSIONS.includes(normalized as RedesignPipelineVersion)) {
    throw new Error(
      `${REDESIGN_PIPELINE_VERSION_ENV} must be one of: ${REDESIGN_PIPELINE_VERSIONS.join(", ")}`,
    );
  }
  return normalized as RedesignPipelineVersion;
}

export function configuredRedesignPipelineVersion(): RedesignPipelineVersion {
  return parseRedesignPipelineVersion(process.env[REDESIGN_PIPELINE_VERSION_ENV]);
}

export function isDesignDirectorV2Enabled(): boolean {
  return configuredRedesignPipelineVersion() === "v2";
}