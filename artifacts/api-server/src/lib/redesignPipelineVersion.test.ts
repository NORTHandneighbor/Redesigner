import { afterEach, describe, expect, it } from "vitest";
import {
  REDESIGN_PIPELINE_VERSION_ENV,
  configuredRedesignPipelineVersion,
  isDesignDirectorV2Enabled,
  isV2PipelineVersion,
  parseRedesignPipelineVersion,
} from "./redesignPipelineVersion.js";

const initial = process.env[REDESIGN_PIPELINE_VERSION_ENV];

afterEach(() => {
  if (initial === undefined) delete process.env[REDESIGN_PIPELINE_VERSION_ENV];
  else process.env[REDESIGN_PIPELINE_VERSION_ENV] = initial;
});

describe("redesign pipeline version", () => {
  it("uses fresh catalog furnishing for new jobs by default", () => {
    delete process.env[REDESIGN_PIPELINE_VERSION_ENV];
    expect(configuredRedesignPipelineVersion()).toBe("v2-fresh");
    expect(isDesignDirectorV2Enabled()).toBe(true);
  });

  it("upgrades the former V2 setting only for new requests", () => {
    process.env[REDESIGN_PIPELINE_VERSION_ENV] = "v2";
    expect(configuredRedesignPipelineVersion()).toBe("v2-fresh");
    expect(isDesignDirectorV2Enabled()).toBe(true);
  });

  it("recognizes frozen V2 jobs without relabeling their version", () => {
    expect(parseRedesignPipelineVersion("v2")).toBe("v2");
    expect(isV2PipelineVersion("v2")).toBe(true);
    expect(isV2PipelineVersion("v2-fresh")).toBe(true);
    expect(isV2PipelineVersion("v1")).toBe(false);
    process.env[REDESIGN_PIPELINE_VERSION_ENV] = "v1";
    expect(configuredRedesignPipelineVersion()).toBe("v1");
    expect(isDesignDirectorV2Enabled()).toBe(false);
  });

  it("rejects unknown versions instead of silently changing behavior", () => {
    expect(() => parseRedesignPipelineVersion("v3")).toThrow(/must be one of: v1, v2/);
  });
});