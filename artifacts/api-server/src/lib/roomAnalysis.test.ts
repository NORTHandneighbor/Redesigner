import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  analyzeSourceRoom,
  clearRoomAnalysisCache,
  describeRoomAnalysis,
  getRoomAnalysisFailure,
  parseRoomAnalysisResponse,
  ROOM_ANALYSIS_JSON_SCHEMA,
  validateRoomAnalysis,
  type RoomAnalysis,
} from "./roomAnalysis.js";

const analysis: RoomAnalysis = {
  version: 1,
  observedRoomType: "living room",
  shape: "rectangular",
  proportions: "balanced",
  estimatedFloorAreaSqFt: 168,
  estimatedCeilingHeightFt: 8.5,
  confidence: "medium",
  fixedElements: {
    flooring: {
      material: "white oak",
      tone: "warm",
      value: "light",
      description: "light white-oak planks with warm grain",
    },
    wallFinish: {
      color: "soft ivory",
      value: "light",
      undertone: "warm",
    },
    trimAndMillwork: "simple white painted baseboards",
    builtIns: ["low cabinet on the back wall"],
    permanentFeatures: ["radiator below the left window"],
  },
  naturalLight: {
    direction: "left window wall",
    strength: "bright",
    quality: "neutral",
  },
  openings: {
    windows: [{ wallId: "left-wall", normalizedX: 0.2, normalizedWidth: 0.35 }],
    doors: [{ wallId: "right-wall", normalizedX: 0.7, normalizedWidth: 0.2, swingsInto: true }],
  },
  focalWall: {
    wallId: "back-wall",
    rationale: "It is the uninterrupted wall opposite the entry.",
  },
  circulationPaths: ["keep a clear route from the right-wall door to the left window"],
  existingFurnishings: ["sofa", "coffee table"],
  observedObjects: [],
  functionCriticalItems: [],
  constraints: ["radiator below the left window"],
  capacity: {
    recommendedPieceCount: { min: 4, max: 6 },
    rationale: "The balanced room supports one seating group with restrained accents.",
  },
};

function assertStrictSchemaContract(schema: unknown, path = "roomAnalysis"): void {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return;
  const node = schema as Record<string, unknown>;
  const type = node.type;
  const types = Array.isArray(type) ? type : [type];
  if (types.includes("object")) {
    const properties = node.properties && typeof node.properties === "object"
      ? Object.keys(node.properties as Record<string, unknown>).sort()
      : [];
    const required = Array.isArray(node.required)
      ? node.required.map(String).sort()
      : [];
    expect(required, `${path}: required keys must exactly match property keys`)
      .toEqual(properties);
    expect(node.additionalProperties, `${path}: additionalProperties`).toBe(false);
    for (const [key, child] of Object.entries(
      node.properties as Record<string, unknown>,
    )) {
      assertStrictSchemaContract(child, `${path}.${key}`);
    }
  }
  if (types.includes("array")) {
    expect(node.items, `${path}: arrays must declare items`).toBeDefined();
    assertStrictSchemaContract(node.items, `${path}.items`);
  }
}

const log = () => ({ info: vi.fn() });

describe("roomAnalysis", () => {
  beforeEach(() => {
    clearRoomAnalysisCache();
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    clearRoomAnalysisCache();
  });

  it("strictly validates the complete Stage 1 schema", () => {
    expect(validateRoomAnalysis(analysis)).toEqual(analysis);
    expect(() => validateRoomAnalysis({
      ...analysis,
      capacity: {
        ...analysis.capacity,
        recommendedPieceCount: { min: 8, max: 3 },
      },
    })).toThrow(/piece count/i);
  });

  it("accepts schema-valid normalized openings without imposing an unstated combined bound", () => {
    expect(validateRoomAnalysis({
      ...analysis,
      openings: {
        ...analysis.openings,
        windows: [{
          wallId: "right-wall",
          normalizedX: 0.85,
          normalizedWidth: 0.3,
        }],
      },
    }).openings.windows[0]).toEqual({
      wallId: "right-wall",
      normalizedX: 0.85,
      normalizedWidth: 0.3,
    });
  });

  it("recursively satisfies the strict structured-output schema contract", () => {
    assertStrictSchemaContract(ROOM_ANALYSIS_JSON_SCHEMA);
  });

  it.each([
    ["near the left wall", true],
    ["near the left wall", false],
    [null, null],
  ] as const)(
    "preserves nullable observed-object fields: location=%s critical=%s",
    (approximateLocation, functionCritical) => {
      const value = {
        ...analysis,
        observedObjects: [{
          canonicalType: "sofa",
          displayLabel: "Sectional sofa",
          fixed: false,
          approximateLocation,
          visuallyObserved: true,
          confidence: "high",
          functionCritical,
        }],
      };
      expect(validateRoomAnalysis(value).observedObjects?.[0]).toMatchObject({
        approximateLocation,
        functionCritical,
      });
    },
  );

  it("parses valid JSON, including a fenced provider response", () => {
    expect(parseRoomAnalysisResponse(`\`\`\`json\n${JSON.stringify(analysis)}\n\`\`\``)).toEqual(analysis);
  });

  it("conservatively derives office function-critical items for legacy v1 rows", () => {
    const legacy = {
      ...analysis,
      observedRoomType: "home office",
      existingFurnishings: ["standing desk", "27-inch monitor", "side table", "task chair"],
    } as Record<string, unknown>;
    delete legacy.functionCriticalItems;
    delete legacy.observedObjects;
    expect(validateRoomAnalysis(legacy).functionCriticalItems).toEqual([
      "standing desk", "27-inch monitor", "task chair",
    ]);
  });

  it("rejects the canned Meta AI response", () => {
    expect(() => parseRoomAnalysisResponse("My name is Meta AI. How can I help?"))
      .toThrow(/canned identity/i);
  });

  it("uses the managed vision result and caches it per storage key", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-token");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-token");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://ai.example.test/v1");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(analysis) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const logger = log();

    const first = await analyzeSourceRoom(
      "https://storage.example.test/source.jpg",
      "/objects/uploads/source-1",
      "bedroom",
      logger,
    );
    const second = await analyzeSourceRoom(
      "https://storage.example.test/another-signed-url.jpg",
      "/objects/uploads/source-1",
      "bedroom",
      logger,
    );

    expect(first).toEqual(analysis);
    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request.messages[0].content).toContain("recommendedPieceCount");
    expect(String(fetchMock.mock.calls[0][0])).toContain("ai.example.test");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ roomAnalysis: analysis }),
      "Completed source room analysis",
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ selectedRoomType: "bedroom", observedRoomType: "living room" }),
      "Selected room type differs from observed source room type",
    );
  });

  it("uses strict JSON Schema with the Replit-managed vision fallback", async () => {
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-token");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://ai.example.test/v1");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(analysis) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    expect(await analyzeSourceRoom(
      "https://storage.example.test/source.jpg",
      "/objects/uploads/source-2",
      "living-room",
      log(),
    )).toEqual(analysis);
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request.response_format).toMatchObject({
      type: "json_schema",
      json_schema: { name: "room_analysis", strict: true },
    });
    expect(request.response_format.json_schema.schema.properties.fixedElements.required)
      .toEqual(expect.arrayContaining(["flooring", "wallFinish", "permanentFeatures"]));
    expect(request.response_format.json_schema.schema.required)
      .toContain("observedObjects");
  });

  it("fails soft and caches null when neither provider can analyze the room", async () => {
    const logger = log();
    const first = await analyzeSourceRoom(
      "https://storage.example.test/source.jpg",
      "/objects/uploads/source-3",
      "living-room",
      logger,
    );
    const second = await analyzeSourceRoom(
      "https://storage.example.test/source.jpg",
      "/objects/uploads/source-3",
      "living-room",
      logger,
    );

    expect(first).toBeNull();
    expect(second).toBeNull();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ managedVisionConfigured: false }),
      "Room analysis stopped: no vision-capable provider accepted the photo",
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ sourceStorageKey: "/objects/uploads/source-3" }),
      "Room analysis unavailable; continuing with the existing redesign fallback",
    );
  });

  it("returns null rather than throwing when both configured providers fail", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-token");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-token");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://ai.example.test/v1");
    const fetchMock = vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const pending = analyzeSourceRoom(
      "https://storage.example.test/source.jpg",
      "/objects/uploads/source-both-fail",
      "living-room",
      log(),
    );
    await expect(pending).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("ai.example.test");
    expect(getRoomAnalysisFailure("/objects/uploads/source-both-fail"))
      .toEqual(expect.objectContaining({
        stage: "room_analysis",
        provider: "openai/gpt-5.4-mini",
        httpStatus: 503,
        providerMessage: "unavailable",
      }));
  });

  it("describes fixed finishes, constraints, and restrained capacity for prompt assembly", () => {
    const prompt = describeRoomAnalysis(analysis);
    expect(prompt).toMatch(/white-oak planks/i);
    expect(prompt).toMatch(/soft ivory/i);
    expect(prompt).toMatch(/radiator/i);
    expect(prompt).toMatch(/4-6 movable pieces/i);
    expect(prompt).toMatch(/not authoritative/i);
  });
});