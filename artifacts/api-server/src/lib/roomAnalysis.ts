import type { PipelineLogger } from "./interiorRestyle.js";
import type { ScoutPredictionContext } from "./scoutPrediction.js";
import { PHOTO_ROOM_OBSERVATIONS_SCHEMA, PHOTO_WALL_REFERENCE_RULE, PHOTO_OBSERVATION_EVIDENCE_RULE,
  CUSTOMER_PHOTO_POLICY, RoomAnalysisWallReferenceError, RoomAnalysisObservationEvidenceError, validatePhotoObservations,
  type RoomPhotoObservations, type PhotoRoomAnalysis } from "./roomAnalysisPhoto.js";

const CACHE_LIMIT = 256;

export interface RoomAnalysis {
  version: 1;
  observedRoomType: string;
  shape: "rectangular" | "l-shaped" | "irregular" | "open-plan";
  proportions: "narrow" | "balanced" | "wide";
  estimatedFloorAreaSqFt: number;
  estimatedCeilingHeightFt: number;
  confidence: "low" | "medium" | "high";
  fixedElements: {
    flooring: {
      material: string;
      tone: "warm" | "neutral" | "cool";
      value: "light" | "mid" | "dark";
      description: string;
    };
    wallFinish: {
      color: string;
      value: "light" | "mid" | "dark";
      undertone: "warm" | "neutral" | "cool";
    };
    trimAndMillwork: string;
    builtIns: string[];
    permanentFeatures: string[];
  };
  naturalLight: {
    direction: string;
    strength: "dim" | "moderate" | "bright";
    quality: "warm" | "neutral" | "cool";
  };
  openings: {
    windows: Array<{
      wallId: string;
      normalizedX: number;
      normalizedWidth: number;
    }>;
    doors: Array<{
      wallId: string;
      normalizedX: number;
      normalizedWidth: number;
      swingsInto: boolean;
    }>;
  };
  focalWall: { wallId: string; rationale: string };
  circulationPaths: string[];
  existingFurnishings: string[];
  /** Optional structured visual evidence; omitted by legacy persisted analyses. */
  observedObjects?: ObservedRoomObject[];
  /** Existing movable items whose removal would destroy the observed room use. */
  functionCriticalItems?: string[];
  constraints: string[];
  capacity: {
    recommendedPieceCount: { min: number; max: number };
    rationale: string;
  };
}

export interface ObservedRoomObject {
  canonicalType: string;
  displayLabel: string;
  fixed: boolean;
  approximateLocation?: string | null;
  visuallyObserved: boolean;
  confidence: "low" | "medium" | "high";
  functionCritical?: boolean | null;
}

export interface RoomAnalysisFailureDiagnostic {
  stage: "room_analysis";
  provider: string;
  httpStatus: number | null;
  providerErrorCode: string | null;
  providerErrorType: string | null;
  providerMessage: string;
  offendingField?: string;
  offendingWallId?: string;
  offendingObservationPath?: string;
  offendingProvenance?: string;
  offendingConfidence?: string;
}

export class RoomAnalysisUnavailableError extends Error {
  constructor(readonly diagnostic: RoomAnalysisFailureDiagnostic) {
    super("Design Director V2 requires structured room analysis");
    this.name = "RoomAnalysisUnavailableError";
  }
}

export const ROOM_ANALYSIS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "version", "observedRoomType", "shape", "proportions",
    "estimatedFloorAreaSqFt", "estimatedCeilingHeightFt", "confidence",
    "fixedElements", "naturalLight", "openings", "focalWall",
    "circulationPaths", "existingFurnishings", "observedObjects", "functionCriticalItems", "constraints", "capacity",
  ],
  properties: {
    version: { type: "integer", enum: [1] },
    observedRoomType: { type: "string" },
    shape: { type: "string", enum: ["rectangular", "l-shaped", "irregular", "open-plan"] },
    proportions: { type: "string", enum: ["narrow", "balanced", "wide"] },
    estimatedFloorAreaSqFt: { type: "number", exclusiveMinimum: 0 },
    estimatedCeilingHeightFt: { type: "number", exclusiveMinimum: 0 },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    fixedElements: {
      type: "object",
      additionalProperties: false,
      required: ["flooring", "wallFinish", "trimAndMillwork", "builtIns", "permanentFeatures"],
      properties: {
        flooring: {
          type: "object",
          additionalProperties: false,
          required: ["material", "tone", "value", "description"],
          properties: {
            material: { type: "string" },
            tone: { type: "string", enum: ["warm", "neutral", "cool"] },
            value: { type: "string", enum: ["light", "mid", "dark"] },
            description: { type: "string" },
          },
        },
        wallFinish: {
          type: "object",
          additionalProperties: false,
          required: ["color", "value", "undertone"],
          properties: {
            color: { type: "string" },
            value: { type: "string", enum: ["light", "mid", "dark"] },
            undertone: { type: "string", enum: ["warm", "neutral", "cool"] },
          },
        },
        trimAndMillwork: { type: "string" },
        builtIns: { type: "array", items: { type: "string" } },
        permanentFeatures: { type: "array", items: { type: "string" } },
      },
    },
    naturalLight: {
      type: "object",
      additionalProperties: false,
      required: ["direction", "strength", "quality"],
      properties: {
        direction: { type: "string" },
        strength: { type: "string", enum: ["dim", "moderate", "bright"] },
        quality: { type: "string", enum: ["warm", "neutral", "cool"] },
      },
    },
    openings: {
      type: "object",
      additionalProperties: false,
      required: ["windows", "doors"],
      properties: {
        windows: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["wallId", "normalizedX", "normalizedWidth"],
            properties: {
              wallId: { type: "string" },
              normalizedX: { type: "number", minimum: 0, maximum: 1 },
              normalizedWidth: { type: "number", exclusiveMinimum: 0, maximum: 1 },
            },
          },
        },
        doors: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["wallId", "normalizedX", "normalizedWidth", "swingsInto"],
            properties: {
              wallId: { type: "string" },
              normalizedX: { type: "number", minimum: 0, maximum: 1 },
              normalizedWidth: { type: "number", exclusiveMinimum: 0, maximum: 1 },
              swingsInto: { type: "boolean" },
            },
          },
        },
      },
    },
    focalWall: {
      type: "object",
      additionalProperties: false,
      required: ["wallId", "rationale"],
      properties: {
        wallId: { type: "string" },
        rationale: { type: "string" },
      },
    },
    circulationPaths: { type: "array", items: { type: "string" } },
    existingFurnishings: { type: "array", items: { type: "string" } },
    observedObjects: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "canonicalType", "displayLabel", "fixed", "approximateLocation",
          "visuallyObserved", "confidence", "functionCritical",
        ],
        properties: {
          canonicalType: { type: "string" },
          displayLabel: { type: "string" },
          fixed: { type: "boolean" },
          approximateLocation: { type: ["string", "null"] },
          visuallyObserved: { type: "boolean" },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
          functionCritical: { type: ["boolean", "null"] },
        },
      },
    },
    functionCriticalItems: { type: "array", items: { type: "string" } },
    constraints: { type: "array", items: { type: "string" } },
    capacity: {
      type: "object",
      additionalProperties: false,
      required: ["recommendedPieceCount", "rationale"],
      properties: {
        recommendedPieceCount: {
          type: "object",
          additionalProperties: false,
          required: ["min", "max"],
          properties: {
            min: { type: "integer", minimum: 0, maximum: 24 },
            max: { type: "integer", minimum: 0, maximum: 24 },
          },
        },
        rationale: { type: "string" },
      },
    },
  },
} as const;

const analysisCache = new Map<string, Promise<RoomAnalysis | null>>();
const analysisFailureCache = new Map<string, RoomAnalysisFailureDiagnostic>();

export function getRoomAnalysisFailure(
  sourceStorageKey: string,
): RoomAnalysisFailureDiagnostic | undefined {
  return analysisFailureCache.get(sourceStorageKey);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Room analysis ${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Room analysis ${field} must be a non-empty string`);
  }
  return value.trim().slice(0, 500);
}

function oneOf<T extends string>(value: unknown, values: readonly T[], field: string): T {
  if (typeof value !== "string" || !values.includes(value as T)) {
    throw new Error(`Room analysis ${field} is invalid`);
  }
  return value as T;
}

function positiveNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`Room analysis ${field} must be a positive number`);
  }
  return value;
}

function strings(value: unknown, field: string, max = 20): string[] {
  if (!Array.isArray(value)) throw new Error(`Room analysis ${field} must be an array`);
  return value.slice(0, max).map((item, index) => text(item, `${field}[${index}]`));
}

/** Conservative compatibility fallback for persisted v1 analyses created before this field existed. */
export function deriveFunctionCriticalItems(observedRoomType: string, existingFurnishings: string[]): string[] {
  if (!/home[\s-]?office|office|study|workspace/i.test(observedRoomType)) return [];
  return existingFurnishings.filter((item) => /\b(desk|work\s*surface|workstation|monitor|computer|task\s*chair)\b/i.test(item));
}

function normalizedOpening(
  value: unknown,
  field: string,
  door: boolean,
): { wallId: string; normalizedX: number; normalizedWidth: number; swingsInto?: boolean } {
  const item = record(value, field);
  const normalizedX = positiveNumberOrZero(item.normalizedX, `${field}.normalizedX`);
  const normalizedWidth = positiveNumber(item.normalizedWidth, `${field}.normalizedWidth`);
  if (normalizedX > 1 || normalizedWidth > 1) {
    throw new Error(`Room analysis ${field} is outside normalized bounds`);
  }
  return {
    wallId: text(item.wallId, `${field}.wallId`),
    normalizedX,
    normalizedWidth,
    ...(door
      ? {
          swingsInto:
            typeof item.swingsInto === "boolean"
              ? item.swingsInto
              : (() => { throw new Error(`Room analysis ${field}.swingsInto must be boolean`); })(),
        }
      : {}),
  };
}

function positiveNumberOrZero(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Room analysis ${field} must be a non-negative number`);
  }
  return value;
}

export function validateRoomAnalysis(value: unknown): RoomAnalysis {
  const root = record(value, "root");
  if (root.version !== 1) throw new Error("Room analysis version must be 1");
  const fixed = record(root.fixedElements, "fixedElements");
  const flooring = record(fixed.flooring, "fixedElements.flooring");
  const wall = record(fixed.wallFinish, "fixedElements.wallFinish");
  const light = record(root.naturalLight, "naturalLight");
  const openings = record(root.openings, "openings");
  const focal = record(root.focalWall, "focalWall");
  const capacity = record(root.capacity, "capacity");
  const count = record(capacity.recommendedPieceCount, "capacity.recommendedPieceCount");
  const min = positiveNumberOrZero(count.min, "capacity.recommendedPieceCount.min");
  const max = positiveNumberOrZero(count.max, "capacity.recommendedPieceCount.max");
  if (!Number.isInteger(min) || !Number.isInteger(max) || min > max || max > 24) {
    throw new Error("Room analysis recommended piece count is invalid");
  }
  if (!Array.isArray(openings.windows) || !Array.isArray(openings.doors)) {
    throw new Error("Room analysis openings must contain arrays");
  }
  const observedRoomType = text(root.observedRoomType, "observedRoomType");
  const existingFurnishings = strings(root.existingFurnishings, "existingFurnishings");
  const observedObjects = root.observedObjects === undefined
    ? undefined
    : (() => {
      if (!Array.isArray(root.observedObjects)) throw new Error("Room analysis observedObjects must be an array");
      return root.observedObjects.map((item, index) => {
        const object = record(item, `observedObjects[${index}]`);
        return {
          canonicalType: text(object.canonicalType, `observedObjects[${index}].canonicalType`),
          displayLabel: text(object.displayLabel, `observedObjects[${index}].displayLabel`),
          fixed: typeof object.fixed === "boolean"
            ? object.fixed
            : (() => { throw new Error(`Room analysis observedObjects[${index}].fixed must be boolean`); })(),
          ...(object.approximateLocation === undefined ? {} : {
            approximateLocation: object.approximateLocation === null
              ? null
              : text(object.approximateLocation, `observedObjects[${index}].approximateLocation`),
          }),
          visuallyObserved: typeof object.visuallyObserved === "boolean"
            ? object.visuallyObserved
            : (() => { throw new Error(`Room analysis observedObjects[${index}].visuallyObserved must be boolean`); })(),
          confidence: oneOf(object.confidence, ["low", "medium", "high"], `observedObjects[${index}].confidence`),
          ...(object.functionCritical === undefined ? {} : {
            functionCritical: object.functionCritical === null
              ? null
              : typeof object.functionCritical === "boolean"
                ? object.functionCritical
                : (() => { throw new Error(`Room analysis observedObjects[${index}].functionCritical must be boolean or null`); })(),
          }),
        };
      });
    })();
  return {
    version: 1,
    observedRoomType,
    shape: oneOf(root.shape, ["rectangular", "l-shaped", "irregular", "open-plan"], "shape"),
    proportions: oneOf(root.proportions, ["narrow", "balanced", "wide"], "proportions"),
    estimatedFloorAreaSqFt: positiveNumber(root.estimatedFloorAreaSqFt, "estimatedFloorAreaSqFt"),
    estimatedCeilingHeightFt: positiveNumber(root.estimatedCeilingHeightFt, "estimatedCeilingHeightFt"),
    confidence: oneOf(root.confidence, ["low", "medium", "high"], "confidence"),
    fixedElements: {
      flooring: {
        material: text(flooring.material, "fixedElements.flooring.material"),
        tone: oneOf(flooring.tone, ["warm", "neutral", "cool"], "fixedElements.flooring.tone"),
        value: oneOf(flooring.value, ["light", "mid", "dark"], "fixedElements.flooring.value"),
        description: text(flooring.description, "fixedElements.flooring.description"),
      },
      wallFinish: {
        color: text(wall.color, "fixedElements.wallFinish.color"),
        value: oneOf(wall.value, ["light", "mid", "dark"], "fixedElements.wallFinish.value"),
        undertone: oneOf(wall.undertone, ["warm", "neutral", "cool"], "fixedElements.wallFinish.undertone"),
      },
      trimAndMillwork: text(fixed.trimAndMillwork, "fixedElements.trimAndMillwork"),
      builtIns: strings(fixed.builtIns, "fixedElements.builtIns"),
      permanentFeatures: strings(fixed.permanentFeatures, "fixedElements.permanentFeatures"),
    },
    naturalLight: {
      direction: text(light.direction, "naturalLight.direction"),
      strength: oneOf(light.strength, ["dim", "moderate", "bright"], "naturalLight.strength"),
      quality: oneOf(light.quality, ["warm", "neutral", "cool"], "naturalLight.quality"),
    },
    openings: {
      windows: openings.windows.map((item, index) => {
        const parsed = normalizedOpening(item, `openings.windows[${index}]`, false);
        return {
          wallId: parsed.wallId,
          normalizedX: parsed.normalizedX,
          normalizedWidth: parsed.normalizedWidth,
        };
      }),
      doors: openings.doors.map((item, index) => {
        const parsed = normalizedOpening(item, `openings.doors[${index}]`, true);
        return {
          wallId: parsed.wallId,
          normalizedX: parsed.normalizedX,
          normalizedWidth: parsed.normalizedWidth,
          swingsInto: parsed.swingsInto!,
        };
      }),
    },
    focalWall: {
      wallId: text(focal.wallId, "focalWall.wallId"),
      rationale: text(focal.rationale, "focalWall.rationale"),
    },
    circulationPaths: strings(root.circulationPaths, "circulationPaths"),
    existingFurnishings,
    ...(observedObjects === undefined ? {} : { observedObjects }),
    functionCriticalItems: root.functionCriticalItems === undefined
      ? deriveFunctionCriticalItems(observedRoomType, existingFurnishings)
      : strings(root.functionCriticalItems, "functionCriticalItems"),
    constraints: strings(root.constraints, "constraints"),
    capacity: {
      recommendedPieceCount: { min, max },
      rationale: text(capacity.rationale, "capacity.rationale"),
    },
  };
}

export function parseRoomAnalysisResponse(raw: string): RoomAnalysis {
  const trimmed = raw.trim();
  if (/my name is meta ai/i.test(trimmed)) {
    throw new Error("Room analysis provider returned its canned identity response");
  }
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return validateRoomAnalysis(JSON.parse(withoutFence));
}

function joinedOutput(output: unknown): string {
  if (Array.isArray(output)) {
    return output.map((chunk) =>
      typeof chunk === "string"
        ? chunk
        : chunk && typeof chunk === "object" && typeof (chunk as { text?: unknown }).text === "string"
          ? String((chunk as { text: string }).text)
          : "",
    ).join("");
  }
  return typeof output === "string" ? output : "";
}

function sanitizedProviderText(value: unknown): string {
  const text = typeof value === "string" ? value : String(value ?? "");
  return text
    .replace(/https?:\/\/\S+/gi, "[url omitted]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [omitted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500) || "Room-analysis provider request failed";
}

function providerFailure(
  error: unknown,
  httpStatus: number | null = null,
): RoomAnalysisFailureDiagnostic {
  // Do not replace a provider/validation diagnostic with the wrapper's name
  // and a null status when it crosses another catch boundary.
  if (error instanceof RoomAnalysisProviderError) return error.diagnostic;
  const root = error && typeof error === "object" && "error" in error
    ? (error as { error?: unknown }).error
    : error;
  const record = root && typeof root === "object" ? root as Record<string, unknown> : {};
  return {
    stage: "room_analysis",
    provider: "openai/gpt-5.4-mini",
    httpStatus,
    providerErrorCode: typeof record.code === "string" ? record.code.slice(0, 100) : null,
    providerErrorType: typeof record.type === "string"
      ? record.type.slice(0, 100)
      : error instanceof Error ? error.name.slice(0, 100) : null,
    providerMessage: sanitizedProviderText(
      typeof record.message === "string" ? record.message
        : error instanceof Error ? error.message
          : error,
    ),
    ...(error instanceof RoomAnalysisWallReferenceError
      ? { offendingField: error.field, offendingWallId: error.wallId }
      : {}),
    ...(error instanceof RoomAnalysisObservationEvidenceError
      ? { offendingObservationPath: error.observationPath, offendingProvenance: error.provenance, offendingConfidence: error.confidence }
      : {}),
  };
}

class RoomAnalysisProviderError extends Error {
  constructor(readonly diagnostic: RoomAnalysisFailureDiagnostic) {
    super(diagnostic.providerMessage);
    this.name = "RoomAnalysisProviderError";
  }
}

function analysisPrompt(selectedRoomType: string): string {
  return (
    "You are a professional residential interior room analyst. Observe only what is supported by the source photograph. " +
    "Identify fixed architectural and finish conditions before any furniture or palette selection. Estimated dimensions " +
    "are visual estimates only and are never authoritative. Use stable wall IDs such as left-wall, right-wall, back-wall, " +
    "and opening-wall. Describe circulation and constraints conservatively. Recommend a restrained total movable-piece " +
    "capacity for the visible room rather than filling unseen space. functionCriticalItems are existing movable items whose removal " +
    "would destroy the stated room function (for example an office desk, monitor/computer, or task chair); list only observed items. " +
    "Populate observedObjects with canonical object types, display labels, fixed versus movable status, approximate location, " +
    "visuallyObserved, confidence, and functionCritical. Include visually plausible but uncertain objects with low confidence so downstream " +
    "validation can report uncertainty explicitly; omit only objects unsupported by the image. " +
    "Use empty arrays when nothing is visible. Never add " +
    "commentary, markdown, or fields outside the schema. Return strict JSON matching this JSON Schema exactly: " +
    JSON.stringify(ROOM_ANALYSIS_JSON_SCHEMA) +
    `. The user selected room type "${selectedRoomType}", but observedRoomType must report what the image actually shows.`
  );
}

async function analyzeOnce(
  sourceUrl: string,
  selectedRoomType: string,
  log: PipelineLogger,
  predictionContext?: ScoutPredictionContext,
  photoMode = false,
): Promise<RoomAnalysis | RoomPhotoObservations> {
  const token = process.env.REPLICATE_API_TOKEN;
  const managedToken = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const managedBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  const prompt = photoMode
    ? "Analyze only this exact uploaded room photograph. Separate visible observations, qualitative visual estimates and unknowns. " +
      "Never infer physical dimensions: all numeric room, wall, window and opening dimensions MUST be null. " +
      "Describe relative scale only in words. Unseen walls, hidden objects, depth, door swing or other unreliable details are unknown, never invented. " +
      "Record visible walls with stable ASCII IDs, openings, windows, permanent architecture, movable furniture and its approximate image-relative location, " +
      "Record every visible window with its wall and position. If no window is visible, return an empty windows array. Do not invent a window. If a window is uncertain, leave it out and say so in unknowns. " +
      "ceiling fixtures, likely focal area, traffic paths and usable furniture zones. Each observation ID must be globally unique. " +
      PHOTO_WALL_REFERENCE_RULE + " " +
      "Identify the existing functional furnishings separately: sofas/seating, rugs, curtains/window treatments, movable media/TV storage, tables and storage. " +
      "Record their functionalRole and existing footprint zoneId, or null if not reliably linked. " +
      "Usable furniture zones can be OCCUPIED replacement footprints: list the occupying object IDs in blockedBy; do not restrict zones to empty space. " +
      "A replacement can use the existing same-role footprint, but openings, permanent architecture and circulation stay protected. " +
      "Distinguish the seating zone from the focal wall. Evaluate a visible TV/media wall as a likely focal wall; seating alone does not establish one. " +
      "Keep built-in media/storage in permanentFeatures, not replaceable movable furniture. " +
      "Report ceiling geometry separately. Do not call a ceiling sloped or vaulted based on perspective, shadows or uncertain lines. " +
      "Only clear visible structural evidence supports sloped/vaulted, with visually-observed provenance and medium/high confidence; otherwise report shape unknown. " +
      "Zones must reference only observed obstructions; never use an absent obstruction ID. " +
      "Do not recommend moving architecture, fill unseen space or remove existing objects in this analysis. " +
      "Use empty arrays for categories not observed and list uncertainty in unknowns. " +
      PHOTO_OBSERVATION_EVIDENCE_RULE + " " +
      `The selected room type is ${JSON.stringify(selectedRoomType)}; report what is actually visible, not what was selected. ` +
      "Return strict JSON matching this schema: " + JSON.stringify(PHOTO_ROOM_OBSERVATIONS_SCHEMA)
    : analysisPrompt(selectedRoomType);
  let lastError: unknown = new Error("No room analysis provider is configured");

  if (token) {
    lastError = new Error(
      "Configured Scout deployment is text-only and cannot analyze the source image",
    );
    log.info(
      {
        redesignJobId: predictionContext?.store?.jobId ?? null,
        plannerStage: "room-analysis",
        model: "meta/llama-4-scout-instruct",
        fallbackReason: "text_only_model_cannot_analyze_image",
      },
      "Skipping redundant Scout room-analysis prediction",
    );
  }

  if (managedToken && managedBaseUrl) {
    log.info({
      replicateError: String(lastError),
      model: "gpt-5.4-mini",
      imageInput: sourceUrl.startsWith("data:") ? "inline-photo" : "remote-url",
    }, "Trying backup structured room-analysis vision provider");
    try {
      // GPT-5 vision models reject a non-default temperature, so this request
      // leaves temperature unset and lets the model use its supported default.
      const response = await fetch(`${managedBaseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${managedToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-5.4-mini",
          messages: [
            { role: "system", content: prompt },
            {
              role: "user",
              content: [
                { type: "text", text: "Analyze this exact source room and return the strict JSON object only." },
                { type: "image_url", image_url: { url: sourceUrl, detail: "high" } },
              ],
            },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: photoMode ? "room_photo_observations_v2" : "room_analysis",
              strict: true,
              schema: photoMode ? PHOTO_ROOM_OBSERVATIONS_SCHEMA : ROOM_ANALYSIS_JSON_SCHEMA,
            },
          },
          max_completion_tokens: photoMode ? 5000 : 3000,
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!response.ok) {
        log.info({
          httpStatus: response.status,
          model: "gpt-5.4-mini",
          providerMessage: (await response.clone().text()).slice(0, 300),
        }, "Room analysis vision provider returned an error");
      }
      const responseText = await response.text();
      const payload = (() => {
        try {
          return JSON.parse(responseText) as {
            choices?: Array<{ message?: { content?: unknown } }>;
            error?: unknown;
          };
        } catch {
          return undefined;
        }
      })();
      if (!response.ok) {
        throw new RoomAnalysisProviderError(providerFailure(
          payload ?? (responseText || `Backup room analysis unavailable (${response.status})`),
          response.status,
        ));
      }
      try {
        const raw = joinedOutput(payload?.choices?.[0]?.message?.content);
        return photoMode ? validatePhotoObservations(JSON.parse(raw)) : parseRoomAnalysisResponse(raw);
      } catch (error) {
        throw new RoomAnalysisProviderError(providerFailure(error, response.status));
      }
    } catch (error) {
      if (error instanceof RoomAnalysisProviderError) throw error;
      throw new RoomAnalysisProviderError(providerFailure(error));
    }
  }
  log.info({
    photoMode,
    replicateConfigured: Boolean(token),
    managedVisionConfigured: Boolean(managedToken && managedBaseUrl),
    missing: [
      ...(!managedToken ? ["AI_INTEGRATIONS_OPENAI_API_KEY"] : []),
      ...(!managedBaseUrl ? ["AI_INTEGRATIONS_OPENAI_BASE_URL"] : []),
    ],
  }, "Room analysis stopped: no vision-capable provider accepted the photo");
  throw lastError;
}

function roomSlug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

async function uncachedAnalysis(
  sourceUrl: string,
  sourceStorageKey: string,
  selectedRoomType: string,
  log: PipelineLogger,
  predictionContext?: ScoutPredictionContext,
): Promise<RoomAnalysis | null> {
  try {
    const analysis = await analyzeOnce(sourceUrl, selectedRoomType, log, predictionContext) as RoomAnalysis;
    const selected = roomSlug(selectedRoomType);
    const observed = roomSlug(analysis.observedRoomType);
    log.info(
      { sourceStorageKey, selectedRoomType, roomAnalysis: analysis },
      "Completed source room analysis",
    );
    if (selected && observed && selected !== observed) {
      log.info(
        { sourceStorageKey, selectedRoomType, observedRoomType: analysis.observedRoomType },
        "Selected room type differs from observed source room type",
      );
    }
    return analysis;
  } catch (error) {
    const diagnostic = error instanceof RoomAnalysisProviderError
      ? error.diagnostic
      : providerFailure(error);
    analysisFailureCache.set(sourceStorageKey, diagnostic);
    log.info(
      { sourceStorageKey, selectedRoomType, roomAnalysisFailure: diagnostic },
      "Room analysis unavailable; continuing with the existing redesign fallback",
    );
    return null;
  }
}

/**
 * Analyze a source image once per storage key. Failures are cached too so a
 * regenerate never repeats a paid call merely because both providers failed.
 */
export interface PhotoAnalysisOptions { schemaVersion: 2; sourceSha256: string; retryFailed?: boolean }
const photoAnalysisCache = new Map<string, Promise<PhotoRoomAnalysis | null>>();
const photoAnalysisFailures = new Set<string>();
export function analyzeSourceRoom(
  sourceUrl: string, sourceStorageKey: string, selectedRoomType: string, log: PipelineLogger,
  predictionContext: ScoutPredictionContext | undefined, options: PhotoAnalysisOptions,
): Promise<PhotoRoomAnalysis | null>;
export function analyzeSourceRoom(
  sourceUrl: string, sourceStorageKey: string, selectedRoomType: string, log: PipelineLogger,
  predictionContext?: ScoutPredictionContext,
): Promise<RoomAnalysis | null>;
export function analyzeSourceRoom(
  sourceUrl: string,
  sourceStorageKey: string,
  selectedRoomType: string,
  log: PipelineLogger,
  predictionContext?: ScoutPredictionContext,
  options?: PhotoAnalysisOptions,
): Promise<RoomAnalysis | PhotoRoomAnalysis | null> {
  if (options) {
    const key = `photo-v2:${CUSTOMER_PHOTO_POLICY}:gpt-5.4-mini:${options.sourceSha256}:${selectedRoomType}`;
    if (options.retryFailed && photoAnalysisFailures.has(key)) {
      photoAnalysisCache.delete(key); photoAnalysisFailures.delete(key);
    }
    const cached = photoAnalysisCache.get(key);
    if (cached) return cached;
    const pending: Promise<PhotoRoomAnalysis | null> = (async () => {
      try {
        if (!/^[a-f0-9]{64}$/.test(options.sourceSha256)) throw new Error("Invalid analysis source fingerprint");
        const observations = await analyzeOnce(sourceUrl, selectedRoomType, log, predictionContext, true) as RoomPhotoObservations;
        return { version: 2 as const, sourceSha256: options.sourceSha256, analyzedAt: new Date().toISOString(),
          provider: "managed-openai:gpt-5.4-mini", policy: CUSTOMER_PHOTO_POLICY, observations };
      } catch (error) {
        photoAnalysisFailures.add(key);
        log.info({ err: providerFailure(error), sourceSha256: options.sourceSha256, step: "room-analysis" },
          "Customer room photo analysis failed");
        return null;
      }
    })();
    photoAnalysisCache.set(key, pending);
    while (photoAnalysisCache.size > CACHE_LIMIT) {
      const oldest = photoAnalysisCache.keys().next().value!;
      photoAnalysisCache.delete(oldest); photoAnalysisFailures.delete(oldest);
    }
    return pending;
  }
  const cached = analysisCache.get(sourceStorageKey);
  if (cached) return cached;
  const pending = uncachedAnalysis(sourceUrl, sourceStorageKey, selectedRoomType, log, predictionContext);
  analysisCache.set(sourceStorageKey, pending);
  while (analysisCache.size > CACHE_LIMIT) {
    const oldest = analysisCache.keys().next().value as string | undefined;
    if (!oldest) break;
    analysisCache.delete(oldest);
  }
  return pending;
}

export function describeRoomAnalysis(analysis: RoomAnalysis): string {
  const count = analysis.capacity.recommendedPieceCount;
  return (
    `SOURCE ROOM ANALYSIS (visual estimate, not authoritative): observed ${analysis.observedRoomType}; ` +
    `${analysis.shape}, ${analysis.proportions}, about ${analysis.estimatedFloorAreaSqFt} sq ft with an estimated ` +
    `${analysis.estimatedCeilingHeightFt} ft ceiling (${analysis.confidence} confidence). Fixed flooring: ` +
    `${analysis.fixedElements.flooring.description} (${analysis.fixedElements.flooring.tone}, ` +
    `${analysis.fixedElements.flooring.value}). Existing walls: ${analysis.fixedElements.wallFinish.color}, ` +
    `${analysis.fixedElements.wallFinish.value} value with ${analysis.fixedElements.wallFinish.undertone} undertone. ` +
    `Trim and millwork: ${analysis.fixedElements.trimAndMillwork}. Natural light: ${analysis.naturalLight.strength}, ` +
    `${analysis.naturalLight.quality}, from ${analysis.naturalLight.direction}. Preserve focal wall ` +
    `${analysis.focalWall.wallId}: ${analysis.focalWall.rationale}. Preserve built-ins and permanent features: ` +
    `${[...analysis.fixedElements.builtIns, ...analysis.fixedElements.permanentFeatures].join(", ") || "none observed"}. ` +
    `Constraints: ${analysis.constraints.join("; ") || "none observed"}. Keep circulation: ` +
    `${analysis.circulationPaths.join("; ") || "preserve visible paths"}. Furnishing capacity: ${count.min}-${count.max} ` +
    `movable pieces total; ${analysis.capacity.rationale}`
  );
}

/** Test-only reset avoids cache leakage between provider scenarios. */
export function clearRoomAnalysisCache(): void {
  photoAnalysisCache.clear(); photoAnalysisFailures.clear();
  analysisCache.clear();
  analysisFailureCache.clear();
}