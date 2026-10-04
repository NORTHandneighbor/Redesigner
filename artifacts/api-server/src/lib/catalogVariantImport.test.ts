import { describe, expect, it } from "vitest";
import { CreateCatalogItemBody, PreviewCatalogProductImportResponse } from "@workspace/api-zod";
import { parseCatalogImportHtml, parseCustomerFindImportHtml } from "./catalogImport.js";

const root = "https://www.castlery.com/us/products/dalton-storage-bed";
const url = `${root}?irgwc=1&irclickid=test-click&utm_source=impact&bed_frame_size=king&frame_cover=removable&material=beach_linen`;
const options = (size: string, cover = "removable", material = "beach_linen") => [
  { name: size, presentation: size === "king" ? "King" : "Twin", option_type_name: "bed_frame_size" },
  { name: cover, presentation: cover === "removable" ? "Removable" : "Fixed", option_type_name: "frame_cover" },
  { name: material, presentation: "Textured Linen Weave, Cream", option_type_name: "material" },
];
const king = () => ({
  id: 26414, name: "Dalton Storage King Size Bed", sku: "KING", product_id: 2803, price: "1999.0", product_slug: "dalton-storage-bed",
  variant_option_values: options("king"),
  variant_properties: { product_dimensions: [
    { name: "general_dimensions", value: 'Bed: W82.7" x D89.8" x H47.2"; Small Drawer: W28.3" x D26" x H7.1"' },
    { name: "packaging_dimensions", value: 'W1" x D2" x H3"' },
  ] },
  images: [{ links: { feed: "https://images.example/king-front.jpg" } }],
});
const twin = () => ({
  ...king(), id: 26418, name: "Dalton Twin Storage Bed", sku: "TWIN", price: "1499.0",
  variant_option_values: options("twin"), images: [{ links: { feed: "https://images.example/twin-front.jpg" } }],
});
function fixture(variants: ReturnType<typeof king>[] = [twin(), king()], primarySku = "KING", materialCount = 1) {
  const parent = { id: 2803, name: "Dalton Storage Bed",
    product_properties: { product_details: [{ name: "fabric", value: "93% Polyester 7% Linen; soft linen blend" }] },
    variants, option_types: [{ name: "material", values: [
      { name: "beach_linen", collection: { description: "Navagio is an ode to natural beauty." } },
      ...(materialCount > 1 ? [{ name: "other", collection: { description: "Other is a different fabric." } }] : []),
    ] }],
  };
  // Castlery can expose King SKU/offer alongside stale default dimensions and
  // fixed-cover additional properties. The full selected variant must win.
  const ld = { "@type": "Product", name: "Dalton Storage Bed", brand: { name: "Castlery" },
    category: "Storage Beds", sku: primarySku, width: "66.1 in", depth: "89.8 in", height: "47.2 in",
    offers: { price: primarySku === "KING" ? 1999 : 1499, priceCurrency: "USD", sku: primarySku,
      url: primarySku === "KING" ? url : `${root}?bed_frame_size=twin`, availability: "https://schema.org/InStock" },
    additionalProperty: [{ name: "Cover type", value: "Fixed" }],
    image: "https://images.example/default.jpg",
  };
  return `<link rel="canonical" href="${root}">
    <script type="application/ld+json">${JSON.stringify(ld)}</script>
    <script>self.__next_f.push(${JSON.stringify([1, `a:Tff,${JSON.stringify(parent)}`])})</script>`;
}

describe("variant-aware catalog import", () => {
  it("extracts the King tuple, price, image and assembled retailer dimensions", () => {
    const draft = parseCatalogImportHtml(url, fixture());
    expect(draft).toMatchObject({ reviewStatus: "ready", sourceUrl: url, name: "Dalton Storage Bed",
      brand: "Castlery", retailer: "Castlery", price: 1999, currency: "USD",
      widthIn: 82.7, depthIn: 89.8, heightIn: 47.2, diameterIn: null,
      imageUrls: ["https://images.example/king-front.jpg"],
      importMetadata: { variantStatus: "verified", sku: "KING", size: "King", configurationVariant: "Removable",
        material: "Textured Linen Weave", color: "Cream", fabricCollection: "Navagio",
        fabricComposition: "93% Polyester 7% Linen", availability: "In stock",
        originalUrl: url, canonicalUrl: root,
        productUrl: `${root}?bed_frame_size=king&frame_cover=removable&material=beach_linen`,
        dimensionSource: "retailer-selected-variant", productType: "upholstered storage bed" } });
    expect(draft.notes).not.toContain("1499");
    expect(draft.dimensionsNote).not.toContain("varies");
  });
  it("does not inherit stock from the default SKU", () => {
    const draft = parseCatalogImportHtml(url, fixture([twin(), king()], "TWIN"));
    expect(draft.price).toBe(1999);
    expect(draft.importMetadata?.availability).toBeNull();
  });
  it("does not use a different product's matching size/material/cover tuple", () => {
    const other = { ...king(), product_slug: "other-storage-bed" };
    expect(parseCatalogImportHtml(url, fixture([twin(), other])).reviewStatus).toBe("needs_review");
  });
  it("rejects an explicitly conflicting offer SKU even when the product SKU matches", () => {
    const html = fixture().replace('"sku":"KING","url"', '"sku":"TWIN","url"');
    expect(parseCatalogImportHtml(url, html).importMetadata?.availability).toBeNull();
  });
  it.each([
    ["default-only document", [twin()]],
    ["wrong cover", [{ ...king(), variant_option_values: options("king", "fixed") }]],
    ["wrong material", [{ ...king(), variant_option_values: options("king", "removable", "other") }]],
    ["conflicting duplicate SKU", [king(), { ...king(), price: "999.0" }]],
  ])("withholds all variant-dependent fields for %s", (_name, variants) => {
    const draft = parseCatalogImportHtml(url, fixture(variants as ReturnType<typeof king>[]));
    expect(draft).toMatchObject({ reviewStatus: "needs_review", price: null, currency: null,
      widthIn: null, depthIn: null, heightIn: null, imageUrls: [],
      importMetadata: { variantStatus: "unverified", material: null, color: null, availability: null } });
  });
  it("does not infer dimensions from images, packing or unitless retailer numbers", () => {
    const v = king();
    v.variant_properties.product_dimensions[0].value = "Bed: W82.7 x D89.8 x H47.2";
    const draft = parseCatalogImportHtml(url, fixture([v]));
    expect(draft.widthIn).toBeNull();
    expect(draft.depthIn).toBeNull();
    expect(draft.heightIn).toBeNull();
    expect(draft.importMetadata?.dimensionSource).toBeNull();
  });
  it("does not apply a family fabric composition when several materials exist", () => {
    expect(parseCatalogImportHtml(url, fixture([king()], "KING", 2)).importMetadata?.fabricComposition).toBeNull();
  });
  it("keeps the exact original affiliate URL after a redirect strips its query", () => {
    const draft = parseCatalogImportHtml(root, fixture(), { originalUrl: url });
    expect(draft.sourceUrl).toBe(url);
    expect(draft.importMetadata?.originalUrl).toBe(url);
    expect(draft.importMetadata?.productUrl).toContain("bed_frame_size=king");
    expect(draft.importMetadata?.canonicalUrl).toBe(root);
    expect(draft.price).toBe(1999);
  });
  it("retains the metadata through both preview and save validation", () => {
    const draft = parseCatalogImportHtml(url, fixture());
    const preview = PreviewCatalogProductImportResponse.parse(draft);
    expect(preview.importMetadata).toEqual(draft.importMetadata);
    expect(CreateCatalogItemBody.shape.importMetadata.parse(preview.importMetadata)).toEqual(preview.importMetadata);
  });
  it("resolves a nested structured variant on another retailer without page-meta fallback", () => {
    const selectedUrl = "https://shop.example/bed?size=king&color=cream&utm_source=affiliate";
    const html = `<meta property="og:image" content="https://images.example/default.jpg">
      <script type="application/ld+json">${JSON.stringify({ "@type": "ProductGroup", hasVariant: [
        { "@type": "Product", name: "Twin", url: "https://shop.example/bed?size=twin&color=cream", offers: { price: 100 } },
        { "@type": "Product", name: "King", sku: "K", url: selectedUrl, color: "Cream", size: "King",
          width: { value: 210.06, unitCode: "CMT" }, height: 40, image: "https://images.example/king.jpg",
          offers: { price: 200, priceCurrency: "USD", url: selectedUrl, availability: "https://schema.org/InStock" } },
      ] })}</script>`;
    const draft = parseCatalogImportHtml(selectedUrl, html);
    expect(draft).toMatchObject({ price: 200, widthIn: 82.7, heightIn: null, imageUrls: ["https://images.example/king.jpg"],
      importMetadata: { variantStatus: "verified", color: "Cream", availability: "In stock" } });
  });
  it("does not claim a match from a name or default image on another retailer", () => {
    const draft = parseCatalogImportHtml("https://shop.example/bed?size=king",
      '<meta property="og:title" content="King Storage Bed"><meta property="og:image" content="https://images.example/king.jpg"><meta name="price" content="1999">');
    expect(draft).toMatchObject({ reviewStatus: "needs_review", price: null, imageUrls: [] });
  });
  it("does not let the Customer Find parser restore a withheld default price", () => {
    const preview = parseCustomerFindImportHtml(url, fixture([twin()], "TWIN"));
    expect(preview).toMatchObject({ reviewStatus: "needs_review", price: null, widthIn: null, color: null, material: null });
    const verified = parseCustomerFindImportHtml(url, fixture());
    expect(verified).toMatchObject({ price: 1999, widthIn: 82.7, material: "Textured Linen Weave", color: "Cream" });
    const redirected = parseCustomerFindImportHtml(root, fixture(), false, url);
    expect(redirected).toMatchObject({ sourceUrl: url, price: 1999, importMetadata: { originalUrl: url, variantStatus: "verified" } });
  });
  it("does not turn an aggregate lowPrice into a selected SKU price", () => {
    const draft = parseCatalogImportHtml("https://shop.example/bed?size=king",
      `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "King Bed",
        url: "https://shop.example/bed?size=king", offers: { "@type": "AggregateOffer", lowPrice: 1499, highPrice: 1999 } })}</script>`);
    expect(draft.price).toBeNull();
  });
  it("rejects another product URL even when its query options match", () => {
    const draft = parseCatalogImportHtml("https://shop.example/bed?size=king",
      `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Other King Bed",
        url: "https://shop.example/different-bed?size=king", offers: { price: 999 } })}</script>`);
    expect(draft).toMatchObject({ reviewStatus: "needs_review", price: null, imageUrls: [] });
  });
});