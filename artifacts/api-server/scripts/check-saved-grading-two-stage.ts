/**
 * Isolated, explicitly authorized two-stage QC. Pure grading imports only:
 * no database, server, generation, approvals, workers, SDK retries or fallback.
 * A new receipt directory and per-stage dispatch locks prevent accidental reruns.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { gradeFromFrozenObservations } from "../src/lib/managedPostRenderEvidence.js";
import { buildGradingImageInputs } from "../src/lib/gradingImageIdentity.js";
import { identifyRequirements, placementExpectations } from "../src/lib/gradingRequirements.js";
import { assessObservedLandmarks, parseGradingObservations } from "../src/lib/gradingObservations.js";
import { evaluateFreshCatalogCompliance } from "../src/lib/designImageQuality.js";

const root = path.resolve(process.cwd(), "../..");
const prior = path.join(root, "attached_assets/live-grading-20261002-independent-single-check");
const stem = "5ef32973-0018-482e-8be7-65bd5055afd9";
const folder = process.argv[2];
const preflight = process.argv.includes("--preflight");
if (!folder || !/^attached_assets\/live-grading-[a-zA-Z0-9_-]+$/.test(folder)) {
  throw new Error("Supply a predetermined new attached_assets/live-grading-* directory");
}
if (!preflight && !process.argv.includes("--authorized-two-stage")) throw new Error("Explicit live authorization flag missing");
if (process.env.REDESIGN_AUTOMATIC_BACKGROUND_TASKS_PAUSED !== "true" ||
    process.env.REDESIGN_PREVIEW_DIAGNOSTICS_ONLY !== "true") throw new Error("Paused safeguards not confirmed");
if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY || !process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) {
  throw new Error("Managed vision configuration unavailable");
}
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const oldReceipt = JSON.parse(await readFile(path.join(prior, "request-receipt.json"), "utf8"));
const originalHashes = oldReceipt.originalHashes as Record<string, string>;
// Hash audit artifacts without reading or supplying their conclusions.
for (const [file, expected] of Object.entries(originalHashes)) {
  if (hash(await readFile(path.join(root, "attached_assets", file))) !== expected) {
    throw new Error(`Original evidence changed: ${file}; no request made`);
  }
}
const evidence = JSON.parse(await readFile(path.join(root, "attached_assets", `saved-plan-render-${stem}-evidence.json`), "utf8"));
const plan = evidence.preflight.validation.plan;
const products: Array<{ id: string; name: string }> = oldReceipt.derivativeHashes.slice(2).map((entry: { label: string }) => {
  const match = entry.label.match(/imageId=catalog:([^;]+); role=selected product (.+); sha256=/);
  if (!match) throw new Error("Saved catalog image identity missing");
  return { id: match[1], name: match[2] };
});
if (plan.catalogSelections.length !== products.length ||
    plan.catalogSelections.some((p: { productId: string }, i: number) => p.productId !== products[i]?.id)) {
  throw new Error("Accepted product order does not match saved images");
}
const images: Buffer[] = [];
for (const derivative of oldReceipt.derivativeHashes) {
  const bytes = await readFile(path.join(prior, derivative.file));
  if (hash(bytes) !== derivative.sha256) throw new Error("Saved image derivative hash mismatch");
  images.push(bytes);
}
const inline = (bytes: Buffer) => `data:image/jpeg;base64,${bytes.toString("base64")}`;
const references = products.map((p: { id: string; name: string }, i: number) => ({
  productId: p.id, productName: p.name, url: inline(images[i + 2]!),
  requiredRole: plan.catalogSelections[i].role, prominent: true,
}));
const inputs = buildGradingImageInputs(inline(images[0]!), inline(images[1]!), references);
const requirements = identifyRequirements([
  ...placementExpectations(plan.catalogSelections, products),
  ...plan.designMoves.map((move: { instruction: string }) => ({ expectedDescription: move.instruction })),
]);
const destination = path.join(root, folder);
const save = (name: string, value: unknown) => writeFile(
  path.join(destination, name), JSON.stringify(value, null, 2), { flag: "wx" },
);
const deepFreeze = (value: unknown): void => {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
};
let calls = 0, frozenSceneHash: string | undefined;
let failure: { name: string; message: string } | undefined;
const nativeFetch = globalThis.fetch;
// Any unexpected network activity fails locally. Only the callback below may
// invoke native fetch, at the single fixed text-output endpoint.
globalThis.fetch = async () => { throw new Error("Unexpected network activity prohibited"); };
if (!preflight) {
  await mkdir(destination); // No recursive reuse: existing run means stop.
  await save("authorization-lock.json", {
    maxRequests: 2, stageOrder: ["post_render_observations", "post_render_comparison"],
    noRetries: true, noRendering: true, noApproval: true, backgroundJobsPaused: true,
    observationReceivesRequirements: false, auditConclusionsIncluded: false,
    source: "existing saved source/output/catalog derivatives, byte-identical to prior receipt",
    originalHashes, imageManifest: inputs.manifest,
  });
  for (let i = 0; i < images.length; i++) {
    await writeFile(path.join(destination, `received-image-${i + 1}.jpg`), images[i]!, { flag: "wx" });
  }
  await save("accepted-requirements.json", requirements); // Local only, never included in observation request.
}
try {
  const report = await gradeFromFrozenObservations(inputs, "earthy-modern", requirements, references, true,
    async (name, system, content, schema) => {
      const stage = calls + 1;
      if (stage > 2 || name !== (stage === 1 ? "post_render_observations" : "post_render_comparison")) {
        throw new Error("Unauthorized stage or retry prohibited");
      }
      const body = {
        model: "gpt-5.4-mini",
        messages: [{ role: "system", content: system }, { role: "user", content }],
        response_format: { type: "json_schema", json_schema: { name, strict: true, schema } },
        max_completion_tokens: 9000, temperature: 0,
      };
      const exactBody = JSON.stringify(body);
      if (stage === 1) {
        if (requirements.some(r => exactBody.includes(r.expectedDescription)) ||
            requirements.some(r => exactBody.includes(r.requirementId))) {
          throw new Error("Accepted placement leaked into observation request; not sent");
        }
        if (JSON.stringify(content) !== JSON.stringify(inputs.content)) throw new Error("Observation images changed");
        if (preflight) {
          console.log(JSON.stringify({ offlinePreflight: "passed", imageHashesVerified: images.length,
            requirements: requirements.length, observationPlacementLeak: false, providerRequests: 0 }));
          throw new Error("OFFLINE_PREFLIGHT_COMPLETE");
        }
      } else {
        const parts = content as Array<{ type: string; text: string }>;
        if (parts.length !== 1 || parts[0]?.type !== "text") throw new Error("Comparison must be text-only");
        const comparison = JSON.parse(parts[0].text);
        if (!frozenSceneHash || hash(JSON.stringify(comparison.observations)) !== frozenSceneHash) {
          throw new Error("Comparison observations differ from frozen first-stage response");
        }
        if (JSON.stringify(comparison.requirements) !== JSON.stringify(requirements)) {
          throw new Error("Comparison requirements changed");
        }
        await save("comparison-freeze-check.json", { frozenSceneHash, matching: true, images: 0 });
      }
      const prefix = `stage-${stage}`;
      await writeFile(path.join(destination, `${prefix}-request-body.json`), exactBody, { flag: "wx" });
      await save(`${prefix}-request-receipt.json`, {
        schemaName: name, model: body.model, requestBodySha256: hash(exactBody),
        preparedAt: new Date().toISOString(), credentialHeadersOmitted: true,
        frozenSceneHash: frozenSceneHash ?? null, requirementsIncluded: stage === 2,
        auditConclusionsIncluded: false, retries: 0,
      });
      calls++;
      await save(`${prefix}-dispatch-lock.json`, { attempt: calls, at: new Date().toISOString() });
      const response = await nativeFetch(
        `${process.env.AI_INTEGRATIONS_OPENAI_BASE_URL!.replace(/\/$/, "")}/chat/completions`,
        {
          method: "POST", headers: {
            Authorization: `Bearer ${process.env.AI_INTEGRATIONS_OPENAI_API_KEY}`,
            "Content-Type": "application/json",
          }, body: exactBody, signal: AbortSignal.timeout(60_000),
        },
      );
      const raw = await response.text();
      await writeFile(path.join(destination, `${prefix}-response-body.json`), raw, { flag: "wx" });
      const payload = JSON.parse(raw);
      await save(`${prefix}-response-receipt.json`, {
        httpStatus: response.status, providerRequestId: response.headers.get("x-request-id"),
        receivedAt: new Date().toISOString(), responseBodySha256: hash(raw),
        finishReason: payload.choices?.[0]?.finish_reason ?? null, usage: payload.usage ?? null,
      });
      if (!response.ok) throw new Error(`Stage ${stage} HTTP ${response.status}: ${payload.error?.message ?? "provider error"}`);
      const message = payload.choices?.[0]?.message;
      if (message?.refusal) throw new Error(`Stage ${stage} refusal: ${message.refusal}`);
      if (payload.choices?.[0]?.finish_reason !== "stop") {
        throw new Error(`Stage ${stage} incomplete response: finish_reason=${payload.choices?.[0]?.finish_reason}`);
      }
      const result = JSON.parse(message?.content ?? "");
      await save(`${prefix}-structured-response.json`, result);
      if (stage === 1) {
        const scene = parseGradingObservations(result.report?.observations, references.map(r => r.productId));
        frozenSceneHash = hash(JSON.stringify(scene));
        await save("frozen-observations.json", scene);
        await save("observation-freeze-receipt.json", {
          frozenAt: new Date().toISOString(), sha256: frozenSceneHash,
          source: "stage-1 response, before comparing requirements", auditConclusionsIncluded: false,
        });
        deepFreeze(scene);
      }
      return result;
    });
  await save("parsed-result.json", {
    report, landmarks: assessObservedLandmarks(report.observations!),
    diagnostic: evaluateFreshCatalogCompliance(report, references),
    diagnosticOnly: true, draftStillUnapproved: true,
  });
} catch (error) {
  const err = error as Error;
  if (preflight && err.message === "OFFLINE_PREFLIGHT_COMPLETE") {
    // Intentional offline termination, no directory or dispatch lock created.
  } else {
    failure = { name: err.name, message: err.message };
    if (!preflight) await save("failure.json", { stage: calls, ...failure, retries: 0, stopped: true });
    console.error(JSON.stringify({ failure, calls, noFurtherCalls: true }));
  }
} finally {
  globalThis.fetch = nativeFetch;
  if (!preflight) {
    const unchanged = await Promise.all(Object.entries(originalHashes).map(async ([file, originalSha256]) => ({
      file, originalSha256, sha256: hash(await readFile(path.join(root, "attached_assets", file))),
    })));
    await save("completion-receipt.json", {
      providerRequests: calls, generatedImages: 0, approvals: 0, retries: 0,
      backgroundJobsResumed: false, originalFilesUnchanged: unchanged.every(f => f.sha256 === f.originalSha256),
      unchanged, failure: failure ?? null, completedAt: new Date().toISOString(),
    });
    console.log(JSON.stringify({ folder, providerRequests: calls, failure: failure ?? null }));
  }
}
process.exitCode = failure ? 1 : 0;