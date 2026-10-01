export const DESIGN_DIRECTOR_TRANSFORMATION_LEVELS = [
  "light",
  "moderate",
  "substantial",
] as const;

export const DESIGN_DIRECTOR_MOVE_PRIORITIES = [
  "primary",
  "supporting",
] as const;
export const DESIGN_DIRECTOR_CATALOG_DECISIONS = ["selected", "rejected"] as const;
export const DESIGN_DIRECTOR_WHOLE_ROOM_STATUSES = ["resolved", "under_transformed"] as const;

export type DesignDirectorTransformationLevel =
  (typeof DESIGN_DIRECTOR_TRANSFORMATION_LEVELS)[number];
export type DesignDirectorMovePriority =
  (typeof DESIGN_DIRECTOR_MOVE_PRIORITIES)[number];

export interface DesignDirectorPlan {
  roomType: string;
  designIntent: string;
  functionalRequirements: string[];
  transformationLevel: DesignDirectorTransformationLevel;
  catalogSelections: Array<{
    productId: string;
    role: string;
    placementIntent: string;
    designPurpose: string;
  }>;
  catalogDecisions: Array<{
    productId: string;
    decision: (typeof DESIGN_DIRECTOR_CATALOG_DECISIONS)[number];
    rationale: string;
  }>;
  supportingDesign: Array<{
    item: string;
    placementIntent: string;
    designPurpose: string;
  }>;
  exactExistingObjectsToKeep: Array<{
    object: string;
    reason: string;
  }>;
  redesignExisting: string[];
  designMoves: Array<{
    instruction: string;
    priority: DesignDirectorMovePriority;
  }>;
  materialDirection: string;
  lightingDirection: string;
  stylingDirection: string;
  negativeDirection?: string;
  wholeRoomAssessment: {
    status: (typeof DESIGN_DIRECTOR_WHOLE_ROOM_STATUSES)[number];
    rationale: string;
    compositionAssessment: string;
  };
}

export interface DesignDirectorPlanIdentityConstraints {
  /**
   * When supplied, exact-preserve entries must use one of these authoritative
   * source labels verbatim. An empty collection disables exact preservation.
   */
  exactExistingObjectLabels?: Iterable<string>;
  /** Correction-only set normalization, after all entries and source labels validate. */
  deduplicateExactExistingObjects?: boolean;
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`DesignDirectorPlan ${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  field: string,
  allowed: readonly string[],
): void {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown) throw new Error(`DesignDirectorPlan ${field} contains unknown field "${unknown}"`);
}

function text(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`DesignDirectorPlan ${field} must be a non-empty string`);
  }
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new Error(`DesignDirectorPlan ${field} exceeds ${maxLength} characters`);
  }
  return normalized;
}

function textList(
  value: unknown,
  field: string,
  maxItems: number,
): string[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new Error(`DesignDirectorPlan ${field} must contain at most ${maxItems} entries`);
  }
  return value.map((item, index) => text(item, `${field}[${index}]`, 300));
}

function uniqueStrings(values: string[], field: string): void {
  const normalized = values.map((value) => value.toLowerCase());
  if (new Set(normalized).size !== normalized.length) {
    throw new Error(`DesignDirectorPlan ${field} must not contain duplicates`);
  }
}

/**
 * Strictly validates the compact V2 creative decision object. Dynamic catalog
 * identity is checked here rather than delegated to stylistic validation.
 */
export function validateDesignDirectorPlan(
  value: unknown,
  eligibleCatalogIds: Iterable<string>,
  identityConstraints: DesignDirectorPlanIdentityConstraints = {},
): DesignDirectorPlan {
  const input = record(value, "root");
  exactKeys(input, "root", [
    "roomType",
    "designIntent",
    "functionalRequirements",
    "transformationLevel",
    "catalogSelections",
    "catalogDecisions",
    "supportingDesign",
    "exactExistingObjectsToKeep",
    "redesignExisting",
    "designMoves",
    "materialDirection",
    "lightingDirection",
    "stylingDirection",
    "negativeDirection",
    "wholeRoomAssessment",
  ]);
  const transformationLevel = text(
    input.transformationLevel,
    "transformationLevel",
    20,
  );
  if (!DESIGN_DIRECTOR_TRANSFORMATION_LEVELS.includes(
    transformationLevel as DesignDirectorTransformationLevel,
  )) {
    throw new Error("DesignDirectorPlan transformationLevel is invalid");
  }
  if (!Array.isArray(input.catalogSelections) || input.catalogSelections.length > 12) {
    throw new Error("DesignDirectorPlan catalogSelections must contain at most 12 entries");
  }
  const catalogSelections = input.catalogSelections.map((entry, index) => {
    const selection = record(entry, `catalogSelections[${index}]`);
    exactKeys(selection, `catalogSelections[${index}]`, [
      "productId", "role", "placementIntent", "designPurpose",
    ]);
    return {
      productId: text(selection.productId, `catalogSelections[${index}].productId`, 200),
      role: text(selection.role, `catalogSelections[${index}].role`, 200),
      placementIntent: text(
        selection.placementIntent,
        `catalogSelections[${index}].placementIntent`,
        500,
      ),
      designPurpose: text(
        selection.designPurpose,
        `catalogSelections[${index}].designPurpose`,
        500,
      ),
    };
  });
  if (!Array.isArray(input.catalogDecisions) || input.catalogDecisions.length > 500) {
    throw new Error("DesignDirectorPlan catalogDecisions must be an array");
  }
  const catalogDecisions = input.catalogDecisions.map((entry, index) => {
    const item = record(entry, `catalogDecisions[${index}]`);
    exactKeys(item, `catalogDecisions[${index}]`, ["productId", "decision", "rationale"]);
    const decision = text(item.decision, `catalogDecisions[${index}].decision`, 20);
    if (!DESIGN_DIRECTOR_CATALOG_DECISIONS.includes(
      decision as (typeof DESIGN_DIRECTOR_CATALOG_DECISIONS)[number],
    )) throw new Error(`DesignDirectorPlan catalogDecisions[${index}].decision is invalid`);
    return {
      productId: text(item.productId, `catalogDecisions[${index}].productId`, 200),
      decision: decision as (typeof DESIGN_DIRECTOR_CATALOG_DECISIONS)[number],
      rationale: text(item.rationale, `catalogDecisions[${index}].rationale`, 750),
    };
  });
  if (!Array.isArray(input.supportingDesign) || input.supportingDesign.length > 12) {
    throw new Error("DesignDirectorPlan supportingDesign must contain at most 12 entries");
  }
  const supportingDesign = input.supportingDesign.map((entry, index) => {
    const item = record(entry, `supportingDesign[${index}]`);
    exactKeys(item, `supportingDesign[${index}]`, [
      "item", "placementIntent", "designPurpose",
    ]);
    return {
      item: text(item.item, `supportingDesign[${index}].item`, 300),
      placementIntent: text(
        item.placementIntent,
        `supportingDesign[${index}].placementIntent`,
        500,
      ),
      designPurpose: text(
        item.designPurpose,
        `supportingDesign[${index}].designPurpose`,
        500,
      ),
    };
  });
  if (!Array.isArray(input.exactExistingObjectsToKeep) ||
    input.exactExistingObjectsToKeep.length > 12) {
    throw new Error("DesignDirectorPlan exactExistingObjectsToKeep must be an array");
  }
  let exactExistingObjectsToKeep = input.exactExistingObjectsToKeep.map((entry, index) => {
    const item = record(entry, `exactExistingObjectsToKeep[${index}]`);
    exactKeys(item, `exactExistingObjectsToKeep[${index}]`, ["object", "reason"]);
    return {
      object: text(item.object, `exactExistingObjectsToKeep[${index}].object`, 300),
      reason: text(item.reason, `exactExistingObjectsToKeep[${index}].reason`, 750),
    };
  });
  if (identityConstraints.exactExistingObjectLabels) {
    const allowedLabels = new Set(
      [...identityConstraints.exactExistingObjectLabels].map((label) => label.trim()),
    );
    const unsupported = exactExistingObjectsToKeep.find((item) =>
      !allowedLabels.has(item.object));
    if (unsupported) {
      throw new Error(
        `DesignDirectorPlan exact-preserve object "${unsupported.object}" is not an authoritative source label`,
      );
    }
  }
  if (identityConstraints.deduplicateExactExistingObjects) {
    if (!identityConstraints.exactExistingObjectLabels) {
      throw new Error("DesignDirectorPlan preservation normalization requires authoritative source labels");
    }
    // Validate every entry above before treating preservation as a set. Keep the
    // first valid reason; never normalize catalog identities or design actions.
    const seen = new Set<string>();
    exactExistingObjectsToKeep = exactExistingObjectsToKeep.filter((item) => {
      const key = item.object.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  if (!Array.isArray(input.designMoves) ||
    input.designMoves.length < 1 ||
    input.designMoves.length > 12) {
    throw new Error("DesignDirectorPlan designMoves must contain 1 to 12 entries");
  }
  const designMoves = input.designMoves.map((entry, index) => {
    const move = record(entry, `designMoves[${index}]`);
    exactKeys(move, `designMoves[${index}]`, ["instruction", "priority"]);
    const priority = text(move.priority, `designMoves[${index}].priority`, 20);
    if (!DESIGN_DIRECTOR_MOVE_PRIORITIES.includes(
      priority as DesignDirectorMovePriority,
    )) {
      throw new Error(`DesignDirectorPlan designMoves[${index}].priority is invalid`);
    }
    return {
      instruction: text(move.instruction, `designMoves[${index}].instruction`, 1_500),
      priority: priority as DesignDirectorMovePriority,
    };
  });
  const assessment = record(input.wholeRoomAssessment, "wholeRoomAssessment");
  exactKeys(assessment, "wholeRoomAssessment", [
    "status", "rationale", "compositionAssessment",
  ]);
  const wholeRoomStatus = text(assessment.status, "wholeRoomAssessment.status", 30);
  if (!DESIGN_DIRECTOR_WHOLE_ROOM_STATUSES.includes(
    wholeRoomStatus as (typeof DESIGN_DIRECTOR_WHOLE_ROOM_STATUSES)[number],
  )) throw new Error("DesignDirectorPlan wholeRoomAssessment.status is invalid");
  const parsed: DesignDirectorPlan = {
    roomType: text(input.roomType, "roomType", 100),
    designIntent: text(input.designIntent, "designIntent", 1_500),
    functionalRequirements: textList(input.functionalRequirements, "functionalRequirements", 8),
    transformationLevel: transformationLevel as DesignDirectorTransformationLevel,
    catalogSelections,
    catalogDecisions,
    supportingDesign,
    exactExistingObjectsToKeep,
    redesignExisting: textList(input.redesignExisting, "redesignExisting", 12),
    designMoves,
    materialDirection: text(input.materialDirection, "materialDirection", 1_500),
    lightingDirection: text(input.lightingDirection, "lightingDirection", 1_500),
    stylingDirection: text(input.stylingDirection, "stylingDirection", 1_500),
    ...(input.negativeDirection === undefined || input.negativeDirection === null
      ? {}
      : { negativeDirection: text(input.negativeDirection, "negativeDirection", 1_500) }),
    wholeRoomAssessment: {
      status: wholeRoomStatus as (typeof DESIGN_DIRECTOR_WHOLE_ROOM_STATUSES)[number],
      rationale: text(assessment.rationale, "wholeRoomAssessment.rationale", 1_000),
      compositionAssessment: text(
        assessment.compositionAssessment,
        "wholeRoomAssessment.compositionAssessment",
        1_500,
      ),
    },
  };
  const eligible = new Set(eligibleCatalogIds);
  const selected = new Set<string>();
  for (const selection of parsed.catalogSelections) {
    if (!eligible.has(selection.productId)) {
      throw new Error(
        `DesignDirectorPlan selected ineligible catalog productId "${selection.productId}"`,
      );
    }
    if (selected.has(selection.productId)) {
      throw new Error(
        `DesignDirectorPlan selected catalog productId "${selection.productId}" more than once`,
      );
    }
    selected.add(selection.productId);
  }
  const decisions = new Map<string, "selected" | "rejected">();
  for (const item of parsed.catalogDecisions) {
    if (!eligible.has(item.productId)) {
      throw new Error(`DesignDirectorPlan decided on ineligible catalog productId "${item.productId}"`);
    }
    if (decisions.has(item.productId)) {
      throw new Error(`DesignDirectorPlan catalogDecisions contains productId "${item.productId}" more than once`);
    }
    decisions.set(item.productId, item.decision);
  }
  for (const productId of eligible) {
    if (!decisions.has(productId)) {
      throw new Error(`DesignDirectorPlan catalogDecisions is missing eligible productId "${productId}"`);
    }
  }
  for (const [productId, decision] of decisions) {
    if ((decision === "selected") !== selected.has(productId)) {
      throw new Error(`DesignDirectorPlan catalog decision for "${productId}" contradicts catalogSelections`);
    }
  }
  uniqueStrings(parsed.functionalRequirements, "functionalRequirements");
  uniqueStrings(parsed.exactExistingObjectsToKeep.map((item) => item.object), "exactExistingObjectsToKeep");
  uniqueStrings(parsed.redesignExisting, "redesignExisting");
  uniqueStrings(parsed.supportingDesign.map((item) => item.item), "supportingDesign");
  const redesigned = new Set(parsed.redesignExisting.map((item) => item.toLowerCase()));
  const contradiction = parsed.exactExistingObjectsToKeep.find((item) =>
    redesigned.has(item.object.toLowerCase()));
  if (contradiction) {
    throw new Error(
      `DesignDirectorPlan cannot both keep and redesign "${contradiction.object}"`,
    );
  }
  return parsed;
}

type JsonSchema = Record<string, unknown>;

const textSchema = (maxLength: number): JsonSchema => ({
  type: "string",
  minLength: 1,
  maxLength,
});

/**
 * Produces the provider response schema with the current eligible product IDs
 * embedded as the only valid catalog identities.
 */
export function buildDesignDirectorPlanJsonSchema(
  eligibleCatalogIds: Iterable<string>,
  identityConstraints: DesignDirectorPlanIdentityConstraints = {},
): JsonSchema {
  const eligible = [...new Set(eligibleCatalogIds)];
  const exactExistingObjectLabels = identityConstraints.exactExistingObjectLabels
    ? [...new Set(
      [...identityConstraints.exactExistingObjectLabels]
        .map((label) => label.trim())
        .filter(Boolean),
    )]
    : null;
  const catalogSelections: JsonSchema = {
    type: "array",
    maxItems: eligible.length === 0 ? 0 : 12,
    items: {
      type: "object",
      additionalProperties: false,
      required: ["productId", "role", "placementIntent", "designPurpose"],
      properties: {
        productId: eligible.length > 0
          ? { type: "string", enum: eligible }
          : textSchema(200),
        role: textSchema(200),
        placementIntent: textSchema(500),
        designPurpose: textSchema(500),
      },
    },
  };
  const catalogDecisions: JsonSchema = {
    type: "array",
    minItems: eligible.length,
    maxItems: eligible.length,
    items: {
      type: "object",
      additionalProperties: false,
      required: ["productId", "decision", "rationale"],
      properties: {
        productId: eligible.length > 0
          ? { type: "string", enum: eligible }
          : textSchema(200),
        decision: { type: "string", enum: [...DESIGN_DIRECTOR_CATALOG_DECISIONS] },
        rationale: textSchema(750),
      },
    },
  };
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "roomType",
      "designIntent",
      "functionalRequirements",
      "transformationLevel",
      "catalogSelections",
      "catalogDecisions",
      "supportingDesign",
      "exactExistingObjectsToKeep",
      "redesignExisting",
      "designMoves",
      "materialDirection",
      "lightingDirection",
      "stylingDirection",
      "negativeDirection",
      "wholeRoomAssessment",
    ],
    properties: {
      roomType: textSchema(100),
      designIntent: textSchema(1_500),
      functionalRequirements: {
        type: "array", maxItems: 8, items: textSchema(300),
      },
      transformationLevel: {
        type: "string", enum: [...DESIGN_DIRECTOR_TRANSFORMATION_LEVELS],
      },
      catalogSelections,
      catalogDecisions,
      supportingDesign: {
        type: "array",
        maxItems: 12,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["item", "placementIntent", "designPurpose"],
          properties: {
            item: textSchema(300),
            placementIntent: textSchema(500),
            designPurpose: textSchema(500),
          },
        },
      },
      exactExistingObjectsToKeep: {
        type: "array",
        maxItems: exactExistingObjectLabels === null
          ? 12
          : Math.min(12, exactExistingObjectLabels.length),
        items: {
          type: "object",
          additionalProperties: false,
          required: ["object", "reason"],
          properties: {
            object: exactExistingObjectLabels && exactExistingObjectLabels.length > 0
              ? { type: "string", enum: exactExistingObjectLabels }
              : textSchema(300),
            reason: textSchema(750),
          },
        },
      },
      redesignExisting: {
        type: "array", maxItems: 12, items: textSchema(300),
      },
      designMoves: {
        type: "array",
        minItems: 1,
        maxItems: 12,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["instruction", "priority"],
          properties: {
            instruction: textSchema(1_500),
            priority: {
              type: "string", enum: [...DESIGN_DIRECTOR_MOVE_PRIORITIES],
            },
          },
        },
      },
      materialDirection: textSchema(1_500),
      lightingDirection: textSchema(1_500),
      stylingDirection: textSchema(1_500),
      negativeDirection: {
        anyOf: [
          textSchema(1_500),
          { type: "null" },
        ],
      },
      wholeRoomAssessment: {
        type: "object",
        additionalProperties: false,
        required: ["status", "rationale", "compositionAssessment"],
        properties: {
          status: { type: "string", enum: [...DESIGN_DIRECTOR_WHOLE_ROOM_STATUSES] },
          rationale: textSchema(1_000),
          compositionAssessment: textSchema(1_500),
        },
      },
    },
  };
}