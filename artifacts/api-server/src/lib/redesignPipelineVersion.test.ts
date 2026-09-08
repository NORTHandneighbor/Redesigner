import { afterEach, describe, expect, it } from "vitest";
import {
  REDESIGN_PIPELINE_VERSION_ENV,
  configuredRedesignPipelineVersion,
  isDesignDirectorV2Enabled,
  parseRedesignPipelineVersion,
} from "./redesignPipelineVersion.js";

const initial = process.env[REDESIGN_PIPELINE_VERSION_ENV];

afterEach(() => {
  if (initial === undefined) delete process.env[REDESIGN_PIPELINE_VERSION_ENV];
  else process.env[REDESIGN_PIPELINE_VERSION_ENV] = initial;
});

describe("redesign pipeline version", () => {
  it("keeps V1 as the default", () => {
    delete process.env[REDESIGN_PIPELINE_VERSION_ENV];
    expect(configuredRedesignPipelineVersion()).toBe("v1");
    expect(isDesignDirectorV2Enabled()).toBe(false);
  });

  it("enables only the explicit V2 value", () => {
    process.env[REDESIGN_PIPELINE_VERSION_ENV] = "v2";
    expect(configuredRedesignPipelineVersion()).toBe("v2");
    expect(isDesignDirectorV2Enabled()).toBe(true);
  });

  it("rejects unknown versions instead of silently changing behavior", () => {
    expect(() => parseRedesignPipelineVersion("v3")).toThrow(/must be one of: v1, v2/);
  });
});