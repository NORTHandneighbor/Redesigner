/** Isolated browser-test data. Never imported by application startup. All writes stay in a Map. */
import sharp from "sharp";
import { AppDraftService } from "./appDraftService.js";
import { sha256 } from "./draftOnlyRender.js";
import { revisionRequestBody } from "./draftRevisionRenderer.js";
import type { GuidedRevisionProduct } from "@workspace/api-zod";

export async function offlineGuidedRevision() {
  const id = "22222222-2222-4222-8222-222222222222";
  const image = await sharp(Buffer.from(`<svg width="800" height="520" xmlns="http://www.w3.org/2000/svg">
    <rect width="800" height="520" fill="#f2eadc"/><path d="M0 365H800V520H0" fill="#c6ae8e"/>
    <rect x="555" y="85" width="155" height="190" rx="2" fill="#dae4df" stroke="#988b76" stroke-width="8"/>
    <path d="M633 90V270M560 182H707" stroke="#988b76" stroke-width="5"/>
    <ellipse cx="400" cy="439" rx="230" ry="52" fill="#e4d8c2" stroke="#b3a085"/>
    <rect x="116" y="248" width="310" height="128" rx="18" fill="#a99e84"/><rect x="98" y="283" width="40" height="96" rx="10" fill="#8f866e"/>
    <rect x="408" y="283" width="40" height="96" rx="10" fill="#8f866e"/><path d="M223 257V320M327 257V320" stroke="#8f866e" stroke-width="3"/>
    <rect x="547" y="284" width="173" height="98" fill="#c4b89e" stroke="#8f846e" stroke-width="3"/>
    <path d="M590 286V380M633 286V380M677 286V380M549 333H718" stroke="#8f846e" stroke-width="3"/>
    <path d="M400 0V72M360 96H440M370 74L358 121M430 74L442 121" stroke="#5d584d" stroke-width="5"/>
    <text x="24" y="34" font-size="17" font-family="sans-serif" fill="#56513e">OFFLINE UI EXAMPLE — NOT A GENERATED CUSTOMER IMAGE</text>
    </svg>`)).png().toBuffer();
  const product = (productId: string, name: string, category: string, widthIn: number, depthIn: number,
    color: string, variantIds: string[] = [], styleTags = ["classic"]): GuidedRevisionProduct =>
    ({ productId, name, category, widthIn, depthIn, color, variantIds, styleTags, productSource: "catalog", placementIntent: "" });
  const catalog = [product("sofa", "Sofa — light beige", "sofa", 96, 40, "light beige", ["dark-sofa", "small-sofa"]),
    product("dark-sofa", "Sofa — darker beige", "sofa", 96, 40, "darker beige"),
    product("small-sofa", "Compact sofa — beige", "sofa", 72, 36, "light beige"),
    product("rug", "Stripe Rug — 5 × 7", "rug", 60, 84, "cream", ["large-rug"]),
    product("large-rug", "Stripe Rug — 6 × 9", "rug", 72, 108, "cream"),
    product("light", "Fixed Iron Chandelier", "chandelier", 24, 24, "iron"),
    product("cabinet", "Private Find Cabinet", "cabinet", 48, 18, "oak")];
  const chosen = ["sofa", "rug", "light", "cabinet"].map(key => catalog.find(x => x.productId === key)!);
  const candidate = (p: GuidedRevisionProduct) => ({ id: p.productId, name: p.name, category: p.category, visualAttributes: { dominantColor: p.color } });
  const status = { id, status: "draft-review-required", approved: false, estimatedFit: true, createdAt: "2026-10-03T16:53:10Z",
    roomType: "living-room", direction: "Warm living room", products: chosen.map(p => ({ productId: p.productId, name: p.name,
      productSource: p.productId === "cabinet" ? "customer_find" : "catalog", placementIntent: "Keep the saved placement" })),
    measurements: { roomWidthFt: 14, roomLengthFt: 20, ceilingHeightFt: 9, zoneDimensionsIn: { center: { widthIn: 84, depthIn: 120 } } },
    objectCorrections: [], roomAnalysis: { observations: { usableFurnitureZones: [{ id: "center", description: "Center floor", blockedBy: [] },
      { id: "left", description: "Left seating area", blockedBy: [] }], permanentFeatures: [] } },
    proposal: { label: "Saved arrangement — offline test", notes: ["The original saved placement is retained."], conflicts: [],
      items: chosen.map(p => ({ productId: p.productId, productName: p.name, source: "customer", preference: "",
        guidance: [], warnings: [], placementIntent: p.productId === "rug" ? "Center floor beneath the seating" : "Keep the saved placement",
        zoneId: p.productId === "rug" ? "center" : "left", orientation: "Keep saved orientation" })) } };
  const files = new Map<string, Buffer>([["state.json", Buffer.from(JSON.stringify(status))], ["original-room.png", image], ["draft.png", image],
    ["input-manifest.json", Buffer.from(JSON.stringify({ source: { sha256: sha256(image) },
      products: chosen.map(p => ({ candidate: candidate(p), sha256: sha256(image) })) }))],
    ["customer-selection.json", Buffer.from(JSON.stringify({ products: chosen.map(p => ({ candidate: candidate(p),
      productSource: p.productId === "cabinet" ? "customer_find" : "catalog", dimensions: { widthIn: p.widthIn, depthIn: p.depthIn },
      preference: "Keep the saved placement", ...(p.productId === "cabinet" ? { findSnapshot: { name: p.name, notes: "Retained private Find", version: 4 } } : {}) })) }))]]);
  for (let i = 2; i <= 5; i++) files.set(`product-${i}.png`, image);
  let renderCalls = 0;
  const forbidden = async (): Promise<never> => { throw new Error("LIVE NETWORK, VISION, PLANNING AND RENDERING ARE FORBIDDEN"); };
  const service = new AppDraftService({
    read: async (_id, name) => { const b = files.get(name); if (!b) throw Object.assign(new Error("Not found"), { code: "ENOENT" }); return b; },
    write: async (_id, name, b, exclusive = true) => { if (exclusive && files.has(name)) throw new Error("Already exists"); files.set(name, b); },
    revisionCatalog: async () => structuredClone(catalog),
    selection: async key => { const p = catalog.find(x => x.productId === key); if (!p) throw new Error("Unknown product");
      return { candidate: candidate(p), widthIn: p.widthIn, depthIn: p.depthIn, references: [{ bytes: image }] }; },
    source: forbidden, product: forbidden, analyzeRoom: forbidden, planRoom: forbidden, execute: forbidden,
    revise: async (input, before) => { renderCalls++; const body = await revisionRequestBody(input); await before(body);
      return { bytes: image, contentType: "image/png", requestBodySha256: sha256(body) }; },
  });
  return { service, status, files, renderCalls: () => renderCalls };
}