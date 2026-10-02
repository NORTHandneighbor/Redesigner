import { createHash } from "node:crypto";
import type { CatalogGradeReference } from "./designImageQuality.js";

export interface GradingImageEvidence {
  manifest: Array<{ imageNumber: number; imageId: string; role: string; sha256: string }>;
  bindings: {
    evaluatedImageId: "generated-output";
    architectureSourceImageId: "source-room";
    catalogFindings: Array<{ productId: string; observedImageId: "generated-output"; referenceImageId: string }>;
    interventionFindings: Array<{ index?: number; requirementId?: string; observedImageId: "generated-output" }>;
  };
}

export const GRADING_IMAGE_AUTHORITY =
  "Every finding describes generated-output (Image 2), never source-room or catalog staging. " +
  "Use source-room (Image 1) only as the comparison authority for architecture/camera/finishes and removal of source movables. " +
  "A movable seen only in source-room is not retained in generated-output. " +
  "Catalog images establish selected product identity, not permission to add their staging props. " +
  "Return report and imageBindings. Bind each catalog finding to generated-output and its exact catalog:<productId> reference; " +
  "bind every required intervention by its supplied stable requirementId to generated-output; observation-only requests have no interventions. " +
  "Do not infer a violation from a prohibited item named in an instruction; verify it is visible in generated-output.";

/** Inline bytes freeze the references received by the grader; no remote URL ambiguity. */
export function buildGradingImageInputs(source: string, generated: string, references: readonly CatalogGradeReference[]) {
  const manifest: GradingImageEvidence["manifest"] = [];
  const content: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string; detail: "high" } }> = [];
  const add = (imageId: string, role: string, url: string) => {
    if (!/^data:image\/[^;,]+;base64,/.test(url)) throw new Error("Grading inputs must be frozen inline image bytes");
    const sha256 = createHash("sha256").update(Buffer.from(url.split(",")[1]!, "base64")).digest("hex");
    const imageNumber = manifest.length + 1;
    manifest.push({ imageNumber, imageId, role, sha256 });
    content.push({ type: "text", text: `Image ${imageNumber}; imageId=${imageId}; role=${role}; sha256=${sha256}.` });
    content.push({ type: "image_url", image_url: { url, detail: "high" } });
  };
  add("source-room", "original room comparison authority, NOT the result being evaluated", source);
  add("generated-output", "ONLY finished result to evaluate", generated);
  for (const reference of references) add(`catalog:${reference.productId}`, `selected product ${reference.productName}`, reference.url);
  content.push({ type: "text", text: GRADING_IMAGE_AUTHORITY });
  return { content, manifest };
}

export function boundGradingSchema<T>(reportSchema: T, references: readonly CatalogGradeReference[], requirements?: readonly string[]) {
  const generated = { type: "string", enum: ["generated-output"] };
  const productIds = references.map(r => r.productId);
  return {
    type: "object", additionalProperties: false, required: ["report", "imageBindings"],
    properties: {
      report: reportSchema,
      imageBindings: {
        type: "object", additionalProperties: false,
        required: ["evaluatedImageId", "architectureSourceImageId", "catalogFindings", "interventionFindings"],
        properties: {
          evaluatedImageId: generated,
          architectureSourceImageId: { type: "string", enum: ["source-room"] },
          catalogFindings: {
            type: "array", items: {
              type: "object", additionalProperties: false,
              required: ["productId", "observedImageId", "referenceImageId"],
              properties: {
                productId: productIds.length ? { type: "string", enum: productIds } : { type: "string" },
                observedImageId: generated,
                referenceImageId: productIds.length
                  ? { type: "string", enum: productIds.map(id => `catalog:${id}`) } : { type: "string" },
              },
            },
          },
          interventionFindings: {
            type: "array", ...(requirements ? { minItems: requirements.length, maxItems: requirements.length } : {}), items: {
              type: "object", additionalProperties: false, required: [requirements ? "requirementId" : "index", "observedImageId"],
              properties: requirements
                ? { requirementId: { type: "string", ...(requirements.length ? { enum: requirements } : {}) }, observedImageId: generated }
                : { index: { type: "integer", minimum: 0 }, observedImageId: generated },
            },
          },
        },
      },
    },
  };
}

/** Reject a usable-looking report if its observations are bound to another image. */
export function parseBoundGradingResponse(
  raw: unknown, references: readonly CatalogGradeReference[], interventionCount: number | readonly string[],
  manifest: GradingImageEvidence["manifest"],
): { report: unknown; imageEvidence: GradingImageEvidence } {
  const value = raw as { report?: unknown; imageBindings?: GradingImageEvidence["bindings"] };
  const b = value?.imageBindings;
  const expectedImages = ["source-room", "generated-output", ...references.map(r => `catalog:${r.productId}`)];
  if (manifest.length !== expectedImages.length || manifest.some((m, i) =>
    m.imageNumber !== i + 1 || m.imageId !== expectedImages[i] || !/^[a-f0-9]{64}$/.test(m.sha256))) {
    throw new Error("Missing or incorrect frozen image manifest");
  }
  if (!value?.report || !b || b.evaluatedImageId !== "generated-output" ||
    b.architectureSourceImageId !== "source-room" || !Array.isArray(b.catalogFindings) ||
    !Array.isArray(b.interventionFindings)) throw new Error("Missing or incorrect grader image authority");
  const ids = new Set(references.map(r => r.productId));
  const seen = new Set<string>();
  for (const finding of b.catalogFindings) {
    if (!ids.has(finding.productId) || seen.has(finding.productId) ||
      finding.observedImageId !== "generated-output" || finding.referenceImageId !== `catalog:${finding.productId}`) {
      throw new Error("Catalog finding attributed to the wrong image");
    }
    seen.add(finding.productId);
  }
  if (seen.size !== ids.size) throw new Error("Incomplete catalog image bindings");
  const indices = new Set<number | string>();
  for (const finding of b.interventionFindings) {
    const id = Array.isArray(interventionCount) ? finding.requirementId : finding.index;
    const valid = typeof interventionCount === "number"
      ? typeof id === "number" && Number.isInteger(id) && id >= 0 && id < interventionCount
      : typeof id === "string" && interventionCount.includes(id);
    if (!valid || id === undefined || indices.has(id) || finding.observedImageId !== "generated-output") {
      throw new Error("Intervention finding attributed to the wrong image");
    }
    indices.add(id);
  }
  if (indices.size !== (typeof interventionCount === "number" ? interventionCount : interventionCount.length)) throw new Error("Incomplete intervention image bindings");
  return { report: value.report, imageEvidence: { manifest, bindings: b } };
}