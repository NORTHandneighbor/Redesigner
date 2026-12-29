import { readFileSync } from "node:fs";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  prepareDraftOnlyRender, executeDraftOnlyRender, assertDraftOnlyOutbound, sha256,
  type FrozenDraftInput, type PreparedDraft,
} from "./draftOnlyRender.js";
import { DRAFT_SECTIONAL_POLICY } from "./draftSectionalConfiguration.js";

const historical = JSON.parse(readFileSync(new URL(
  "../../../../attached_assets/saved-plan-render-5ef32973-0018-482e-8be7-65bd5055afd9-evidence.json",
  import.meta.url), "utf8"));
const trace = JSON.parse(readFileSync(new URL(
  "../../../../attached_assets/qc-audit-5ef32973-0018-482e-8be7-65bd5055afd9-trace.json",
  import.meta.url), "utf8"));
let dir: string;
let input: FrozenDraftInput;
let resultBytes: Buffer;
const fetchMock = vi.fn();
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "draft-only-test-"));
  const png = await sharp({ create: { width: 16, height: 12, channels: 3,
    background: "#988877" } }).png().toBuffer();
  resultBytes = await sharp({ create: { width: 8, height: 6, channels: 3,
    background: "#ddeeff" } }).png().toBuffer();
  input = {
    outputDir: path.join(dir, "run"),
    plan: structuredClone(historical.preflight.validation.plan),
    expectedPlanHash: historical.planHash,
    sectionalConfigurationPolicy: DRAFT_SECTIONAL_POLICY,
    source: { bytes: png, sha256: sha256(png) },
    products: trace.selectedProducts.map((candidate: { id: string }) => ({
      candidate, bytes: png, sha256: sha256(png),
    })),
  };
  vi.stubEnv("REPLICATE_API_TOKEN", "offline-test-placeholder");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (_url, init) => init?.method === "POST" ?
    new Response(JSON.stringify({ id: "offline-prediction", status: "succeeded",
      output: ["https://replicate.delivery/offline.png"] }), { status: 200 }) :
    new Response(resultBytes, { status: 200, headers: { "Content-Type": "image/png" } }));
});
afterEach(async () => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe("isolated draft-only stopping point (all provider calls mocked)", () => {
  it("preflights entirely offline, submitting exact recorded bytes once and saving raw unapproved output", async () => {
    const prepared = await prepareDraftOnlyRender(input);
    expect(fetchMock).not.toHaveBeenCalled();
    const receipt = await executeDraftOnlyRender(prepared);
    expect(fetchMock).toHaveBeenCalledTimes(2); // one POST + output GET, no grader.
    expect(fetchMock.mock.calls[0][1].body).toBe(
      await readFile(path.join(input.outputDir, "outbound-request-body.json"), "utf8"));
    expect(fetchMock.mock.calls[0][0]).toContain("/models/openai/gpt-image-2/predictions");
    const saved = await readFile(path.join(input.outputDir, "draft.png"));
    const sourceSize = await sharp(input.source.bytes).metadata();
    const savedSize = await sharp(saved).metadata();
    expect(savedSize.width! / savedSize.height!).toBeCloseTo(sourceSize.width! / sourceSize.height!, 2);
    expect(receipt).toMatchObject({
      status: "draft-review-required", approved: false, stoppedBeforeGrading: true,
      planningCalls: 0, liveGradingCalls: 0, retries: 0, corrections: 0,
      automaticRecovery: false, registeredProductionJob: false, renderAttempts: 1,
    });
    const safeReceipt = await readFile(path.join(input.outputDir, "outbound-request-receipt.json"), "utf8");
    expect(safeReceipt).not.toContain("offline-test-placeholder");
    await expect(executeDraftOnlyRender(prepared)).rejects.toThrow("authorization already consumed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it.each([429, 402, 500])("makes no automatic retry after provider HTTP %s", async status => {
    fetchMock.mockResolvedValue(new Response("provider failure", { status }));
    const prepared = await prepareDraftOnlyRender(input);
    await expect(executeDraftOnlyRender(prepared)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(executeDraftOnlyRender(prepared)).rejects.toThrow("authorization already consumed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("does not retry a lost synchronous response", async () => {
    fetchMock.mockRejectedValue(new Error("offline simulated transport timeout"));
    const prepared = await prepareDraftOnlyRender(input);
    await expect(executeDraftOnlyRender(prepared)).rejects.toThrow("transport timeout");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(executeDraftOnlyRender(prepared)).rejects.toThrow("authorization already consumed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("stops before POST if the saved outbound request is modified", async () => {
    const prepared = await prepareDraftOnlyRender(input);
    await writeFile(path.join(input.outputDir, "outbound-request-body.json"), "{}");
    await expect(executeDraftOnlyRender(prepared)).rejects.toThrow("Saved request no longer equals");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects altered accepted plan or frozen image bytes before preparing a run", async () => {
    input.plan.designIntent += " changed";
    await expect(prepareDraftOnlyRender(input)).rejects.toThrow("plan hash changed");
    input.plan = structuredClone(historical.preflight.validation.plan);
    input.products[1].sha256 = "wrong";
    await expect(prepareDraftOnlyRender(input)).rejects.toThrow("reference bytes changed");
    input.products[1].sha256 = sha256(input.products[1].bytes);
    input.source.sha256 = "wrong";
    await expect(prepareDraftOnlyRender(input)).rejects.toThrow("room bytes changed");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("refuses overwritten output directories", async () => {
    await prepareDraftOnlyRender(input);
    await expect(prepareDraftOnlyRender(input)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([
    "Center the exact Everett Long Wood Foyer Table on the clear back-wall span opposite the Macy's Radley Couch, leaving the tabletop and shelf unstyled.",
    "facing the back wall",
    "Image 1 fixes camera, framing, perspective, windows, doors, ceiling, walls and fixed architecture",
    "Replace only planned movable items",
    "keep every other photographed item's identity, position and scale",
  ])("fails closed if outbound instructions lose %s", async required => {
    const prepared = await prepareDraftOnlyRender(input);
    const payload = JSON.parse(prepared.body);
    payload.input.prompt = payload.input.prompt.replace(required, "");
    const altered: PreparedDraft = { ...prepared, body: JSON.stringify(payload),
      compilation: { ...prepared.compilation, prompt: payload.input.prompt } };
    expect(() => assertDraftOnlyOutbound(altered, altered.body)).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("fails closed for missing references and more than one output", async () => {
    const prepared = await prepareDraftOnlyRender(input);
    for (const mutate of [
      (p: any) => p.input.input_images.pop(),
      (p: any) => { p.input.number_of_images = 2; },
      (p: any) => { p.input.aspect_ratio = "2048x2048"; },
    ]) {
      const payload = JSON.parse(prepared.body); mutate(payload);
      const body = JSON.stringify(payload);
      expect(() => assertDraftOnlyOutbound({ ...prepared, body }, body)).toThrow();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("has no planning, grading, queue, DB, correction or recovery dependency", () => {
    const source = readFileSync(new URL("./draftOnlyRender.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from\s+["'].*(?:interiorRestyle|@workspace\/db|restyleJob|Queue|Recovery|Grading)/);
  });
});