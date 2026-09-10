import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSet = vi.hoisted(() => vi.fn());
const mockUpdate = vi.hoisted(() => vi.fn(() => ({
  set: (values: unknown) => {
    mockSet(values);
    return { where: () => Promise.resolve([]) };
  },
})));

vi.mock("@workspace/db", () => ({
  db: { update: mockUpdate },
  restyleJobsTable: {
    id: "id",
    pipelineVersion: "pipelineVersion",
    stageReceipts: "stageReceipts",
  },
}));

vi.mock("drizzle-orm", () => ({
  and: vi.fn((...conditions: unknown[]) => conditions),
  eq: vi.fn((column: unknown, value: unknown) => ({ column, value })),
  sql: vi.fn(() => ({ kind: "atomic-jsonb-merge" })),
}));

import {
  runV2Stage,
  sanitizeV2Failure,
  V2_RECEIPT_STAGES,
} from "./v2StageReceipts.js";

describe("V2 durable stage receipts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("covers every pipeline and persistence stage", () => {
    expect(V2_RECEIPT_STAGES).toEqual([
      "room_analysis",
      "room_program",
      "catalog_snapshot",
      "design_director",
      "initial_validation",
      "correction",
      "corrected_validation",
      "renderer_compilation",
      "image_generation",
      "qc",
      "persistence",
    ]);
  });

  it("persists started and successful states for one stage attempt", async () => {
    await expect(runV2Stage(
      "job-id",
      "renderer_compilation",
      async () => "compiled",
      { attempt: 1 },
    )).resolves.toBe("compiled");

    expect(mockSet).toHaveBeenCalledTimes(2);
    expect(mockSet.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      stageReceipts: { kind: "atomic-jsonb-merge" },
    }));
    expect(mockSet.mock.calls[1]?.[0]).toEqual(expect.objectContaining({
      stageReceipts: { kind: "atomic-jsonb-merge" },
    }));
  });

  it("sanitizes failure details before persistence", () => {
    expect(sanitizeV2Failure(
      new Error("provider failed at https://signed.example/private?token=secret"),
      "IMAGE PROVIDER FAILED",
    )).toEqual({
      code: "IMAGE_PROVIDER_FAILED",
      message: "provider failed at [url]",
    });
  });

  it("does not let receipt storage failure change stage execution", async () => {
    mockUpdate.mockImplementationOnce(() => {
      throw new Error("diagnostic storage unavailable");
    });
    const operation = vi.fn(async () => "completed");
    await expect(runV2Stage("job-id", "room_program", operation))
      .resolves.toBe("completed");
    expect(operation).toHaveBeenCalledOnce();
  });
});