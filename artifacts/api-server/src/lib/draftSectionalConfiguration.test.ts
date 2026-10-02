import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { savedPlanHash } from "./savedPlanExecution.js";
import { prepareDraftOnlyRender, assertDraftOnlyOutbound, sha256, type FrozenDraftInput } from "./draftOnlyRender.js";
import { DRAFT_SECTIONAL_POLICY, draftSectionalInstructions, RADLEY_REFERENCE_ID } from "./draftSectionalConfiguration.js";

const archive = new URL("../../../../attached_assets/authorized-draft-render-20261002/", import.meta.url);
const bytes = (name: string) => readFileSync(new URL(name, archive));
const plan = JSON.parse(bytes("accepted-plan.json").toString());
const dirs: string[] = [];
async function frozen(policy = true): Promise<FrozenDraftInput> {
  const dir = await mkdtemp(path.join(tmpdir(), "sectional-offline-"));
  dirs.push(dir);
  const source = bytes("original-room.png");
  return {
    outputDir: path.join(dir, "prepared"), plan: structuredClone(plan),
    expectedPlanHash: savedPlanHash(plan),
    ...(policy ? { sectionalConfigurationPolicy: DRAFT_SECTIONAL_POLICY } : {}),
    source: { bytes: source, sha256: sha256(source) },
    products: plan.catalogSelections.map((s: { productId: string }, i: number) => {
      const image = bytes(`product-${i + 2}.png`);
      return { candidate: { id: s.productId, name: ["Macy's Radley Couch", "Everett Long Wood Foyer Table", "Area Rugs for Living Room: Washable Bedroom Rug Non Slip Boho Carpet"][i], category: ["sofa", "console", "rug"][i] },
        bytes: image, sha256: sha256(image) };
    }),
  };
}
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});
describe("sectional instructions — compilation only, provider calls prohibited", () => {
  it("preserves the historical exact request when the new draft policy is absent", async () => {
    const fetch = vi.fn(() => { throw new Error("Network prohibited"); });
    vi.stubGlobal("fetch", fetch);
    const prepared = await prepareDraftOnlyRender(await frozen(false));
    expect(prepared.body).toBe(bytes("outbound-request-body.json").toString());
    expect(fetch).not.toHaveBeenCalled();
  });
  it("adds exact Radley assembly/viewpoint locks without changing references, table placement, plan or image bytes", async () => {
    const fetch = vi.fn(() => { throw new Error("Network prohibited"); });
    vi.stubGlobal("fetch", fetch);
    const input = await frozen();
    const prepared = await prepareDraftOnlyRender(input);
    const payload = JSON.parse(prepared.body).input;
    const original = JSON.parse(bytes("outbound-request-body.json").toString()).input;
    expect(payload.input_images).toEqual(original.input_images);
    expect(savedPlanHash(input.plan)).toBe(savedPlanHash(plan));
    expect(payload.prompt).toContain("left chaise, two middle seats, corner, backed right return");
    expect(payload.prompt).toContain("Rotate the whole assembled sectional only");
    expect(payload.prompt).toContain("never mirror, rearrange modules or convert a backed return into another chaise");
    expect(payload.prompt).toContain("module count/order/connections, relative proportions, arms and chaise orientation");
    expect(payload.prompt).toContain("catalog-left chaise appears image-right");
    expect(payload.prompt).toContain("keep that chaise near it");
    expect(payload.prompt).toContain(plan.catalogSelections[1].placementIntent);
    expect(prepared.compilation.wordCount).toBeLessThanOrEqual(450);
    expect(payload.number_of_images).toBe(1);
    assertDraftOnlyOutbound(prepared, prepared.body);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("checks lock text at the final outbound boundary, not only initial preparation", async () => {
    const prepared = await prepareDraftOnlyRender(await frozen());
    prepared.compilation.prompt = prepared.compilation.prompt.replace("never mirror", "may mirror");
    const request = JSON.parse(prepared.body);
    request.input.prompt = prepared.compilation.prompt;
    prepared.body = JSON.stringify(request);
    expect(() => assertDraftOnlyOutbound(prepared, prepared.body)).toThrow("sectional configuration lock");
  });
  it("binds sectional instructions to each selected image, never imposes Radley topology on a different SKU", () => {
    const instructions = draftSectionalInstructions([
      { id: "other-sectional", name: "Modular Sectional", category: "sofa" },
      { id: RADLEY_REFERENCE_ID, name: "Radley", category: "sofa" },
      { id: "table", name: "Wood Table", category: "console" },
    ]);
    expect(instructions).toHaveLength(2);
    expect(instructions[0]).toMatch(/^Image 2:/);
    expect(instructions[0]).not.toContain("left chaise, two middle seats");
    expect(instructions[1]).toMatch(/^Image 3:/);
    expect(instructions[1]).toContain("backed right return");
  });
});