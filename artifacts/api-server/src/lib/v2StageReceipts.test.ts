import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSet = vi.hoisted(() => vi.fn());
const mockSql = vi.hoisted(() => vi.fn((_strings: unknown, ...values: unknown[]) => ({
  kind: "atomic-jsonb-merge",
  values,
})));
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
  sql: mockSql,
}));

import {
  runV2Stage,
  runV2CorrectionStage,
  sanitizeV2Failure,
  V2_RECEIPT_STAGES,
  type V2StageReceipt,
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
      stageReceipts: expect.objectContaining({ kind: "atomic-jsonb-merge" }),
    }));
    expect(mockSet.mock.calls[1]?.[0]).toEqual(expect.objectContaining({
      stageReceipts: expect.objectContaining({ kind: "atomic-jsonb-merge" }),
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

  it("times the single correction call with a nonzero elapsed duration", async () => {
    const correctedPlan = { designIntent: "corrected" };
    const correctPlan = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 12));
      return correctedPlan;
    });

    await expect(runV2CorrectionStage(
      "job-id",
      { id: "correction-provider", correctPlan },
      {},
      { info: vi.fn() },
    )).resolves.toBe(correctedPlan);

    expect(correctPlan).toHaveBeenCalledOnce();
    const persistedReceipts = mockSet.mock.calls
      .map(([values]) => (values as {
        stageReceipts?: { values?: unknown[] };
      }).stageReceipts?.values?.[1])
      .filter((value): value is string => Boolean(value))
      .map((value) => Object.values(JSON.parse(value))[0] as {
        stage: string;
        startedAt: string;
        completedAt: string | null;
        status: string;
        latencyMs: number;
        attempt: number;
      });
    const completed = persistedReceipts.find((receipt) =>
      receipt.stage === "correction" && receipt.status === "success");
    expect(completed).toEqual(expect.objectContaining({
      stage: "correction",
      status: "success",
      attempt: 1,
    }));
    expect(completed?.latencyMs).toBeGreaterThan(0);
    expect(Date.parse(completed?.completedAt ?? "")).toBeGreaterThanOrEqual(
      Date.parse(completed?.startedAt ?? ""),
    );
  });

  it("records a real failure duration without retrying correction", async () => {
    const failure = new Error("correction provider unavailable");
    const correctPlan = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 8));
      throw failure;
    });
    const receipts: Array<{ status: string; latencyMs: number; completedAt: string | null }> = [];
    const receiptWriter = vi.fn(async (
      _jobId: string,
      receipt: V2StageReceipt,
    ) => {
      receipts.push(receipt);
    });

    await expect(runV2CorrectionStage(
      "job-id",
      { id: "correction-provider", correctPlan },
      {},
      { info: vi.fn() },
      receiptWriter,
    )).rejects.toBe(failure);

    expect(correctPlan).toHaveBeenCalledOnce();
    expect(receipts).toHaveLength(2);
    expect(receipts[1]).toEqual(expect.objectContaining({
      status: "failure",
      completedAt: expect.any(String),
    }));
    expect(receipts[1]?.latencyMs).toBeGreaterThan(0);
  });
});