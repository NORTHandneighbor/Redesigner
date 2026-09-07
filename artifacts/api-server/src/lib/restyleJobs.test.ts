import { beforeEach, describe, expect, it, vi } from "vitest";

const mockWhereResults = vi.hoisted(() => vi.fn());
const mockInsert = vi.hoisted(() => vi.fn());
const mockUpdate = vi.hoisted(() => vi.fn());
const mockGetObjectEntityFile = vi.hoisted(() => vi.fn());
const mockCallInteriorDesign = vi.hoisted(() => vi.fn());
const mockValidateGeneratedImage = vi.hoisted(() => vi.fn());

vi.mock("@workspace/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({ where: vi.fn(() => mockWhereResults()) })),
    })),
    insert: mockInsert,
    update: mockUpdate,
  },
  renderReviewsTable: { storageKey: "storageKey" },
  restyleJobsTable: { id: "id", status: "status" },
}));

vi.mock("drizzle-orm", () => ({
  and: vi.fn(),
  eq: vi.fn(),
}));

vi.mock("./objectStorage.js", () => ({
  ObjectStorageService: class {
    getObjectEntityFile = mockGetObjectEntityFile;
  },
}));

vi.mock("./interiorRestyle.js", () => ({
  callInteriorDesign: mockCallInteriorDesign,
  selectInsertionProducts: vi.fn(),
  selectPrimaryReferenceProducts: vi.fn(),
  selectShoppableCatalogItems: (items: Array<{ isPlaceholder?: boolean; shoppable?: boolean }>) =>
    items.filter((item) => !item.isPlaceholder && item.shoppable !== false),
   normalizedCatalogRequiredRole: (item: { requiredCategory?: string; category: string }) =>
     item.requiredCategory ?? item.category,
  ProviderError: class ProviderError extends Error {},
}));

vi.mock("./generatedImageProducts.js", () => ({
  recordGeneratedImageProducts: vi.fn(),
}));

vi.mock("./imageQuality.js", () => ({
  ImageQualityError: class ImageQualityError extends Error {
    userMessage = this.message;
  },
  validateGeneratedImage: mockValidateGeneratedImage,
}));

import {
  buildDurableRedesignDiagnostics,
  buildRestyleJobGradingCheckpoint,
  buildRestyleJobPlannerCheckpoint,
  resumeRestyleJobs,
} from "./restyleJobs.js";

const outputStorageKey = "/objects/uploads/already-uploaded";
const runningJob = {
  id: "22222222-2222-4222-8222-222222222222",
  status: "running",
  outputStorageKey,
  gradingStatus: "graded",
  outputThumbnailStorageKey: "/objects/uploads/already-uploaded-thumb",
};

describe("buildRestyleJobGradingCheckpoint", () => {
  const structuralGrade = {
    hard_fail: false,
    hard_fail_reasons: [],
    scores: {
      architecture_camera: 28,
      function_must_keep: 14,
      style_legibility: 18,
      style_separation: 9,
      scale_layout: 9,
      buildability: 4,
      photorealism: 4,
      brand_quality: 4,
      catalog_product_fidelity: 20,
    },
    catalog_product_fidelity_details: [],
    total: 110,
    detected_style: "warm minimal",
    regeneration_instruction: "",
  };

  it("persists the passing scorecard and graded outcome", () => {
    expect(buildRestyleJobGradingCheckpoint(true, structuralGrade)).toEqual({
      gradingStatus: "graded",
      graderOutcome: "graded",
      structuralGrade,
    });
  });

  it("persists an ungraded outcome with no scorecard", () => {
    expect(buildRestyleJobGradingCheckpoint(false, null)).toEqual({
      gradingStatus: "ungraded",
      graderOutcome: "ungraded",
      structuralGrade: null,
    });
  });
});

describe("buildRestyleJobPlannerCheckpoint", () => {
  it("records a direct Scout success without fallback", () => {
    expect(buildRestyleJobPlannerCheckpoint({
      plannerProvider: "scout",
      plannerFallbackUsed: false,
    })).toEqual({
      plannerProvider: "scout",
      plannerFallbackUsed: false,
    });
  });
});

describe("buildDurableRedesignDiagnostics", () => {
  it("explains a recovered product choice and the runners-up it beat", () => {
    const diagnostics = buildDurableRedesignDiagnostics(
      {
        confidence: "high",
        estimatedFloorAreaSqFt: 150,
        fixedElements: {
          flooring: { material: "oak" },
          wallFinish: { color: "ivory" },
        },
      } as never,
      {
        maxPieces: 4,
        paletteAnchors: { floorTone: "oak" },
        roles: [{ id: "seating" }],
        excluded: [{ role: "ottoman", reason: "capacity" }],
      } as never,
      [{ id: "runner", name: "Runner-up Chair", category: "chair", requiredCategory: "seating" }],
      {
        version: 1,
        requirements: [{
          requiredCategory: "seating",
          label: "seating",
          alternatives: [],
        }],
        initialProductIds: ["winner"],
        castingDiagnostics: [{
          roleId: "seating",
          selectedProductId: "winner",
          selectedProductName: "Winner Chair",
          totalScore: 1100,
          coherenceScore: 20,
          runnersUp: [{
            productId: "runner",
            productName: "Runner-up Chair",
            totalScore: 1080,
            coherenceScore: 18,
          }],
        }],
      },
      {
        roomSummary: { dimensionSource: "vision-estimate" },
      } as never,
    );

    expect(diagnostics).toMatchObject({
      analysis: {
        confidence: "high",
        estimatedFloorAreaSqFt: 150,
        fixedElements: {
          flooring: { material: "oak" },
          wallFinish: { color: "ivory" },
        },
      },
      program: {
        maxPieces: 4,
        roles: [{ id: "seating" }],
        excluded: [{ role: "ottoman", reason: "capacity" }],
      },
      castProducts: [{
        productId: "runner",
        roleId: "seating",
        totalScore: 1080,
        coherenceScore: 18,
        runnersUp: [expect.objectContaining({ productId: "winner", totalScore: 1100 })],
      }],
      layout: { ran: true, mode: "vision-estimate" },
    });
  });
});

describe("resumeRestyleJobs", () => {
  beforeEach(() => {
    mockWhereResults.mockReset();
    mockInsert.mockReset();
    mockUpdate.mockReset();
    mockGetObjectEntityFile.mockReset();
    mockCallInteriorDesign.mockReset();
    mockValidateGeneratedImage.mockReset();
    mockValidateGeneratedImage.mockResolvedValue({
      width: 1024,
      height: 1024,
      pixels: 1_048_576,
      aspectRatio: 1,
      focusVariance: 100,
    });
    mockInsert.mockReturnValue({
      values: vi.fn(() => ({ onConflictDoNothing: vi.fn().mockResolvedValue(undefined) })),
    });
    mockUpdate.mockReturnValue({
      set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
    });
  });

  it("repairs the review record and completes an uploaded checkpoint after restart", async () => {
    mockWhereResults
      .mockResolvedValueOnce([runningJob])
      .mockResolvedValueOnce([]);
    const download = vi.fn().mockResolvedValue([Buffer.from("valid checkpoint")]);
    mockGetObjectEntityFile.mockResolvedValue({ download });

    await resumeRestyleJobs({ info: vi.fn() } as never);

    expect(mockGetObjectEntityFile).toHaveBeenCalledWith(outputStorageKey);
    expect(download).toHaveBeenCalled();
    expect(mockValidateGeneratedImage).toHaveBeenCalledWith(Buffer.from("valid checkpoint"));
    expect(mockInsert).toHaveBeenCalledWith(expect.anything());
    const values = mockInsert.mock.results[0].value.values;
    expect(values).toHaveBeenCalledWith({
      storageKey: outputStorageKey,
      reviewStatus: "approved",
      gradingStatus: "graded",
    });
    expect(mockCallInteriorDesign).not.toHaveBeenCalled();
    const completedUpdate = mockUpdate.mock.results
      .map(result => result.value.set.mock.calls[0][0])
      .find((value: { status?: string }) => value.status === "completed");
    expect(completedUpdate).toMatchObject({ status: "completed", progress: "Redesign complete" });
  });
});