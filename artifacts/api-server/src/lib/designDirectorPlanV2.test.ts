import { describe, expect, it } from "vitest";
import {
  buildDesignDirectorPlanJsonSchema,
  validateDesignDirectorPlan,
} from "./designDirectorPlanV2.js";

const basePlan = {
  roomType: "home office",
  designIntent: "Make the workstation feel grounded, warm, and visually calm.",
  functionalRequirements: [
    "Keep the workstation fully usable",
    "Protect clear circulation",
  ],
  transformationLevel: "moderate",
  catalogSelections: [{
    productId: "everett",
    role: "shallow background anchor",
    placementIntent: "Center it against the paneled wall behind the workstation.",
    designPurpose: "Give the long wall a deliberate horizontal anchor.",
  }],
  catalogDecisions: [{
    productId: "everett",
    decision: "selected",
    rationale: "It gives the open wall useful structure.",
  }],
  supportingDesign: [{
    item: "tall sculptural olive tree in a dark earthenware vessel",
    placementIntent: "Place it in the back-left transition clear of circulation.",
    designPurpose: "Add organic height and soften the room geometry.",
  }],
  exactExistingObjectsToKeep: [{
    object: "desk",
    reason: "Its scale, warm material, and position support the composition.",
  }],
  redesignExisting: ["loose desktop styling"],
  designMoves: [
    {
      instruction: "Ground the workstation with a warm heathered wool rug.",
      priority: "primary",
    },
    {
      instruction: "Use one oversized tonal abstract above the console.",
      priority: "supporting",
    },
  ],
  materialDirection: "Warm oak, heathered wool, linen, and restrained aged brass.",
  lightingDirection: "Use warm layered light without blocking the task lamp.",
  stylingDirection: "Keep surfaces edited and add one loose-branched tree.",
  negativeDirection: "Avoid generic gray staging and small scattered wall art.",
  wholeRoomAssessment: {
    status: "resolved",
    rationale: "The proposal addresses every visible zone with a coherent hierarchy.",
    compositionAssessment: "The active and quiet areas feel intentionally balanced.",
  },
} as const;

describe("DesignDirectorPlan V2", () => {
  it("accepts the compact plan with an eligible catalog selection", () => {
    expect(validateDesignDirectorPlan(basePlan, ["everett"])).toEqual(basePlan);
  });

  it("allows the director to select no catalog products", () => {
    expect(validateDesignDirectorPlan(
      { ...basePlan, catalogSelections: [], catalogDecisions: [] },
      [],
    ).catalogSelections).toEqual([]);
  });

  it("rejects invented and duplicate catalog product identities", () => {
    expect(() => validateDesignDirectorPlan(basePlan, ["another-product"]))
      .toThrow(/ineligible catalog productId "everett"/);
    expect(() => validateDesignDirectorPlan({
      ...basePlan,
      catalogSelections: [
        basePlan.catalogSelections[0],
        basePlan.catalogSelections[0],
      ],
    }, ["everett"])).toThrow(/more than once/);
  });

  it("rejects V1-style bookkeeping and unknown output fields", () => {
    expect(() => validateDesignDirectorPlan({
      ...basePlan,
      coordinates: { x: 0.4, y: 0.7 },
    }, ["everett"])).toThrow();
    expect(() => validateDesignDirectorPlan({
      ...basePlan,
      designMoves: [{
        instruction: "Ground the workstation.",
        priority: "primary",
        evidenceId: "evidence-1",
      }],
    }, ["everett"])).toThrow();
  });

  it("rejects missing basics and contradictory object instructions", () => {
    expect(() => validateDesignDirectorPlan(
      { ...basePlan, lightingDirection: "" },
      ["everett"],
    )).toThrow();
    expect(() => validateDesignDirectorPlan({
      ...basePlan,
      redesignExisting: ["Desk"],
    }, ["everett"])).toThrow(/cannot both keep and redesign "desk"/i);
  });

  it("embeds only eligible product IDs in the provider response schema", () => {
    const schema = buildDesignDirectorPlanJsonSchema(["everett", "storage", "everett"]);
    const properties = schema.properties as Record<string, Record<string, unknown>>;
    const selections = properties.catalogSelections;
    const items = selections.items as Record<string, unknown>;
    const itemProperties = items.properties as Record<string, Record<string, unknown>>;
    expect(itemProperties.productId.enum).toEqual(["everett", "storage"]);
    expect(schema).not.toHaveProperty("properties.coordinates");
    expect(schema).not.toHaveProperty("properties.compositionNeeds");
    expect(properties.supportingDesign).toBeDefined();
    expect((properties.wholeRoomAssessment.required as string[]))
      .toContain("compositionAssessment");

    const emptySchema = buildDesignDirectorPlanJsonSchema([]);
    const emptyProperties = emptySchema.properties as Record<string, Record<string, unknown>>;
    expect(emptyProperties.catalogSelections.maxItems).toBe(0);
  });

  it("constrains exact-preserve objects to authoritative source labels when supplied", () => {
    const labels = ["table lamp left", "large ceiling pendant shade"];
    const schema = buildDesignDirectorPlanJsonSchema(["everett"], {
      exactExistingObjectLabels: labels,
    });
    const properties = schema.properties as Record<string, Record<string, unknown>>;
    const exactItems = properties.exactExistingObjectsToKeep.items as {
      properties: { object: { enum: string[] } };
    };
    expect(exactItems.properties.object.enum).toEqual(labels);
    expect(() => validateDesignDirectorPlan({
      ...basePlan,
      exactExistingObjectsToKeep: [{
        object: "invented brass bedside lamps",
        reason: "Keep them.",
      }],
    }, ["everett"], { exactExistingObjectLabels: labels }))
      .toThrow(/not an authoritative source label/);
  });

  it("keeps supporting design compact and free of catalog identity fields", () => {
    expect(validateDesignDirectorPlan(basePlan, ["everett"]).supportingDesign)
      .toEqual(basePlan.supportingDesign);
    expect(() => validateDesignDirectorPlan({
      ...basePlan,
      supportingDesign: [{
        ...basePlan.supportingDesign[0],
        productId: "invented-product",
      }],
    }, ["everett"])).toThrow(/unknown field "productId"/i);
  });
});