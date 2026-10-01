import { describe, expect, it } from "vitest";
import { userFacingRestyleFailureReason } from "./userFacingRestyleFailure.js";

describe("userFacingRestyleFailureReason", () => {
  it("describes a corrected V2 installation validator flag without presenting it as completed construction", () => {
    const reason = userFacingRestyleFailureReason({
      pipelineVersion: "v2",
      status: "failed",
      errorMessage: "V2_CORRECTED_VALIDATION_FAILED",
      designDirectorValidation: {
        status: "objective_conflict",
        correctedConflicts: [{
          code: "V2_UNSUPPORTED_INSTALLATION",
          message: "A wall-mounted design requires unauthorized millwork.",
          affectedInstruction: "Use a low freestanding console without built-in millwork.",
        }],
      },
    });

    expect(reason).toBe(
      "The corrected plan was blocked by the installation safety check (a validator flag for unauthorized millwork/infrastructure, not a finding that construction occurred). Rendering never started; no generated image was saved. Code: V2_UNSUPPORTED_INSTALLATION.",
    );
    expect(reason).not.toContain("freestanding console");
    expect(reason).not.toContain("requires unauthorized millwork");
  });

  it("preserves ordinary failure messages", () => {
    expect(userFacingRestyleFailureReason({
      pipelineVersion: "v2",
      status: "failed",
      errorMessage: "The image provider was unavailable.",
      designDirectorValidation: {
        correctedConflicts: [{ code: "V2_INVALID_EXACT_PRESERVE" }],
      },
    })).toBe("The image provider was unavailable.");
  });

  it("only applies the special reason to failed V2 corrected conflicts", () => {
    const details = {
      errorMessage: "V2_CORRECTED_VALIDATION_FAILED",
      designDirectorValidation: {
        correctedConflicts: [{ code: "V2_UNSUPPORTED_INSTALLATION" }],
      },
    };

    expect(userFacingRestyleFailureReason({
      ...details,
      pipelineVersion: "v1",
      status: "failed",
    })).toBe(details.errorMessage);
    expect(userFacingRestyleFailureReason({
      ...details,
      pipelineVersion: "v2",
      status: "running",
    })).toBe(details.errorMessage);
    expect(userFacingRestyleFailureReason({
      ...details,
      pipelineVersion: "v2",
      status: "failed",
      designDirectorValidation: {
        initialConflicts: [{ code: "V2_UNSUPPORTED_INSTALLATION" }],
      },
    })).toBe(details.errorMessage);
  });

  it("preserves a missing ordinary failure message", () => {
    expect(userFacingRestyleFailureReason({
      pipelineVersion: "v1",
      status: "failed",
      errorMessage: null,
      designDirectorValidation: null,
    })).toBeNull();
  });
});