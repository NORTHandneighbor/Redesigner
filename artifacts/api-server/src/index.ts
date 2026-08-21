import app from "./app";
import { logger } from "./lib/logger";
import { startGuestObjectCleanup } from "./lib/guestCleanup";
import { probeGraderHealth } from "./lib/interiorRestyle";
import { resumeRestyleJobs } from "./lib/restyleJobs";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const pipelineLog = { info: (obj: unknown, msg: string) => logger.info(obj as object, msg) };

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  startGuestObjectCleanup();
  void resumeRestyleJobs(pipelineLog);

  // Non-blocking grader health check — logs a warning if the structural
  // fidelity grader model is unreachable so silent skip is visible before
  // any restyle request arrives.
  probeGraderHealth(pipelineLog).catch(() => {/* never throws, but satisfy no-unhandled-rejection */});
});
