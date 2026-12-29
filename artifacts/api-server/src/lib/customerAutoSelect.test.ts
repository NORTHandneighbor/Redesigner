import { describe, expect, it } from "vitest";
import {
  changeCategoriesAfterKeep, selectCustomerCatalogProducts,
} from "@workspace/catalog-browser";

const product = (id: string, name: string, category: string, extra: Record<string, unknown> = {}) => ({
  id, name, category, imageUrl: "/p.png", imageVerification: { eligibleForRedesign: true }, ...extra,
});

describe("customer keep categories and automatic catalog casting", () => {
  it("restyles every movable category when nothing is kept", () => {
    const change = changeCategoriesAfterKeep("living-room", []);
    expect(change).toContain("sofa-sectional");
    expect(change).toContain("rug");
    expect(change.length).toBeGreaterThan(5);
  });

  it("leaves kept categories out of the restyle set", () => {
    expect(changeCategoriesAfterKeep("living-room", ["sofa-sectional", "rug"])).not.toContain("sofa-sectional");
    expect(changeCategoriesAfterKeep("living-room", ["sofa-sectional", "rug"])).toContain("coffee-table");
  });

  it("chooses one eligible catalog product per restyled category", () => {
    const catalog = [
      product("sofa-1", "Linen sofa", "sofa"),
      product("rug-1", "Woven rug", "rug"),
      product("lamp-1", "Brass lamp", "lamp"),
      product("bed-1", "Oak bed", "bed"),
      product("blocked", "Hidden sofa", "sofa", { imageVerification: { eligibleForRedesign: false } }),
    ];
    const change = changeCategoriesAfterKeep("living-room", ["rug"]);
    const picked = selectCustomerCatalogProducts(catalog, "living-room", change);
    expect(picked.map(item => item.id)).toEqual(["sofa-1", "lamp-1"]);
  });

  it("does not cast a foyer table into a living room", () => {
    const catalog = [
      product("sofa-1", "Linen sofa", "sofa"),
      product("foyer-1", "Everett Long Wood Foyer Table", "console", { productSubcategory: "console", roomTypes: ["entryway"] }),
      product("console-1", "Oak living room console", "console", { productSubcategory: "console", roomTypes: ["living-room"] }),
      product("curtain-1", "Classic Voile Sheer Curtain Set of 2", "curtains"),
    ];
    const change = changeCategoriesAfterKeep("living-room", ["accent-chairs", "coffee-table", "side-tables", "rug", "lighting", "decor-plants"]);
    const picked = selectCustomerCatalogProducts(catalog, "living-room", change);
    expect(picked.map(item => item.id)).toEqual(["sofa-1", "curtain-1"]);
    expect(picked.map(item => item.id)).not.toContain("foyer-1");
    expect(picked.map(item => item.id)).not.toContain("console-1");
    expect(selectCustomerCatalogProducts(catalog, "entryway", changeCategoriesAfterKeep("entryway", [])).map(item => item.id))
      .toContain("foyer-1");
  });
});
