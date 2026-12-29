import { describe, expect, it } from "vitest";
import {
  customerChangeCategoriesForRoom, defaultCustomerChangeCategories,
  isCustomerChangeCategoryForRoom, matchingCustomerChangeCategories,
  productAllowedForCustomerChanges,
} from "@workspace/catalog-browser";

describe("customer room-change categories", () => {
  it("uses the requested living-room defaults and room-specific category sets", () => {
    expect(defaultCustomerChangeCategories("living-room")).toEqual([
      "sofa-sectional", "accent-chairs", "coffee-table", "side-tables", "rug", "lighting", "decor-plants",
    ]);
    expect(customerChangeCategoriesForRoom("bedroom").categories.map(category => category.id))
      .toContain("nightstands");
    expect(customerChangeCategoriesForRoom("bathroom").categories.map(category => category.id))
      .toContain("bath-accessories");
    expect(isCustomerChangeCategoryForRoom("bedroom", "sofa-sectional")).toBe(false);
    const living = customerChangeCategoriesForRoom("living-room").categories.map(category => category.id);
    expect(living).toContain("console-table");
    expect(living).toContain("media-console");
    expect(living).toContain("other-furniture");
  });

  it("only allows selected catalog categories and classifies customer-facing products", () => {
    const sofa = { name: "Linen sectional", category: "sofa", productSubcategory: "sectional" };
    const lamp = { name: "Ceramic table lamp", category: "lamp", productSubcategory: "table-lamp" };
    expect(matchingCustomerChangeCategories(sofa, "living-room")).toContain("sofa-sectional");
    expect(productAllowedForCustomerChanges(sofa, ["sofa-sectional"])).toBe(true);
    expect(productAllowedForCustomerChanges(sofa, ["rug", "lighting"])).toBe(false);
    expect(productAllowedForCustomerChanges(lamp, ["lighting"])).toBe(true);
  });

  it("keeps media consoles, uncategorized furniture, and mirrors reachable through explicit choices", () => {
    const mediaConsole = { name: "Oak TV console", category: "storage", productSubcategory: "media-storage" };
    const otherFurniture = { name: "Unusual furniture item", category: "furniture" };
    const mirror = { name: "Round wall mirror", category: "mirror" };
    expect(matchingCustomerChangeCategories(mediaConsole, "living-room")).toContain("media-console");
    expect(productAllowedForCustomerChanges(mediaConsole, ["media-console"])).toBe(true);
    expect(productAllowedForCustomerChanges(otherFurniture, ["other-furniture"])).toBe(true);
    expect(productAllowedForCustomerChanges(mirror, ["decor-plants"])).toBe(true);
    expect(productAllowedForCustomerChanges(mediaConsole, ["console-table"])).toBe(false);
    expect(productAllowedForCustomerChanges(otherFurniture, ["outdoor-other-furniture"])).toBe(false);
    expect(productAllowedForCustomerChanges(
      { ...otherFurniture, roomTypes: ["outdoor"] }, ["outdoor-other-furniture"],
    )).toBe(true);
  });

  it("does not classify a standard sofa as outdoor seating or an office chair as an accent chair", () => {
    const sofa = { name: "Indoor sofa", category: "sofa", productSubcategory: "sofa" };
    const chair = { name: "Ergonomic office chair", category: "chair", productSubcategory: "office-chair" };
    expect(productAllowedForCustomerChanges(sofa, ["outdoor-seating"])).toBe(false);
    expect(productAllowedForCustomerChanges(chair, ["accent-chairs"])).toBe(false);
    expect(productAllowedForCustomerChanges(chair, ["office-chair"])).toBe(true);
  });
});
