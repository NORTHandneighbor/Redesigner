import { beforeEach, describe, expect, it, vi } from "vitest";

const mockUpdate = vi.hoisted(() => vi.fn());
const mockSet = vi.hoisted(() => vi.fn());
const mockSelect = vi.hoisted(() => vi.fn());
const mockEq = vi.hoisted(() => vi.fn((column: unknown, value: unknown) => ({ column, value })));
const mockCreatePlan = vi.hoisted(() => vi.fn());
const mockCorrectPlan = vi.hoisted(() => vi.fn());
const mockAnalyzeSourceRoom = vi.hoisted(() => vi.fn());
const mockGetRoomAnalysisFailure = vi.hoisted(() => vi.fn());
const mockPersistV2StageReceipt = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const mockRunV2Stage = vi.hoisted(() => vi.fn(
  (_jobId: string, _stage: string, operation: () => Promise<unknown>) => operation(),
));

vi.mock("@workspace/db", () => ({
  restyleJobsTable: {
    id: "id",
    status: "status",
    pipelineVersion: "pipelineVersion",
  },
  db: { update: mockUpdate, select: mockSelect },
}));

vi.mock("./objectStorage.js", () => ({
  ObjectStorageService: class {
    getSignedDownloadUrl() {
      return Promise.resolve("https://example.com/source.jpg");
    }
  },
}));

vi.mock("./roomAnalysis.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./roomAnalysis.js")>(),
  analyzeSourceRoom: mockAnalyzeSourceRoom,
  getRoomAnalysisFailure: mockGetRoomAnalysisFailure,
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

vi.mock("./v2StageReceipts.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("./v2StageReceipts.js")>(),
  persistV2StageReceipt: mockPersistV2StageReceipt,
  runV2Stage: mockRunV2Stage,
}));

vi.mock("drizzle-orm", () => ({
  eq: mockEq,
  and: vi.fn((...conditions: unknown[]) => conditions),
  inArray: vi.fn((...conditions: unknown[]) => conditions),
}));

import { isValidatedRendererRetry, startDesignDirectorV2Job } from "./designDirectorV2.js";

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

  it("claims only V2, invokes the provider, and completes at the validation boundary", async () => {
    const info = vi.fn();
    startDesignDirectorV2Job("v2-job", { info });
    await vi.waitFor(() => expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
      progress: "Design Director V2 objective validation complete",
    })));

    expect(mockEq).toHaveBeenCalledWith("pipelineVersion", "v2");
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
    expect(mockEq).toHaveBeenCalledWith("pipelineVersion", "v2");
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