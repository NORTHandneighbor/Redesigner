import { describe, expect, it } from "vitest";
import { CATALOG_TAXONOMY, categoriesForRoom, classifyProduct, catalogFacets, filterCatalog, type BrowseProduct } from "@workspace/catalog-browser";

const product = (id: string, category: string, extra: Partial<BrowseProduct> = {}): BrowseProduct =>
  ({ id, category, name: id, imageUrl: `/original/${id}.png`, ...extra });
const products = [
  product("sofa", "sofa", { name: "Ivory Linen Sofa", brand: "Oak & Loom", price: 1200, widthIn: 84, depthIn: 36,
    styleTags: ["classic"], visualAttributes: { dominantColor: "Ivory", primaryMaterial: "Linen" } }),
  product("bed", "bed", { name: "Oak Bed", brand: "Timber", price: 950, widthIn: 64, depthIn: 82, heightIn: 44,
    styles: ["coastal"], visualAttributes: { dominantColor: "Natural", primaryMaterial: "Oak" } }),
  product("lamp", "lamp", { name: "Brass Table Lamp", brand: "Oak & Loom", price: 90, widthIn: 12, depthIn: 12, heightIn: 24,
    styleTags: ["classic"], visualAttributes: { dominantColor: "Brass", primaryMaterial: "Metal" } }),
  product("round", "coffee-table", { name: "Round Oak Table", diameterIn: 40, heightIn: 17, price: 0 }),
  product("unknown", "new-import-kind", { name: "Unclassified legacy item", availableVariants: ["Small", "Large"] }),
];

describe("provider-free catalog taxonomy", () => {
  it("contains exactly the eight requested top-level groups", () => {
    expect(CATALOG_TAXONOMY.map(c => c.label)).toEqual(["Furniture", "Rugs", "Lighting", "Storage + Built-ins",
      "Window Treatments", "Decor", "Kitchen + Bath", "Architectural / Remodel"]);
    expect(new Set(CATALOG_TAXONOMY.flatMap(c => c.subcategories.map(s => s.id))).size)
      .toBe(CATALOG_TAXONOMY.flatMap(c => c.subcategories).length);
  });
  it.each(["sofa", "sectional", "chair", "coffee-table", "side-table", "console", "dining-table",
    "dining-chair", "bench", "bed", "nightstand", "dresser"])("supports Furniture subtype %s", category => {
    const result = classifyProduct(product(category, category));
    expect(result.browseCategory).toBe("furniture");
    expect(result.browseSubcategory).not.toBe("other-furniture");
  });
  it.each(["chandelier", "pendant", "flush-mount", "sconce", "floor-lamp", "table-lamp"])("supports Lighting subtype %s", category => {
    expect(classifyProduct(product(category, category)).browseCategory).toBe("lighting");
  });
  it.each([["rug", "rugs"], ["bookcase", "storage-built-ins"], ["curtain", "window-treatments"],
    ["vase", "decor"], ["sink", "kitchen-bath"], ["tile", "architectural-remodel"]])("maps %s to %s", (leaf, category) => {
    expect(classifyProduct(product(leaf, leaf)).browseCategory).toBe(category);
  });
  it("disambiguates broad legacy categories using specific names", () => {
    expect(classifyProduct(product("Dining Chair", "chair")).browseSubcategory).toBe("dining-chairs");
    expect(classifyProduct(product("Hall Runner", "rug")).browseSubcategory).toBe("runners");
    expect(classifyProduct(product("Floor Lamp", "lamp")).browseSubcategory).toBe("floor-lamps");
    expect(classifyProduct(product("Cotton Floor Pillow", "decor")).browseCategory).toBe("decor");
  });
  it("honors subtype metadata and valid explicit display taxonomy", () => {
    expect(classifyProduct(product("chair", "chair", { productSubcategory: "dining-chair" })).browseSubcategory).toBe("dining-chairs");
    expect(classifyProduct(product("custom", "decor", { browseCategory: "architectural-remodel", browseSubcategory: "wall-finishes" })))
      .toEqual({ browseCategory: "architectural-remodel", browseSubcategory: "wall-finishes" });
  });
  it("retains unknown imports and does not guess an invalid explicit taxonomy", () => {
    expect(classifyProduct(products[4])).toEqual({ browseCategory: "decor", browseSubcategory: "other-decor" });
    expect(classifyProduct(product("sofa", "sofa", { browseCategory: "not-a-category", browseSubcategory: "lost" })).browseCategory).toBe("furniture");
    expect(filterCatalog(products, {}, "unknown-room")).toHaveLength(products.length);
  });
});

describe("non-destructive room-aware filters", () => {
  it("orders categories for each room while retaining every group", () => {
    expect(categoriesForRoom("kitchen")[0].id).toBe("kitchen-bath");
    expect(categoriesForRoom("entryway")[0].id).toBe("storage-built-ins");
    for (const room of ["living-room", "bedroom", "dining-room", "kitchen", "bathroom", "home-office", "entryway", "other"])
      expect(new Set(categoriesForRoom(room).map(c => c.id))).toEqual(new Set(CATALOG_TAXONOMY.map(c => c.id)));
  });
  it("reorders room-relevant products, never excludes other rooms", () => {
    expect(filterCatalog(products, {}, "bedroom")[0].id).toBe("bed");
    expect(filterCatalog(products, {}, "living-room")[0].id).toBe("sofa");
    const scoped = product("explicit", "chair", { roomTypes: ["bedroom"] });
    expect(filterCatalog([...products, scoped], {}, "bedroom")[0]).toBe(scoped);
    expect(filterCatalog([...products, scoped], {}, "kitchen")).toHaveLength(6);
  });
  it("searches recorded names, brands, styles, categories and variants", () => {
    expect(filterCatalog(products, { query: "Oak coastal" }, "living-room").map(p => p.id)).toEqual(["bed"]);
    expect(filterCatalog(products, { query: "large" }, "living-room").map(p => p.id)).toEqual(["unknown"]);
    expect(filterCatalog(products, { query: "FLOOR-LAMP" }, "living-room")).toEqual([]);
  });
  it("combines category and subcategory rather than replacing other filters", () => {
    expect(filterCatalog(products, { category: "furniture", subcategory: "beds", query: "Oak" }, "kitchen").map(p => p.id)).toEqual(["bed"]);
    expect(filterCatalog(products, { category: "lighting", subcategory: "beds" }, "kitchen")).toEqual([]);
    expect(filterCatalog(products, { category: "all", subcategory: "all" }, "kitchen")).toHaveLength(5);
  });
  it.each([
    ["color", "ivory", ["sofa"]],
    ["material", "linen", ["sofa"]],
    ["style", "classic", ["sofa", "lamp"]],
    ["brand", "timber", ["bed"]],
  ] as const)("filters recorded %s", (key, value, ids) => {
    expect(new Set(filterCatalog(products, { [key]: value }, "living-room").map(p => p.id))).toEqual(new Set(ids));
  });
  it("facets do not invent missing data or treat a retailer as a brand", () => {
    const facets = catalogFacets([...products, product("retailer", "chair", { retailer: "Not a brand" })]);
    expect(facets.brand).toEqual(["Oak & Loom", "Timber"]);
    expect(facets.color).toEqual(["Brass", "Ivory", "Natural"]);
    expect(facets.material).toContain("Linen");
  });
  it("combines optional facets with inclusive price bounds", () => {
    expect(filterCatalog(products, { style: "classic", brand: "Oak & Loom", maxPrice: 100 }, "bedroom").map(p => p.id)).toEqual(["lamp"]);
    expect(filterCatalog(products, { minPrice: 0, maxPrice: 0 }, "bedroom").map(p => p.id)).toEqual(["round"]);
    expect(filterCatalog(products, { maxPrice: 950 }, "bedroom").some(p => p.id === "unknown")).toBe(false);
  });
  it("uses recorded inch dimensions and round-product diameters; unknown sizes do not match", () => {
    expect(filterCatalog(products, { minWidthIn: 40, maxWidthIn: 40, maxDepthIn: 40 }, "living-room").map(p => p.id)).toEqual(["round"]);
    expect(filterCatalog(products, { maxHeightIn: 24 }, "living-room").map(p => p.id).sort()).toEqual(["lamp", "round"]);
    expect(filterCatalog(products, { minWidthIn: 84, maxWidthIn: 84 }, "living-room").map(p => p.id)).toEqual(["sofa"]);
  });
  it("preserves identities, images, affiliate URLs, variants and metadata without mutation", () => {
    const p = Object.freeze({ ...products[0], shopUrl: "https://retailer.example/item?affiliate=original",
      availableVariants: Object.freeze(["original-variant"]), notes: "Keep this", imageStorageKey: "original-object" });
    const input = Object.freeze([p]), before = JSON.stringify(input);
    expect(filterCatalog(input, { color: "Ivory", category: "furniture" }, "bedroom")[0]).toBe(p);
    classifyProduct(p); catalogFacets(input); categoriesForRoom("kitchen");
    expect(JSON.stringify(input)).toBe(before);
  });
});