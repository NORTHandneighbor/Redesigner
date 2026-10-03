import assert from "node:assert/strict";
import sharp from "sharp";
import { editRoomWithReferences, outputSizeForSource, serializeImageEditRequest, assertProductReferenceCapacity } from "./openaiImage.js";
import { sha256 } from "./draftOnlyRender.js";
import type { DraftCorrectionSet } from "@workspace/api-zod";
import { draftSectionalInstructions } from "./draftSectionalConfiguration.js";
import type { V2RendererCatalogCandidate } from "./designDirectorRendererV2.js";

export interface RevisionRenderInput {
  base: Buffer; original: Buffer;
  references: Array<{ productId: string; name: string; bytes: Buffer; candidate?: V2RendererCatalogCandidate & { id: string } }>;
  request: DraftCorrectionSet; architectureLocks: unknown;
}
export function revisionPrompt(input: RevisionRenderInput): string {
  return [
    "LOCAL CUSTOMER CORRECTION, NOT A NEW ROOM DESIGN.",
    "Image 1 is the accepted existing draft: it alone controls camera, crop, perspective, room proportions and current furniture placements.",
    "Image 2 is the untouched original room: use it ONLY for explicitly requested restoration and as fixed-geometry evidence. Do not reset or redesign the room.",
    ...input.references.map((p, i) => `Image ${i + 3} is the exact saved catalog reference for ${p.name} (${p.productId}).`),
    `Immutable changed-product metadata: ${JSON.stringify(input.references.map(({ productId, candidate }) => ({ productId, candidate })))}`,
    ...draftSectionalInstructions([...new Map(input.references.filter(p => p.candidate).map(p => [p.productId, p.candidate!])).values()]),
    "Apply ONLY the saved corrections in their normalized marked rectangles. Include the destination within the marked area for moves.",
    "Preserve every product not explicitly changed: its exact identity, silhouette, scale, orientation, color and location. Preserve all unselected objects including the TV.",
    "By default lock walls, windows, doors, openings, ceiling, flooring, permanent built-ins, camera viewpoint and room proportions.",
    "A correction's architectureChange=true authorizes ONLY its specifically described architectural change inside its marked area; it never releases other locks.",
    "Keep the exact full-frame Image 1 dimensions and framing. Do not zoom, reframe or change lighting or mood. Do not add products or decor.",
    "Wrong-product corrections mean match that named product's saved catalog photo, not invent a replacement. Remove only the named selected item.",
    `Frozen architecture evidence and existing authorization: ${JSON.stringify(input.architectureLocks)}`,
    `Saved requested changes (no other edits authorized): ${JSON.stringify(input.request.corrections)}`,
    ...input.request.summary,
  ].join("\n");
}
const image = (bytes: Buffer) => ({ buffer: bytes, contentType: "image/png" });
export async function revisionRequestBody(input: RevisionRenderInput) {
  assertProductReferenceCapacity(1 + input.references.length);
  const size = await outputSizeForSource(image(input.base));
  return serializeImageEditRequest([image(input.base), image(input.original), ...input.references.map(p => image(p.bytes))],
    revisionPrompt(input), size);
}
/** Hard pixel boundary: a provider cannot alter anything outside approved rectangles. */
export async function compositeRevision(base: Buffer, edited: Buffer, request: DraftCorrectionSet) {
  const { width, height } = await sharp(base).metadata();
  assert(width && height, "Base draft has no dimensions");
  const normalized = await sharp(edited, { failOn: "error", limitInputPixels: 40_000_000 })
    .resize(width, height, { fit: "fill" }).png().toBuffer();
  const overlays = [];
  for (const { region: r } of request.corrections) {
    const left = Math.floor(r.x * width), top = Math.floor(r.y * height);
    const w = Math.min(width - left, Math.max(1, Math.ceil(r.width * width)));
    const h = Math.min(height - top, Math.max(1, Math.ceil(r.height * height)));
    overlays.push({ input: await sharp(normalized).extract({ left, top, width: w, height: h }).toBuffer(), left, top });
  }
  return sharp(base).composite(overlays).png().toBuffer();
}
/** Separate adapter; the original draft compiler/renderer is intentionally untouched. */
export async function renderDraftRevision(input: RevisionRenderInput, beforeSubmit: (body: string) => Promise<void>,
  onPrediction?: (prediction: { id: string; status: string }) => Promise<void>) {
  const body = await revisionRequestBody(input);
  const result = await editRoomWithReferences(image(input.base),
    [image(input.original), ...input.references.map(p => image(p.bytes))], revisionPrompt(input),
    await outputSizeForSource(image(input.base)), {
      onPrediction,
      beforeSubmit: async actual => {
        assert.equal(actual.body, body, "Revision outbound body changed");
        await beforeSubmit(actual.body);
      },
    });
  return { bytes: result.buffer, contentType: result.contentType, requestBodySha256: sha256(body) };
}