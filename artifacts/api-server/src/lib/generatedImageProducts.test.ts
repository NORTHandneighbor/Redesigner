import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogPromptItem } from "./interiorRestyle.js";

const mockValues = vi.hoisted(() => vi.fn());
const mockOnConflictDoNothing = vi.hoisted(() => vi.fn());

vi.mock("@workspace/db", () => ({
  db: {
    insert: vi.fn(() => ({ values: mockValues })),
    select: vi.fn(),
  },
  catalogItems: {},
  generatedImageProducts: {},
}));

vi.mock("./objectStorage.js", () => ({
  ObjectStorageService: class {},
}));

import {
  buildGeneratedImageRenderMetadata,
  recordGeneratedImageProducts,
  resolveShopProductIds,
} from "./generatedImageProducts.js";

describe("generated image product render metadata", () => {
  beforeEach(() => {
    mockValues.mockReset();
    mockOnConflictDoNothing.mockReset();
    mockValues.mockReturnValue({ onConflictDoNothing: mockOnConflictDoNothing });
  });

  it("records the frozen image-role manifest instead of reselecting references", () => {
    const chair: CatalogPromptItem = {
      id: "chair-1",
      name: "Oak Chair",
      category: "chair",
      requiredCategory: "seating",
      shoppable: true,
      imageUrls: ["default.jpg", "frozen.jpg"],
    };
    const metadata = buildGeneratedImageRenderMetadata([chair], {}, [{
      imageNumber: 6,
      productId: "chair-1",
      productName: "Oak Chair",
      requiredRole: "seating",
      referenceUrl: "frozen.jpg",
      referencePurpose: "product_fidelity",
      referenceAngle: "primary",
      catalogImageIndex: 1,
    }]);
    expect(metadata[0].referenceImageUsed).toEqual({
      primary: { catalogImageIndex: 1, finalImageNumber: 6 },
    });
    expect(metadata[0].includedInFinalImageReferenceSet).toBe(true);
  });

  it("records roles, supplied reference images, final image numbers, and null fidelity scores", () => {
    const sectional: CatalogPromptItem = {
      id: "sectional-1",
      name: "Modular Sectional",
      category: "sectional",
      requiredCategory: "seating",
      imageUrls: ["lifestyle.jpg", "hero.jpg", "side.jpg"],
      primaryReferenceImage: {
        url: "hero.jpg",
        score: 90,
        reasons: ["three-quarter view"],
        secondaryUrl: "side.jpg",
        secondaryScore: 70,
      },
      shoppable: true,
    };
    const table: CatalogPromptItem = {
      id: "table-1",
      name: "Coffee Table",
      category: "table",
      requiredCategory: "coffee-table",
      imageUrls: ["table.jpg"],
      primaryReferenceImage: { url: "table.jpg", score: 80, reasons: ["designated primary"] },
      shoppable: true,
    };

    expect(buildGeneratedImageRenderMetadata([sectional, table], {
      "sectional-1": {
        product_id: "sectional-1",
        detected: true,
        identity_confidence: 0.9,
        shape_match: 0.88,
        material_match: 0.84,
        color_match: 0.92,
        placement_match: 0.86,
        score: 86,
        evidence: "Distinctive sectional identity is visible.",
      },
    })).toEqual([
      {
        productId: "sectional-1",
        requiredFurnishingRole: "seating",
        referenceImageUsed: {
          primary: { catalogImageIndex: 1, finalImageNumber: 2 },
          secondary: { catalogImageIndex: 2, finalImageNumber: 4 },
        },
        includedInFinalImageReferenceSet: true,
        productFidelityScore: 86,
        productFidelity: {
          detected: true,
          identity_confidence: 0.9,
          shape_match: 0.88,
          material_match: 0.84,
          color_match: 0.92,
          placement_match: 0.86,
          score: 86,
          evidence: "Distinctive sectional identity is visible.",
        },
      },
      {
        productId: "table-1",
        requiredFurnishingRole: "coffee-table",
        referenceImageUsed: {
          primary: { catalogImageIndex: 0, finalImageNumber: 3 },
        },
        includedInFinalImageReferenceSet: true,
        productFidelityScore: null,
        productFidelity: null,
      },
    ]);
  });

  it("marks description-led products as supplied without claiming they consumed a reference slot", () => {
    const products: CatalogPromptItem[] = Array.from({ length: 8 }, (_, index) => ({
      id: `product-${index + 1}`,
      name: `Product ${index + 1}`,
      category: "chair",
      requiredCategory: `role-${index + 1}`,
      imageUrls: [`product-${index + 1}.jpg`],
      shoppable: true,
    }));

    const metadata = buildGeneratedImageRenderMetadata(products);
    expect(metadata).toHaveLength(8);
    expect(metadata[6].includedInFinalImageReferenceSet).toBe(true);
    expect(metadata[7]).toMatchObject({
      productId: "product-8",
      referenceImageUsed: null,
      includedInFinalImageReferenceSet: false,
    });
  });

  it("records a sole stale Everett console as a product-fidelity reference with background support role", () => {
    const everett: CatalogPromptItem = {
      id: "everett-console",
      name: "Everett Long Wood Foyer Table",
      category: "foyer table",
      requiredCategory: "workstation-anchor",
      shoppable: true,
      imageUrls: ["everett.jpg"],
    };

    expect(buildGeneratedImageRenderMetadata([everett])).toEqual([expect.objectContaining({
      productId: "everett-console",
      requiredFurnishingRole: "background-support",
      referenceImageUsed: {
        primary: { catalogImageIndex: 0, finalImageNumber: 2 },
      },
      includedInFinalImageReferenceSet: true,
    })]);
  });

  it("preserves Shop the Look IDs separately from all renderer-supplied metadata", async () => {
    const verified: CatalogPromptItem[] = [
      { id: "chair-1", name: "Chair", category: "chair", requiredCategory: "seating" },
    ];
    const rendered: CatalogPromptItem[] = [
      ...verified,
      {
        id: "table-1",
        name: "Table",
        category: "table",
        requiredCategory: "coffee-table",
        imageUrls: ["table.jpg"],
      },
    ];

    await recordGeneratedImageProducts("/objects/generated/room.png", verified, rendered);

    expect(mockValues).toHaveBeenCalledWith(expect.objectContaining({
      storageKey: "/objects/generated/room.png",
      catalogItemIds: JSON.stringify(["chair-1"]),
      renderMetadata: expect.arrayContaining([
        expect.objectContaining({ productId: "chair-1", requiredFurnishingRole: "seating" }),
        expect.objectContaining({ productId: "table-1", requiredFurnishingRole: "coffee-table" }),
      ]),
    }));
    expect(mockOnConflictDoNothing).toHaveBeenCalledOnce();
  });

  it("never persists placeholders in Shop the Look even if a caller supplies them", async () => {
    const verified: CatalogPromptItem[] = [
      { id: "chair-1", name: "Chair", category: "chair", requiredCategory: "seating", shoppable: true },
      {
        id: "placeholder-storage",
        name: "AI placeholder — storage",
        category: "storage",
        requiredCategory: "toy-storage",
        isPlaceholder: true,
        shoppable: false,
      },
    ];

    await recordGeneratedImageProducts("/objects/generated/placeholder-safe.png", verified, verified);

    expect(mockValues).toHaveBeenCalledWith(expect.objectContaining({
      catalogItemIds: JSON.stringify(["chair-1"]),
      renderMetadata: [
        expect.objectContaining({ productId: "chair-1" }),
      ],
    }));
    expect(JSON.stringify(mockValues.mock.calls[0][0])).not.toContain("placeholder-storage");
  });

  it("recovers shop links for older empty mappings from immutable render metadata", () => {
    expect(resolveShopProductIds("[]", [
      { productId: "chair-1" },
      { productId: "table-1" },
      { productId: "chair-1" },
      { productId: null },
    ])).toEqual(["chair-1", "table-1"]);
  });
});