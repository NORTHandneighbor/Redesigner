import { beforeEach, describe, expect, it, vi } from "vitest";

const mockUpdate = vi.hoisted(() => vi.fn());
const mockSet = vi.hoisted(() => vi.fn());
const mockSelect = vi.hoisted(() => vi.fn());
const mockEq = vi.hoisted(() => vi.fn((column: unknown, value: unknown) => ({ column, value })));

vi.mock("@workspace/db", () => ({
  restyleJobsTable: {
    id: "id",
    status: "status",
    pipelineVersion: "pipelineVersion",
  },
  db: { update: mockUpdate, select: mockSelect },
}));

vi.mock("drizzle-orm", () => ({
  eq: mockEq,
  and: vi.fn((...conditions: unknown[]) => conditions),
}));

import {
  DESIGN_DIRECTOR_V2_NOT_IMPLEMENTED,
  startDesignDirectorV2Job,
} from "./designDirectorV2.js";

describe("Design Director V2 orchestration scaffold", () => {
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
                }]),
              }
            : Promise.resolve([]),
        };
      },
    }));
  });

  it("claims only V2, emits versioned logs, and stops before Design Director", async () => {
    const info = vi.fn();
    startDesignDirectorV2Job("v2-job", { info });
    await vi.waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));

    expect(mockEq).toHaveBeenCalledWith("pipelineVersion", "v2");
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({
      status: "failed",
      progress: "Design Director V2 scaffold ready",
      errorMessage: DESIGN_DIRECTOR_V2_NOT_IMPLEMENTED,
    }));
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
    mockSelect.mockReturnValue({
      from: () => ({
        where: () => Promise.resolve([]),
      }),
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
});