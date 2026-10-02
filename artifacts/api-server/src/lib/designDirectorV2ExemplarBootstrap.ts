import {
  configureDesignDirectorV2Exemplars,
  getConfiguredExemplarsReadiness,
} from "./designDirectorProviderV2.js";
import { loadRuntimeDesignQualityExemplars } from "./designQualityExemplars.js";

/**
 * Load and validate the approved local originals, then arm the V2 provider
 * guard. This startup-only helper performs no model/provider/network calls.
 */
export async function bootstrapDesignDirectorV2Exemplars(
  options: { cwd?: string; moduleUrl?: string } = {},
): Promise<{ loaded: boolean; count: number }> {
  const exemplars = await loadRuntimeDesignQualityExemplars(options);
  configureDesignDirectorV2Exemplars(exemplars);
  return getConfiguredExemplarsReadiness();
}