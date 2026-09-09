import app from "./app";
import path from "node:path";
import { logger } from "./lib/logger";
import { startGuestObjectCleanup } from "./lib/guestCleanup";
import { probeGraderHealth } from "./lib/interiorRestyle";
import { resumeRestyleJobs } from "./lib/restyleJobs";
import { resumeDesignDirectorV2Jobs } from "./lib/designDirectorV2";
import { configuredRedesignPipelineVersion } from "./lib/redesignPipelineVersion";
import {
  configureDesignDirectorV2Exemplars,
} from "./lib/designDirectorProviderV2";
import { loadDesignQualityExemplars } from "./lib/designDirectorV2ExemplarExperiment";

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
if (redesignPipelineVersion === "v2") {
  const cwd = process.cwd();
  const workspaceRoot = cwd.endsWith(path.join("artifacts", "api-server"))
    ? path.resolve(cwd, "../..")
    : cwd;
  const exemplars = await loadDesignQualityExemplars(workspaceRoot);
  configureDesignDirectorV2Exemplars(exemplars);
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
  startGuestObjectCleanup();
  void resumeRestyleJobs(pipelineLog);
  if (redesignPipelineVersion === "v2") {
    void resumeDesignDirectorV2Jobs(pipelineLog);
  }

  // Non-blocking grader health check — logs a warning if the structural
  // fidelity grader model is unreachable so silent skip is visible before
  // any restyle request arrives.
  probeGraderHealth(pipelineLog).catch(() => {/* never throws, but satisfy no-unhandled-rejection */});
});
