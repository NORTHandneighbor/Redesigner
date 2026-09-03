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

import { resumeRestyleJobs } from "./restyleJobs.js";

const outputStorageKey = "/objects/uploads/already-uploaded";
const runningJob = {
  id: "22222222-2222-4222-8222-222222222222",
  status: "running",
  outputStorageKey,
  gradingStatus: "graded",
  outputThumbnailStorageKey: "/objects/uploads/already-uploaded-thumb",
};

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

  it("repairs the pending review and completes an uploaded checkpoint after restart", async () => {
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
      reviewStatus: "pending",
      gradingStatus: "graded",
    });
    expect(mockCallInteriorDesign).not.toHaveBeenCalled();
    const completedUpdate = mockUpdate.mock.results
      .map(result => result.value.set.mock.calls[0][0])
      .find((value: { status?: string }) => value.status === "completed");
    expect(completedUpdate).toMatchObject({ status: "completed", progress: "Redesign complete" });
  });
});