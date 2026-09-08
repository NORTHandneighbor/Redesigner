export const DESIGN_DIRECTOR_TRANSFORMATION_LEVELS = [
  "light",
  "moderate",
  "substantial",
] as const;

export const DESIGN_DIRECTOR_MOVE_PRIORITIES = [
  "primary",
  "supporting",
] as const;

export type DesignDirectorTransformationLevel =
  (typeof DESIGN_DIRECTOR_TRANSFORMATION_LEVELS)[number];
export type DesignDirectorMovePriority =
  (typeof DESIGN_DIRECTOR_MOVE_PRIORITIES)[number];

export interface DesignDirectorPlan {
  roomType: string;
  designIntent: string;
  functionalPriorities: string[];
  transformationLevel: DesignDirectorTransformationLevel;
  catalogSelections: Array<{
    productId: string;
    role: string;
    placementIntent: string;
    designPurpose: string;
  }>;
  preserveExisting: string[];
  redesignExisting: string[];
  designMoves: Array<{
    instruction: string;
    priority: DesignDirectorMovePriority;
  }>;
  materialDirection: string;
  lightingDirection: string;
  stylingDirection: string;
  negativeDirection?: string;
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
): DesignDirectorPlan {
  const input = record(value, "root");
  exactKeys(input, "root", [
    "roomType",
    "designIntent",
    "functionalPriorities",
    "transformationLevel",
    "catalogSelections",
    "preserveExisting",
    "redesignExisting",
    "designMoves",
    "materialDirection",
    "lightingDirection",
    "stylingDirection",
    "negativeDirection",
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
  const parsed: DesignDirectorPlan = {
    roomType: text(input.roomType, "roomType", 100),
    designIntent: text(input.designIntent, "designIntent", 1_500),
    functionalPriorities: textList(input.functionalPriorities, "functionalPriorities", 8),
    transformationLevel: transformationLevel as DesignDirectorTransformationLevel,
    catalogSelections,
    preserveExisting: textList(input.preserveExisting, "preserveExisting", 12),
    redesignExisting: textList(input.redesignExisting, "redesignExisting", 12),
    designMoves,
    materialDirection: text(input.materialDirection, "materialDirection", 1_500),
    lightingDirection: text(input.lightingDirection, "lightingDirection", 1_500),
    stylingDirection: text(input.stylingDirection, "stylingDirection", 1_500),
    ...(input.negativeDirection === undefined || input.negativeDirection === null
      ? {}
      : { negativeDirection: text(input.negativeDirection, "negativeDirection", 1_500) }),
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
  uniqueStrings(parsed.functionalPriorities, "functionalPriorities");
  uniqueStrings(parsed.preserveExisting, "preserveExisting");
  uniqueStrings(parsed.redesignExisting, "redesignExisting");
  const redesigned = new Set(parsed.redesignExisting.map((item) => item.toLowerCase()));
  const contradiction = parsed.preserveExisting.find((item) =>
    redesigned.has(item.toLowerCase()));
  if (contradiction) {
    throw new Error(
      `DesignDirectorPlan cannot both preserve and redesign "${contradiction}"`,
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
): JsonSchema {
  const eligible = [...new Set(eligibleCatalogIds)];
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
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "roomType",
      "designIntent",
      "functionalPriorities",
      "transformationLevel",
      "catalogSelections",
      "preserveExisting",
      "redesignExisting",
      "designMoves",
      "materialDirection",
      "lightingDirection",
      "stylingDirection",
      "negativeDirection",
    ],
    properties: {
      roomType: textSchema(100),
      designIntent: textSchema(1_500),
      functionalPriorities: {
        type: "array", maxItems: 8, items: textSchema(300),
      },
      transformationLevel: {
        type: "string", enum: [...DESIGN_DIRECTOR_TRANSFORMATION_LEVELS],
      },
      catalogSelections,
      preserveExisting: {
        type: "array", maxItems: 12, items: textSchema(300),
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
    },
  };
}