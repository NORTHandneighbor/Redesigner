/**
 * A development-only safety boundary for provider-free preview verification.
 * This never relaxes approved-media, architecture, or catalog-only requirements.
 */
export function previewDiagnosticsOnly(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.NODE_ENV === "development" &&
    env.REDESIGN_PREVIEW_DIAGNOSTICS_ONLY === "true";
}

/** Allow the explicitly requested job while leaving old jobs/assets untouched. */
export function previewBackgroundTasksPaused(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return previewDiagnosticsOnly(env) ||
    (env.NODE_ENV === "development" &&
      env.REDESIGN_AUTOMATIC_BACKGROUND_TASKS_PAUSED === "true");
}

/** Express API-relative paths; keep catalog uploads, auth, and reads available. */
export function previewProviderRoute(method: string, path: string): boolean {
  if (method.toUpperCase() !== "POST") return false;
  const normalized = path.toLowerCase().replace(/\/+$/, "");
  return [
    /^\/image-gen\/(?:restyle|restyle-status|process)$/,
    /^\/image-gen\/saved-designs\/[^/]+\/regenerate$/,
    /^\/home-images\/[^/]+\/restyle$/,
    /^\/internal\/design-director-v2\/jobs$/,
    /^\/catalog\/backfill-visual-attributes$/,
    // The web and mobile customer pipeline. These were previously left open
    // while /restyle was paused, so one client could generate and another could not.
    /^\/image-gen\/drafts$/,
    /^\/image-gen\/drafts\/[^/]+\/(?:analyze|prepare|execute|prepare-revision|revise)$/,
  ].some(pattern => pattern.test(normalized));
}

export function startPreviewBackgroundTasks(
  tasks: {
    cleanup(): void;
    resumeV1(): void;
    resumeV2(): void;
    probe(): void;
  },
  v2Enabled: boolean,
  diagnosticsOnly: boolean = previewBackgroundTasksPaused(),
): void {
  if (diagnosticsOnly) return;
  tasks.cleanup();
  tasks.resumeV1();
  if (v2Enabled) tasks.resumeV2();
  tasks.probe();
}