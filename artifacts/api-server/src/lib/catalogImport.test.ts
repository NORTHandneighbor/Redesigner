import { describe, expect, it } from "vitest";
import { createBlockedCatalogImportDraft, parseCatalogImportHtml } from "./catalogImport.js";

describe("parseCatalogImportHtml", () => {
  it("extracts structured product data without saving or inventing fields", () => {
    const html = `
      <html>
        <head>
          <meta property="og:image" content="/images/chair-main.jpg">
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Product",
              "name": "Linen Reading Chair",
              "brand": {"@type": "Brand", "name": "Oak & Loom"},
              "description": "Solid oak frame with natural linen upholstery.",
              "category": "Accent Chairs",
              "width": "31 in",
              "depth": "34 in",
              "height": "32 in",
              "image": ["/images/chair-main.jpg", "/images/chair-side.jpg"],
              "offers": {"@type": "Offer", "price": "899.00", "priceCurrency": "USD"}
            }
          </script>
        </head>
      </html>
    `;

    const draft = parseCatalogImportHtml("https://www.example-retailer.com/products/reading-chair", html);

    expect(draft).toMatchObject({
      reviewStatus: "ready",
      reviewMessage: null,
      name: "Linen Reading Chair",
      retailer: "Example Retailer",
      brand: "Oak & Loom",
      price: 899,
      currency: "USD",
      category: "chair",
      widthIn: 31,
      depthIn: 34,
      heightIn: 32,
      diameterIn: null,
      dimensionsNote: null,
    });
    expect(draft.imageUrls).toEqual([
      "https://www.example-retailer.com/images/chair-main.jpg",
      "https://www.example-retailer.com/images/chair-side.jpg",
    ]);
    expect(draft.notes).toContain("Solid oak frame");
    expect(draft.browseCategory).toBe("furniture");
    expect(draft.browseSubcategory).toBe("chairs");
    expect(draft.category).toBe("chair");
  });

  it("does not collapse varying configurations into one measurement", () => {
    const html = `
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Product",
              "name": "Round Oak Dining Table",
              "category": "Dining Tables",
              "hasVariant": [
                {"@type": "Product", "name": "Small 36-inch table"},
                {"@type": "Product", "name": "Large 48-inch table"}
              ]
            }
          </script>
        </head>
        <body>
          <p>Diameter: 36 in</p>
          <p>Diameter: 48 in</p>
        </body>
      </html>
    `;

    const draft = parseCatalogImportHtml("https://retailer.example/tables/round-oak", html);

    expect(draft.category).toBe("table");
    expect(draft.diameterIn).toBeNull();
    expect(draft.widthIn).toBeNull();
    expect(draft.dimensionsNote).toBe("varies by size/configuration");
    expect(draft.availableVariants).toEqual([
      "Small 36-inch table",
      "Large 48-inch table",
    ]);
    expect(draft.notes).toContain("Dimensions: varies by size/configuration.");
  });

  it("keeps unavailable metadata empty instead of guessing", () => {
    const draft = parseCatalogImportHtml(
      "https://shop.example/product/simple-vase",
      `<html><head><meta property="og:title" content="Stoneware Vase"></head></html>`,
    );

    expect(draft.name).toBe("Stoneware Vase");
    expect(draft.price).toBeNull();
    expect(draft.brand).toBeNull();
    expect(draft.widthIn).toBeNull();
    expect(draft.availableVariants).toEqual([]);
    expect(draft.imageUrls).toEqual([]);
  });

  it("turns a blocked retailer response into an editable partial draft", () => {
    const draft = createBlockedCatalogImportDraft(
      "https://www.blocked-retailer.example/products/oak-console",
      `<html><head>
        <meta property="og:title" content="Oak Console Table">
        <meta property="og:image" content="/images/oak-console.jpg">
        <meta name="product:brand" content="Northwood">
      </head></html>`,
    );

    expect(draft).toMatchObject({
      reviewStatus: "needs_review",
      name: "Oak Console Table",
      retailer: "Blocked Retailer",
      brand: "Northwood",
      sourceUrl: "https://www.blocked-retailer.example/products/oak-console",
    });
    expect(draft.reviewMessage).toContain("HTTP 403");
    expect(draft.imageUrls).toEqual([
      "https://www.blocked-retailer.example/images/oak-console.jpg",
    ]);
  });

  it("still returns a blank review draft when a blocked page exposes no metadata", () => {
    const draft = createBlockedCatalogImportDraft(
      "https://retailer.example/products/private-product",
    );

    expect(draft.reviewStatus).toBe("needs_review");
    expect(draft.name).toBe("");
    expect(draft.retailer).toBe("Retailer");
    expect(draft.sourceUrl).toBe("https://retailer.example/products/private-product");
    expect(draft.price).toBeNull();
    expect(draft.imageUrls).toEqual([]);
  });
});