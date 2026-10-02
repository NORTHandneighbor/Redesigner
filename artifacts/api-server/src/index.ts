import app from "./app";
import { logger } from "./lib/logger";
import { startGuestObjectCleanup } from "./lib/guestCleanup";
import { probeGraderHealth } from "./lib/interiorRestyle";
import { resumeRestyleJobs } from "./lib/restyleJobs";
import { resumeDesignDirectorV2Jobs } from "./lib/designDirectorV2";
import { configuredRedesignPipelineVersion, isV2PipelineVersion } from "./lib/redesignPipelineVersion";
import { bootstrapDesignDirectorV2Exemplars } from "./lib/designDirectorV2ExemplarBootstrap";
import { previewDiagnosticsOnly, previewBackgroundTasksPaused, startPreviewBackgroundTasks } from "./lib/previewDiagnostics";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);
const redesignPipelineVersion = configuredRedesignPipelineVersion();

// V2 has four hash- and dimension-locked reasoning exemplars. Resolve them
// before opening the listener so a missing or drifted authority fails startup,
// never silently falling back to an unqualified prompt.
if (isV2PipelineVersion(redesignPipelineVersion)) {
  const readiness = await bootstrapDesignDirectorV2Exemplars();
  logger.info({ approvedExampleCount: readiness.count }, "Approved design-quality originals validated and configured");
}

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const pipelineLog = { info: (obj: unknown, msg: string) => logger.info(obj as object, msg) };

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port, redesignPipelineVersion }, "Server listening");
  const diagnosticsOnly = previewDiagnosticsOnly();
  const backgroundTasksPaused = previewBackgroundTasksPaused();
  startPreviewBackgroundTasks({
    cleanup: () => startGuestObjectCleanup(),
    resumeV1: () => { void resumeRestyleJobs(pipelineLog); },
    resumeV2: () => { void resumeDesignDirectorV2Jobs(pipelineLog); },
    probe: () => { void probeGraderHealth(pipelineLog).catch(() => {}); },
  }, isV2PipelineVersion(redesignPipelineVersion), backgroundTasksPaused);
  if (backgroundTasksPaused) {
    logger.info({ diagnosticsOnly, backgroundTasksPaused }, "Automatic jobs, cleanup, and provider probes paused; explicit generation follows the preview generation setting");
  }
});
