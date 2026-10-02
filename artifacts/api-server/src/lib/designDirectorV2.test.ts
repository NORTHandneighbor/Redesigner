import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

const mockUpdate = vi.hoisted(() => vi.fn());
const mockSet = vi.hoisted(() => vi.fn());
const mockSelect = vi.hoisted(() => vi.fn());
const mockEq = vi.hoisted(() => vi.fn((column: unknown, value: unknown) => ({ column, value })));
const mockInArray = vi.hoisted(() => vi.fn((column: unknown, values: unknown[]) => ({ column, values })));
const mockSql = vi.hoisted(() => vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({
  strings: [...strings],
  values,
})));
const mockCreatePlan = vi.hoisted(() => vi.fn());
const mockCorrectPlan = vi.hoisted(() => vi.fn());
const mockAnalyzeSourceRoom = vi.hoisted(() => vi.fn());
const mockGetRoomAnalysisFailure = vi.hoisted(() => vi.fn());
const mockMatchCatalogItems = vi.hoisted(() => vi.fn());
const mockHydrateAndVerifyCatalogReferences = vi.hoisted(() => vi.fn());
const mockCallInteriorDesign = vi.hoisted(() => vi.fn());
const mockGradePostRenderQuality = vi.hoisted(() => vi.fn());
const mockRecordGeneratedImageProducts = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const mockEnsureReviewRecord = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const mockValidateGeneratedImage = vi.hoisted(() => vi.fn());
const mockPersistV2StageReceipt = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const mockRunV2Stage = vi.hoisted(() => vi.fn(
  (_jobId: string, _stage: string, operation: () => Promise<unknown>) => operation(),
));

vi.mock("@workspace/db", () => ({
  catalogItems: { id: "catalog-id" },
  restyleJobsTable: {
    id: "id",
    status: "status",
    pipelineVersion: "pipelineVersion",
    candidateSnapshot: "candidateSnapshot",
    designDirectorValidation: "designDirectorValidation",
  },
  db: { update: mockUpdate, select: mockSelect },
}));

vi.mock("./objectStorage.js", () => ({
  ObjectStorageService: class {
    getSignedDownloadUrl() {
      return Promise.resolve("https://example.com/source.jpg");
    }
    uploadBuffer() {
      return Promise.resolve();
    }
  },
}));

vi.mock("./roomAnalysis.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./roomAnalysis.js")>(),
  analyzeSourceRoom: mockAnalyzeSourceRoom,
  getRoomAnalysisFailure: mockGetRoomAnalysisFailure,
}));

vi.mock("./technicalImageQuality.js", () => ({
  validateGeneratedImage: mockValidateGeneratedImage,
}));

vi.mock("./designDirectorProviderV2.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./designDirectorProviderV2.js")>(),
  configuredDesignDirectorV2Provider: () => ({ createPlan: mockCreatePlan }),
}));

vi.mock("./designDirectorCorrectionV2.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./designDirectorCorrectionV2.js")>(),
  configuredDesignDirectorV2Corrector: () => ({
    id: "test-correction-provider",
    correctPlan: mockCorrectPlan,
  }),
}));

vi.mock("./catalogMatch.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./catalogMatch.js")>(),
  matchCatalogItems: mockMatchCatalogItems,
}));

vi.mock("./catalogReferenceVerification.js", () => ({
  hydrateAndVerifyCatalogReferences: mockHydrateAndVerifyCatalogReferences,
}));

vi.mock("./interiorRestyle.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./interiorRestyle.js")>(),
  callInteriorDesign: mockCallInteriorDesign,
  gradePostRenderQuality: mockGradePostRenderQuality,
}));

vi.mock("./generatedImageProducts.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./generatedImageProducts.js")>(),
  recordGeneratedImageProducts: mockRecordGeneratedImageProducts,
}));

vi.mock("./restyleJobs.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./restyleJobs.js")>(),
  ensureReviewRecord: mockEnsureReviewRecord,
}));

vi.mock("./v2StageReceipts.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./v2StageReceipts.js")>(),
  persistV2StageReceipt: mockPersistV2StageReceipt,
  runV2Stage: mockRunV2Stage,
}));

vi.mock("drizzle-orm", () => ({
  eq: mockEq,
  inArray: mockInArray,
  sql: mockSql,
  and: vi.fn((...conditions: unknown[]) => conditions),
}));

import {
  candidatesForCatalogSnapshot,
  isValidatedRendererRetry,
  startDesignDirectorV2Job,
} from "./designDirectorV2.js";

const plan = {
  roomType: "home-office",
  designIntent: "A warm, resolved office.",
  functionalRequirements: [
    "Retain a workstation, ergonomic chair, monitor use, and task lighting.",
  ],
  transformationLevel: "moderate" as const,
  catalogSelections: [],
  catalogDecisions: [],
  supportingDesign: [],
  exactExistingObjectsToKeep: [{
    object: "desk",
    reason: "Its scale and warm wood support the room.",
  }],
  redesignExisting: [],
  designMoves: [{ instruction: "Style the desk with accessories.", priority: "primary" as const }],
  materialDirection: "Warm oak and linen.",
  lightingDirection: "Balanced daylight.",
  stylingDirection: "Restrained and collected.",
  wholeRoomAssessment: {
    status: "resolved" as const,
    rationale: "The full visible room has a coherent hierarchy.",
    compositionAssessment: "The visible room feels intentionally balanced and complete.",
  },
};

describe("V2 catalog candidate pool", () => {
  it("passes all fresh role alternatives to planning but preserves legacy selected-only pools", () => {
    const selected = { id: "chair-a", name: "Chair A", category: "chair" };
    const runnerUp = { id: "chair-b", name: "Chair B", category: "chair" };
    const rug = { id: "rug-a", name: "Area Rug", category: "rug" };
    const snapshot = {
      initialProductIds: ["chair-a"],
      requirements: [
        {
          requiredCategory: "chair",
          label: "Accent chair",
          alternatives: [selected, runnerUp],
        },
        {
          requiredCategory: "area-rug",
          label: "Area rug",
          alternatives: [selected, rug],
        },
      ],
    };

    expect(candidatesForCatalogSnapshot(snapshot, true).map((item) => item.id))
      .toEqual(["chair-a", "chair-b", "rug-a"]);
    expect(candidatesForCatalogSnapshot(snapshot, false).map((item) => item.id))
      .toEqual(["chair-a"]);
  });
});

describe("Design Director V2 orchestration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    let updateCall = 0;
    mockUpdate.mockImplementation(() => ({
      set: (values: unknown) => {
        mockSet(values);
        updateCall += 1;
        return {
          where: () => updateCall === 1
            ? {
                returning: () => Promise.resolve([{
                  id: "v2-job",
                  status: "running",
                  pipelineVersion: "v2",
                  sourceStorageKey: "/objects/source",
                  roomType: "home-office",
                  moodId: "warm-collected",
                  roomProgram: {},
                  roomAnalysis: {
                    version: 1,
                    observedRoomType: "home-office",
                    shape: "rectangular",
                    proportions: "balanced",
                    estimatedFloorAreaSqFt: 120,
                    estimatedCeilingHeightFt: 9,
                    confidence: "high",
                    fixedElements: {
                      flooring: {
                        material: "wood",
                        tone: "warm",
                        value: "mid",
                        description: "warm wood floor",
                      },
                      wallFinish: {
                        color: "white",
                        value: "light",
                        undertone: "warm",
                      },
                      trimAndMillwork: "painted trim",
                      builtIns: [],
                      permanentFeatures: [],
                    },
                    naturalLight: {
                      direction: "left",
                      strength: "moderate",
                      quality: "neutral",
                    },
                    openings: { windows: [], doors: [] },
                    focalWall: { wallId: "back-wall", rationale: "Main wall" },
                    circulationPaths: [],
                    existingFurnishings: ["wood desk"],
                    observedObjects: [{
                      canonicalType: "desk",
                      displayLabel: "desk",
                      fixed: false,
                      visuallyObserved: true,
                      confidence: "high",
                    }],
                    functionCriticalItems: ["desk"],
                    constraints: [],
                    capacity: {
                      recommendedPieceCount: { min: 0, max: 2 },
                      rationale: "Compact office",
                    },
                  },
                  products: [],
                  candidateSnapshot: {},
                }]),
              }
            : Promise.resolve([]),
        };
      },
    }));
    mockCreatePlan.mockResolvedValue({
      plan,
      provider: "openai/gpt-5.6-sol",
      latencyMs: 123,
    });
    mockCorrectPlan.mockRejectedValue(new Error("correction should not be called"));
    mockAnalyzeSourceRoom.mockResolvedValue(null);
    mockGetRoomAnalysisFailure.mockReturnValue(undefined);
    mockMatchCatalogItems.mockResolvedValue([]);
    mockHydrateAndVerifyCatalogReferences.mockResolvedValue({ candidates: [], warnings: [] });
    mockValidateGeneratedImage.mockResolvedValue({
      width: 1024,
      height: 1024,
      pixels: 1_048_576,
      aspectRatio: 1,
      focusVariance: 80,
      contrastStdDev: 55,
      generationQualityScore: 90,
    });
  });

  it("recognizes only complete validated renderer retry checkpoints", () => {
    const retry = {
      terminalFailureStage: "renderer_compilation",
      designDirectorPlan: plan,
      candidateSnapshot: {},
      designDirectorValidation: { status: "valid" },
    };
    expect(isValidatedRendererRetry(retry as never)).toBe(true);
    expect(isValidatedRendererRetry({
      ...retry,
      designDirectorValidation: { status: "objective_conflict" },
    } as never)).toBe(false);
    expect(isValidatedRendererRetry({
      ...retry,
      candidateSnapshot: null,
    } as never)).toBe(false);
  });

  it("claims supported V2 versions, invokes the provider, and completes at the validation boundary", async () => {
    const info = vi.fn();
    startDesignDirectorV2Job("v2-job", { info });
    await vi.waitFor(() => expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
      progress: "Design Director V2 objective validation complete",
    })));

    expect(mockInArray).toHaveBeenCalledWith("pipelineVersion", ["v2", "v2-fresh"]);
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
      status: "running",
      progress: "Design Director V2 objective validation complete",
      designDirectorOriginalPlan: plan,
      designDirectorPlan: plan,
      designDirectorCorrectionUsed: false,
      designDirectorProvider: "openai/gpt-5.6-sol",
      designDirectorLatencyMs: 123,
    }));
    expect(mockCreatePlan).toHaveBeenCalledOnce();
    expect(mockRunV2Stage).toHaveBeenCalledWith(
      "v2-job",
      "design_director",
      expect.any(Function),
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ pipelineVersion: "v2", jobId: "v2-job" }),
      expect.any(String),
    );
    for (const [fields] of info.mock.calls) {
      expect(fields).toMatchObject({ pipelineVersion: "v2", jobId: "v2-job" });
    }
  });

  it("persists planning omissions and fails a fresh job before creative planning when no references verify", async () => {
    mockUpdate.mockImplementation(() => ({
      set: (values: unknown) => {
        mockSet(values);
        return {
          where: () => ({
            returning: () => Promise.resolve([{
              id: "fresh-job",
              status: "running",
              pipelineVersion: "v2-fresh",
              sourceStorageKey: "/objects/source",
              roomType: "home-office",
              products: [],
              roomAnalysis: {
                version: 1,
                observedRoomType: "home-office",
                existingFurnishings: ["photographed desk"],
                functionCriticalItems: ["desk"],
                observedObjects: [],
                fixedElements: {
                  flooring: { material: "oak", tone: "warm", value: "mid", description: "oak floor" },
                  wallFinish: { color: "white", value: "light", undertone: "warm" },
                  trimAndMillwork: "painted trim",
                  builtIns: [],
                  permanentFeatures: [],
                },
                openings: { windows: [], doors: [] },
                capacity: { recommendedPieceCount: { min: 1, max: 3 }, rationale: "Room" },
              },
            }]),
          }),
        };
      },
    }));
    mockSelect.mockReturnValue({
      from: () => ({ where: () => Promise.resolve([{
        id: "unverified",
        name: "Catalog Chair",
      }]) }),
    });
    mockMatchCatalogItems.mockResolvedValue([{
      id: "unverified",
      name: "Catalog Chair",
      category: "chair",
    }]);
    mockHydrateAndVerifyCatalogReferences.mockResolvedValue({
      candidates: [],
      warnings: [{
        productId: "unverified",
        productName: "Catalog Chair",
        reason: "No current catalog image reference returned valid, decodable image bytes.",
        stage: "planning",
      }],
    });

    const info = vi.fn();
    startDesignDirectorV2Job("fresh-job", { info });
    await vi.waitFor(() => expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
      status: "failed",
    })));

    expect(mockCreatePlan).not.toHaveBeenCalled();
    expect(mockCorrectPlan).not.toHaveBeenCalled();
    expect(mockMatchCatalogItems).toHaveBeenCalledWith(
      "home-office",
      "earthy-modern",
      24,
      expect.objectContaining({ info: expect.any(Function) }),
      { includeMissingReferenceMetadata: true },
    );
    const persistedWarningState = mockSet.mock.calls
      .map(([fields]) => fields)
      .find((fields) => JSON.stringify(fields).includes("unverified"));
    expect(persistedWarningState).toBeDefined();
    expect(JSON.stringify(persistedWarningState)).toContain("catalogReferenceWarnings");
    expect(JSON.stringify(persistedWarningState)).toContain("planning");
  });

  it("records selected-reference loss and never starts generation on a fresh render retry", async () => {
    const selectedPlan = {
      ...plan,
      catalogSelections: [{
        productId: "selected-product",
        role: "chair",
        placementIntent: "Place the exact selected chair clear of the walkway.",
        designPurpose: "Provide seating.",
      }],
      catalogDecisions: [{
        productId: "selected-product",
        decision: "selected",
        rationale: "The verified product fits.",
      }],
      supportingDesign: [],
      exactExistingObjectsToKeep: [],
      redesignExisting: [],
    };
    mockUpdate.mockImplementation(() => ({
      set: (values: unknown) => {
        mockSet(values);
        return {
          where: () => ({
            returning: () => Promise.resolve([{
              id: "fresh-render-retry",
              status: "running",
              pipelineVersion: "v2-fresh",
              sourceStorageKey: "/objects/source",
              roomType: "home-office",
              roomAnalysis: {
                version: 1,
                observedRoomType: "home-office",
                shape: "rectangular",
                proportions: "balanced",
                estimatedFloorAreaSqFt: 120,
                estimatedCeilingHeightFt: 9,
                confidence: "high",
                fixedElements: {
                  flooring: { material: "wood", tone: "warm", value: "mid", description: "wood floor" },
                  wallFinish: { color: "white", value: "light", undertone: "warm" },
                  trimAndMillwork: "painted trim",
                  builtIns: [],
                  permanentFeatures: [],
                },
                naturalLight: { direction: "left", strength: "moderate", quality: "neutral" },
                openings: { windows: [], doors: [] },
                focalWall: { wallId: "back", rationale: "Main wall" },
                circulationPaths: [],
                existingFurnishings: ["photographed chair"],
                observedObjects: [],
                functionCriticalItems: [],
                constraints: [],
                capacity: { recommendedPieceCount: { min: 1, max: 3 }, rationale: "Room" },
              },
              terminalFailureStage: "renderer_compilation",
              products: [{
                id: "selected-product",
                name: "Catalog Chair",
                category: "chair",
                imageUrls: ["https://expired.example/chair.jpg"],
              }],
              designDirectorPlan: selectedPlan,
              candidateSnapshot: {},
              designDirectorValidation: { status: "valid" },
            }]),
          }),
        };
      },
    }));
    mockSelect.mockReturnValue({
      from: () => ({ where: () => Promise.resolve([{
        id: "selected-product",
        name: "Catalog Chair",
      }]) }),
    });
    mockHydrateAndVerifyCatalogReferences.mockResolvedValue({
      candidates: [],
      warnings: [{
        productId: "selected-product",
        productName: "Catalog Chair",
        reason: "The selected product reference expired before rendering.",
        stage: "rendering",
      }],
    });

    startDesignDirectorV2Job("fresh-render-retry", { info: vi.fn() });
    await vi.waitFor(() => expect(JSON.stringify(mockSet.mock.calls)).toContain("rendering"));

    expect(mockCallInteriorDesign).not.toHaveBeenCalled();
    expect(mockCreatePlan).not.toHaveBeenCalled();
  });

  it("keeps the validated snapshot and diagnostics when fresh rendering fails after planning", async () => {
    const selectedPlan = {
      ...plan,
      designIntent: "Create a complete office using exact selected catalog furnishings.",
      catalogSelections: [{
        productId: "selected-product",
        role: "chair",
        placementIntent: "Place the exact Catalog Chair at a practical room-appropriate position.",
        designPurpose: "Provide seating.",
      }],
      catalogDecisions: [
        { productId: "selected-product", decision: "selected", rationale: "Verified product reference." },
        { productId: "warning-product", decision: "rejected", rationale: "Not selected for this design." },
      ],
      supportingDesign: [],
      exactExistingObjectsToKeep: [],
      redesignExisting: [],
      designMoves: [{ instruction: "Use quiet asymmetry.", priority: "primary" }],
    };
    const planningWarning = {
      productId: "planning-warning",
      productName: "Omitted Catalog Item",
      reason: "No current catalog image reference returned valid, decodable image bytes.",
      stage: "planning",
    };
    const persistedSnapshot = {
      candidateSnapshotSentinel: "snapshot-preserved",
      catalogReferenceWarnings: [planningWarning],
    };
    const persistedValidation = {
      status: "valid",
      diagnostics: { finishEditingValidation: "passed", diagnosticSentinel: "validity-preserved" },
      catalogReferenceWarnings: [planningWarning],
    };
    const selectedCandidate = {
      id: "selected-product",
      name: "Catalog Chair",
      category: "chair",
      imageUrls: ["https://catalog.example/chair.jpg"],
      primaryReferenceImage: { url: "https://catalog.example/chair.jpg" },
    };
    const otherCandidate = {
      id: "warning-product",
      name: "Omitted Catalog Item",
      category: "table",
      imageUrls: ["https://catalog.example/table.jpg"],
      primaryReferenceImage: { url: "https://catalog.example/table.jpg" },
    };
    mockUpdate.mockImplementation(() => ({
      set: (values: unknown) => {
        mockSet(values);
        return {
          where: () => ({
            returning: () => Promise.resolve([{
              id: "fresh-render-failure",
              status: "running",
              pipelineVersion: "v2-fresh",
              sourceStorageKey: "/objects/source",
              roomType: "home-office",
              roomAnalysis: {
                version: 1,
                observedRoomType: "home-office",
                existingFurnishings: ["photographed chair"],
                functionCriticalItems: [],
                observedObjects: [],
                fixedElements: {
                  flooring: { material: "wood", tone: "warm", value: "mid", description: "wood floor" },
                  wallFinish: { color: "white", value: "light", undertone: "warm" },
                  trimAndMillwork: "painted trim",
                  builtIns: [],
                  permanentFeatures: [],
                },
                openings: { windows: [], doors: [] },
                capacity: { recommendedPieceCount: { min: 1, max: 3 }, rationale: "Room" },
              },
              terminalFailureStage: "renderer_compilation",
              products: [selectedCandidate, otherCandidate],
              designDirectorPlan: selectedPlan,
              candidateSnapshot: persistedSnapshot,
              designDirectorValidation: persistedValidation,
            }]),
          }),
        };
      },
    }));
    mockSelect.mockReturnValue({
      from: () => ({
        where: () => Promise.resolve([
          { id: "selected-product", name: "Catalog Chair" },
          { id: "warning-product", name: "Omitted Catalog Item" },
        ]),
      }),
    });
    mockHydrateAndVerifyCatalogReferences.mockResolvedValue({
      candidates: [selectedCandidate],
      warnings: [{
        productId: "render-warning",
        productName: "Catalog Item Omitted Before Rendering",
        reason: "Its current image reference could not be decoded.",
        stage: "rendering",
      }],
    });
    mockCallInteriorDesign.mockRejectedValue(new Error("renderer request failed"));

    const info = vi.fn();
    startDesignDirectorV2Job("fresh-render-failure", { info });
    await vi.waitFor(() => expect(mockSet.mock.calls.some(([fields]) =>
      fields && typeof fields === "object" &&
      (fields as { status?: string }).status === "failed")).toBe(true));
    const failureLog = info.mock.calls.find(([, message]) =>
      message === "Design Director V2 orchestration failed")?.[0] as
      | { err?: Error }
      | undefined;
    expect(failureLog?.err?.message).toBe("renderer request failed");

    const serializedUpdates = JSON.stringify(mockSet.mock.calls);
    expect(serializedUpdates).toContain("planning-warning");
    expect(serializedUpdates).toContain("render-warning");
    const warningMerge = mockSet.mock.calls
      .map(([fields]) => fields)
      .find((fields) => fields && typeof fields === "object" &&
        "candidateSnapshot" in fields && "designDirectorValidation" in fields) as {
          candidateSnapshot: { strings: string[]; values: unknown[] };
          designDirectorValidation: { strings: string[]; values: unknown[] };
        } | undefined;
    expect(warningMerge).toBeDefined();
    expect(warningMerge?.candidateSnapshot.strings.join("")).toContain("jsonb_set");
    expect(JSON.stringify(warningMerge?.candidateSnapshot.values)).toContain("candidateSnapshot");
    expect(warningMerge?.designDirectorValidation.strings.join("")).toContain("jsonb_set");
    expect(JSON.stringify(warningMerge?.designDirectorValidation.values))
      .toContain("designDirectorValidation");
    expect(JSON.stringify(warningMerge?.designDirectorValidation.values))
      .toContain("render-warning");
    expect(mockCallInteriorDesign).toHaveBeenCalledOnce();
    expect(isValidatedRendererRetry({
      terminalFailureStage: "renderer_compilation",
      designDirectorPlan: selectedPlan,
      candidateSnapshot: persistedSnapshot,
      designDirectorValidation: persistedValidation,
    } as never)).toBe(true);
    expect(isValidatedRendererRetry({
      terminalFailureStage: "image_generation",
      designDirectorPlan: selectedPlan,
      candidateSnapshot: persistedSnapshot,
      designDirectorValidation: persistedValidation,
    } as never)).toBe(false);
    const failureUpdate = mockSet.mock.calls
      .map(([fields]) => fields)
      .find((fields) => fields && typeof fields === "object" &&
        (fields as { terminalFailureStage?: string }).terminalFailureStage === "image_generation");
    expect(failureUpdate).not.toHaveProperty("candidateSnapshot");
    expect(failureUpdate).not.toHaveProperty("designDirectorValidation");
  });

  it("completes a fresh render only after exact-catalog compliance passes", async () => {
    const selectedPlan = {
      ...plan,
      designIntent: "Create a complete office using exact selected catalog furnishings.",
      catalogSelections: [{
        productId: "selected-product",
        role: "chair",
        placementIntent: "Place the exact Catalog Chair in the seating area.",
        designPurpose: "Provide seating.",
      }],
      catalogDecisions: [{
        productId: "selected-product",
        decision: "selected",
        rationale: "Verified product reference.",
      }],
      supportingDesign: [],
      exactExistingObjectsToKeep: [],
      redesignExisting: [],
      designMoves: [{ instruction: "Keep a clear circulation path.", priority: "primary" as const }],
    };
    const selectedCandidate = {
      id: "selected-product",
      name: "Catalog Chair",
      category: "chair",
      imageUrls: ["https://catalog.example/chair.jpg"],
      primaryReferenceImage: { url: "https://catalog.example/chair.jpg" },
    };
    const width = 1024;
    const pixels = Buffer.alloc(width * width * 3);
    for (let y = 0; y < width; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const value = (x + y) % 2 === 0 ? 28 : 228;
        const index = (y * width + x) * 3;
        pixels[index] = value;
        pixels[index + 1] = value;
        pixels[index + 2] = value;
      }
    }
    const renderedPng = await sharp(pixels, {
      raw: { width, height: width, channels: 3 },
    }).png().toBuffer();
    const freshPassReport = {
      requiredVisibleInterventions: [],
      compositionStyleAssessment: { score: 90, rationale: "The selected chair is correctly placed." },
      holisticStyleAssessment: {
        requestedStyle: "Earthy Modern",
        perceivedPrimaryStyle: "Earthy Modern",
        requestedStyleConfidence: 0.95,
        conflictingStyleSignals: [],
        strongestConflict: null,
      },
      catalogFidelity: [{
        product_id: "selected-product",
        detected: true,
        identity_confidence: 0.95,
        shape_match: 0.94,
        material_match: 0.9,
        color_match: 0.92,
        placement_match: 0.95,
        score: 94,
        evidence: "The exact selected chair silhouette and upholstery are visible.",
      }],
      architectureFidelity: {
        preserved: true,
        confidence: 0.98,
        evidence: "Camera, room geometry, openings, and fixed architecture are unchanged.",
      },
      freshCatalogCompliance: {
        status: "pass",
        confidence: 0.97,
        evidence: "The source chair is removed and the exact catalog chair is the only visible movable furnishing.",
        cameraAndFixedArchitecturePreserved: true,
        fixedFinishesPreserved: true,
        sourceMovableFurnitureRemoved: true,
        allVisibleMovablesMatchSelectedCatalog: true,
        preservedSourceMovables: [],
        unselectedMovableItems: [],
        missingCatalogProductIds: [],
      },
    };
    mockUpdate.mockImplementation(() => ({
      set: (values: unknown) => {
        mockSet(values);
        return {
          where: () => ({
            returning: () => Promise.resolve([{
              id: "fresh-clean-render",
              status: "running",
              pipelineVersion: "v2-fresh",
              sourceStorageKey: "/objects/source",
              roomType: "home-office",
              styleId: "earthy-modern",
              roomAnalysis: {
                version: 1,
                observedRoomType: "home-office",
                existingFurnishings: ["photographed chair"],
                observedObjects: [],
                functionCriticalItems: [],
                fixedElements: {
                  flooring: { material: "oak", tone: "warm", value: "mid", description: "oak floor" },
                  wallFinish: { color: "white", value: "light", undertone: "warm" },
                  trimAndMillwork: "painted trim",
                  builtIns: [],
                  permanentFeatures: [],
                },
                openings: { windows: [], doors: [] },
                capacity: { recommendedPieceCount: { min: 1, max: 2 }, rationale: "Small office" },
              },
              terminalFailureStage: "renderer_compilation",
              products: [selectedCandidate],
              designDirectorPlan: selectedPlan,
              candidateSnapshot: {},
              designDirectorValidation: { status: "valid" },
            }]),
          }),
        };
      },
    }));
    mockSelect.mockReturnValue({
      from: () => ({
        where: () => Promise.resolve([{ id: "selected-product", name: "Catalog Chair" }]),
      }),
    });
    mockHydrateAndVerifyCatalogReferences.mockResolvedValue({
      candidates: [selectedCandidate],
      warnings: [],
    });
    mockCallInteriorDesign.mockResolvedValue({
      buffer: renderedPng,
      graded: true,
      structuralGrade: null,
    });
    mockGradePostRenderQuality.mockResolvedValue(freshPassReport);

    startDesignDirectorV2Job("fresh-clean-render", { info: vi.fn() });
    await vi.waitFor(() => expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
      status: "completed",
    })));

    expect(mockGradePostRenderQuality).toHaveBeenCalledOnce();
    expect(mockGradePostRenderQuality.mock.calls[0]?.[6]).toBe(true);
    expect(mockCallInteriorDesign).toHaveBeenCalledOnce();
    expect(mockRecordGeneratedImageProducts).toHaveBeenCalledOnce();
    expect(mockSet.mock.calls.some(([fields]) =>
      fields && typeof fields === "object" &&
      (fields as { status?: string }).status === "failed")).toBe(false);
    const preQualityPersistence = mockSet.mock.calls
      .map(([fields]) => fields)
      .find((fields) => fields && typeof fields === "object" && "gradingStatus" in fields);
    expect(preQualityPersistence).not.toHaveProperty("outputStorageKey");
    expect(preQualityPersistence).not.toHaveProperty("outputThumbnailStorageKey");
  });

  it("requeues interrupted V2 jobs and resumes only queued V2 jobs", async () => {
    mockUpdate.mockImplementationOnce(() => ({
      set: (values: unknown) => {
        mockSet(values);
        return { where: () => Promise.resolve([]) };
      },
    }));
    let selectCall = 0;
    mockSelect.mockImplementation(() => {
      selectCall += 1;
      const rows = selectCall === 1
        ? [{
            id: "pre-render-v2",
            status: "running",
            pipelineVersion: "v2",
            progress: "Planning the design",
          }]
        : [];
      return {
      from: () => ({
        where: () => Promise.resolve(rows),
      }),
      };
    });
    const { resumeDesignDirectorV2Jobs } = await import("./designDirectorV2.js");
    const info = vi.fn();
    await resumeDesignDirectorV2Jobs({ info });

    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
      status: "queued",
      progress: "Resuming Design Director V2",
    }));
    expect(mockInArray).toHaveBeenCalledWith("pipelineVersion", ["v2", "v2-fresh"]);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ pipelineVersion: "v2", resumableJobCount: 0 }),
      "Recovered durable Design Director V2 jobs",
    );
  });

  it("fails closed for a V2 job that had reached rendering before restart", async () => {
    mockSelect.mockReturnValue({
      from: () => ({
        where: () => Promise.resolve([{
          id: "ambiguous-v2",
          status: "running",
          pipelineVersion: "v2",
          progress: "Rendering your validated V2 design",
          outputStorageKey: null,
        }]),
      }),
    });
    const { resumeDesignDirectorV2Jobs } = await import("./designDirectorV2.js");
    await resumeDesignDirectorV2Jobs({ info: vi.fn() });
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
      status: "failed",
      errorMessage: expect.stringMatching(/duplicate render/i),
    }));
  });

  it("persists sanitized room-analysis provider diagnostics without changing the public error", async () => {
    mockUpdate.mockReset();
    let updateCall = 0;
    mockUpdate.mockImplementation(() => ({
      set: (values: unknown) => {
        mockSet(values);
        updateCall += 1;
        return {
          where: () => updateCall === 1
            ? {
                returning: () => Promise.resolve([{
                  id: "room-analysis-failure",
                  status: "running",
                  pipelineVersion: "v2",
                  sourceStorageKey: "/objects/source",
                  roomType: "living-room",
                  roomAnalysis: null,
                  roomProgram: null,
                  products: [],
                }]),
              }
            : Promise.resolve([]),
        };
      },
    }));
    mockGetRoomAnalysisFailure.mockReturnValue({
      stage: "room_analysis",
      provider: "openai/gpt-5.4-mini",
      httpStatus: 400,
      providerErrorCode: "invalid_json_schema",
      providerErrorType: "invalid_request_error",
      providerMessage: "Invalid response schema.",
    });

    startDesignDirectorV2Job("room-analysis-failure", { info: vi.fn() });
    await vi.waitFor(() => expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
      status: "failed",
      errorMessage: "Design Director V2 scaffold failed.",
      designDirectorValidation: {
        status: "failed",
        internalFailure: expect.objectContaining({
          stage: "room_analysis",
          httpStatus: 400,
          providerErrorCode: "invalid_json_schema",
        }),
      },
    })));
    expect(mockCreatePlan).not.toHaveBeenCalled();
  });
});