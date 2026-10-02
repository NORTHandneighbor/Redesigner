/**
 * Explicit operator-only, single-render CLI. Never called by a queue or route.
 * --verify-only performs local preflight; --execute requires the pinned scope.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { prepareDraftOnlyRender, executeDraftOnlyRender, sha256 } from "../lib/draftOnlyRender.js";
import type { DesignDirectorPlan } from "../lib/designDirectorPlanV2.js";
import type { V2RendererCatalogCandidate } from "../lib/designDirectorRendererV2.js";

const args = process.argv.slice(2).filter(a => a !== "--");
const [mode, target] = args;
assert(["--verify-only", "--execute"].includes(mode) && target,
  "Pass --verify-only or --execute and a NEW attached_assets directory");
const root = process.cwd().endsWith(path.join("artifacts", "api-server")) ?
  path.resolve(process.cwd(), "../..") : process.cwd();
const outputDir = path.resolve(root, target);
assert(outputDir.startsWith(path.join(root, "attached_assets") + path.sep));
assert.equal(process.env.REDESIGN_AUTOMATIC_BACKGROUND_TASKS_PAUSED, "true",
  "Background jobs must remain paused");
assert.equal(process.env.REDESIGN_PREVIEW_DIAGNOSTICS_ONLY, "true",
  "Preview must remain evidence-only");
const prefix = "5ef32973-0018-482e-8be7-65bd5055afd9";
const evidenceBytes = await readFile(path.join(root, `attached_assets/saved-plan-render-${prefix}-evidence.json`));
assert.equal(sha256(evidenceBytes), "0db8a0a59d6c12121a03574f1915ae74417dcf7051111cae3fe87cbb402260d7");
const evidence = JSON.parse(evidenceBytes.toString());
assert.equal(evidence.preflight.validation.status, "valid", "Saved plan was not accepted");
const traceBytes = await readFile(path.join(root, `attached_assets/qc-audit-${prefix}-trace.json`));
assert.equal(sha256(traceBytes), "5c8286380024ccca74aabe7e96dda8b046f8f891c42dafccb74674da3adfe837");
const trace = JSON.parse(traceBytes.toString());
const plan = evidence.preflight.validation.plan as DesignDirectorPlan;
const products = await Promise.all(plan.catalogSelections.map(async selection => {
  const candidate = trace.selectedProducts.find((p: V2RendererCatalogCandidate) => p.id === selection.productId);
  const ref = trace.currentCatalogReferences.find((r: {productId: string}) => r.productId === selection.productId);
  assert(candidate && ref, "Missing same selected catalog product/reference");
  return { candidate, bytes: await readFile(path.join(root, ref.file)), sha256: ref.currentReferenceHash };
}));
const prepared = await prepareDraftOnlyRender({
  outputDir, plan, expectedPlanHash: evidence.planHash,
  source: {
    bytes: await readFile(path.join(root, `attached_assets/qc-audit-${prefix}-source.png`)),
    sha256: evidence.sourceImageSha256,
  },
  products,
});
console.log(JSON.stringify({
  stage: "preflight-passed", mode, outputDir: path.relative(root, outputDir),
  requestBodySha256: prepared.bodySha256, compilerWordCount: prepared.compilation.wordCount,
  references: prepared.compilation.redactedReferenceManifest,
  planningCalls: 0, gradingCalls: 0, maximumRenderAttempts: mode === "--execute" ? 1 : 0,
}));
if (mode === "--execute") {
  // This durable cross-run scope lock is shared by all output directories.
  // A process loss or failed submission does NOT authorize another attempt.
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path.join(root, "attached_assets/authorized-single-draft-render-20261002.lock.json"),
    JSON.stringify({ policy: "one-authorized-render-no-retry-no-recovery", outputDir: target,
      requestBodySha256: prepared.bodySha256, claimedAt: new Date().toISOString() }), { flag: "wx" });
  const receipt = await executeDraftOnlyRender(prepared);
  console.log(JSON.stringify(receipt));
}