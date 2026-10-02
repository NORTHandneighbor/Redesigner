import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { getConfiguredExemplarsReadiness } from "../lib/designDirectorProviderV2";
import { configuredRedesignPipelineVersion } from "../lib/redesignPipelineVersion";
import { previewDiagnosticsOnly } from "../lib/previewDiagnostics";
import { CATALOG_ROLE_MATCH_POLICY } from "../lib/catalogCasting";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const exemplars = getConfiguredExemplarsReadiness();
  res.setHeader("X-Redesign-Pipeline", configuredRedesignPipelineVersion());
  res.setHeader("X-Approved-Design-Examples", String(exemplars.count));
  res.setHeader("X-Approved-Design-Examples-Ready", String(exemplars.loaded));
  res.setHeader("X-Preview-Generation", previewDiagnosticsOnly() ? "paused" : "enabled");
  res.setHeader("X-Catalog-Role-Policy", CATALOG_ROLE_MATCH_POLICY);
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

export default router;
