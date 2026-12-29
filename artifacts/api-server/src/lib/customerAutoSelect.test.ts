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
});
