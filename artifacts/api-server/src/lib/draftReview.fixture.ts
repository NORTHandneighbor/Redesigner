/** Offline browser fixture. Not imported by any server startup or production route. */
import sharp from "sharp";
import { AppDraftService } from "./appDraftService.js";
import { sha256 } from "./draftOnlyRender.js";
import { revisionRequestBody } from "./draftRevisionRenderer.js";
export async function offlineDraftReview() {
  const id = "11111111-1111-4111-8111-111111111111";
  const image = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#c8baa6" } }).png().toBuffer();
  const products = [{ productId: "cabinet", name: "Cameron" }, { productId: "couch", name: "Radley" },
    { productId: "rug", name: "Stripe Rug" }, { productId: "light", name: "Lucca" }];
  const status = { id, status: "draft-review-required", approved: false, estimatedFit: true,
    createdAt: new Date().toISOString(), executeBefore: Date.now() + 3600000, roomType: "living room", products };
  const files = new Map<string, Buffer>([["state.json", Buffer.from(JSON.stringify(status))], ["draft.png", image], ["original-room.png", image],
    ["input-manifest.json", Buffer.from(JSON.stringify({ source: { sha256: sha256(image) },
      products: products.map(p => ({ candidate: { id: p.productId, name: p.name }, sha256: sha256(image) })) }))]]);
  for (let i = 2; i <= 5; i++) files.set(`product-${i}.png`, image);
  let renderCalls = 0;
  const forbidden = async (): Promise<never> => { throw new Error("Live provider / original flow forbidden in fixture"); };
  const service = new AppDraftService({
    read: async (_id, f) => { const b = files.get(f); if (!b) throw Object.assign(new Error("Not found"), { code: "ENOENT" }); return b; },
    write: async (_id, f, b, exclusive = true) => { if (exclusive && files.has(f)) throw new Error("Already exists"); files.set(f, b); },
    source: forbidden, product: forbidden, analyzeRoom: forbidden, execute: forbidden,
    revise: async (input, before) => {
      renderCalls++; const body = await revisionRequestBody(input); await before(body);
      return { bytes: image, contentType: "image/png", requestBodySha256: sha256(body) };
    },
  });
  return { service, status, files, renderCalls: () => renderCalls };
}