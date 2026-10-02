import { describe, expect, it } from "vitest";
import { bootstrapDesignDirectorV2Exemplars } from "./designDirectorV2ExemplarBootstrap.js";
import { getConfiguredExemplarsReadiness } from "./designDirectorProviderV2.js";

describe("Design Director V2 exemplar bootstrap helper", () => {
  it("loads only validated local approved originals and reports readiness without making a provider call", async () => {
    expect(getConfiguredExemplarsReadiness()).toEqual({
      loaded: false,
      count: 0,
    });

    const readiness = await bootstrapDesignDirectorV2Exemplars();

    expect(readiness).toEqual({ loaded: true, count: 4 });
    expect(getConfiguredExemplarsReadiness()).toEqual({
      loaded: true,
      count: 4,
    });
  });
});