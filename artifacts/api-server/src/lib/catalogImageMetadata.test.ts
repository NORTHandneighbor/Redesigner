import { describe, expect, it } from "vitest";
import { catalogReferenceStorageKeys, parseCatalogImageStrings } from "./catalogImageMetadata.js";

describe("catalog-owned image identities", () => {
  it("retains primary and every extra image independently of a guest upload's age", () => {
    expect(catalogReferenceStorageKeys({
      imageStorageKey: "/objects/uploads/primary",
      extraImageKeys: '["/objects/uploads/extra-1","/objects/uploads/extra-2"]',
    })).toEqual(["/objects/uploads/primary", "/objects/uploads/extra-1", "/objects/uploads/extra-2"]);
  });
  it("retains extra-only product images and deduplicates normalized keys", () => {
    expect(catalogReferenceStorageKeys({
      imageStorageKey: null,
      extraImageKeys: '[" /objects/uploads/extra ", "/objects/uploads/extra", null, 12, ""]',
    })).toEqual(["/objects/uploads/extra"]);
  });
  it("does not manufacture identities from malformed or non-array metadata", () => {
    expect(parseCatalogImageStrings("{bad")).toEqual([]);
    expect(parseCatalogImageStrings('{"key":"/objects/uploads/unowned"}')).toEqual([]);
    expect(catalogReferenceStorageKeys({})).toEqual([]);
  });
});