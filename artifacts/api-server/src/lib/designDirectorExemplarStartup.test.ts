import { describe, expect, it } from "vitest";
import {
  configureDesignDirectorV2Exemplars,
  configuredDesignDirectorV2Provider,
  designDirectorV2ExemplarProviderReadiness,
} from "./designDirectorProviderV2.js";

describe("Design Director V2 approved-exemplar startup guard", () => {
  it("does not treat a structurally plausible but unvalidated payload as loaded", () => {
    expect(() => configureDesignDirectorV2Exemplars({
      manifest: [],
      images: [],
    })).toThrow("approved local-media loader");
    expect(designDirectorV2ExemplarProviderReadiness()).toMatchObject({
      ready: false,
      approvedImageCount: 0,
    });
    expect(() => configuredDesignDirectorV2Provider()).toThrow(
      "approved design-quality exemplars were not loaded",
    );
  });
});