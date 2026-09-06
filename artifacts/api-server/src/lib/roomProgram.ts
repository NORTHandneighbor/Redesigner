import {
  loadRoomRulesGuidance,
  MOODS,
  STYLE_ADDITIONS,
  type PipelineLogger,
  type RoomDimensions,
} from "./interiorRestyle.js";
import type { RoomAnalysis } from "./roomAnalysis.js";

const PROGRAM_URL =
  "https://api.replicate.com/v1/models/meta/llama-4-scout-instruct/predictions";
const PROGRAM_ATTEMPTS = 2;
const RETRY_DELAY_MS = 12_000;

export interface RoomProgramRole {
  id: string;
  label: string;
  priority: 1 | 2 | 3;
  rationale: string;
  matchTerms: string[];
  materialBrief: string;
  placementIntent: string;
  targetFootprintIn?: { maxWidth: number; maxDepth: number };
}

export interface RoomProgram {
  version: 1;
  styleId?: string;
  moodId: string;
  paletteAnchors: {
    floorTone: string;
    wallTreatment: string;
    dominantWood: string;
    metalFinish: string;
    accentColor: string;
    groundingValue: string;
  };
  materialStory: string[];
  roles: RoomProgramRole[];
  maxPieces: number;
  compositionNotes: string;
  excluded: Array<{ role: string; reason: string }>;
}

const ROLE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "id", "label", "priority", "rationale", "matchTerms",
    "materialBrief", "placementIntent", "targetFootprintIn",
  ],
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    priority: { type: "integer", enum: [1, 2, 3] },
    rationale: { type: "string" },
    matchTerms: { type: "array", minItems: 1, items: { type: "string" } },
    materialBrief: { type: "string" },
    placementIntent: { type: "string" },
    targetFootprintIn: {
      type: ["object", "null"],
      additionalProperties: false,
      required: ["maxWidth", "maxDepth"],
      properties: {
        maxWidth: { type: "number", exclusiveMinimum: 0 },
        maxDepth: { type: "number", exclusiveMinimum: 0 },
      },
    },
  },
} as const;

export const ROOM_PROGRAM_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "version", "styleId", "moodId", "paletteAnchors", "materialStory",
    "roles", "maxPieces", "compositionNotes", "excluded",
  ],
  properties: {
    version: { type: "integer", enum: [1] },
    styleId: { type: ["string", "null"] },
    moodId: { type: "string" },
    paletteAnchors: {
      type: "object",
      additionalProperties: false,
      required: [
        "floorTone", "wallTreatment", "dominantWood", "metalFinish",
        "accentColor", "groundingValue",
      ],
      properties: {
        floorTone: { type: "string" },
        wallTreatment: { type: "string" },
        dominantWood: { type: "string" },
        metalFinish: { type: "string" },
        accentColor: { type: "string" },
        groundingValue: { type: "string" },
      },
    },
    materialStory: {
      type: "array",
      minItems: 3,
      maxItems: 5,
      items: { type: "string" },
    },
    roles: { type: "array", minItems: 3, maxItems: 12, items: ROLE_SCHEMA },
    maxPieces: { type: "integer", minimum: 3, maximum: 8 },
    compositionNotes: { type: "string" },
    excluded: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["role", "reason"],
        properties: {
          role: { type: "string" },
          reason: { type: "string" },
        },
      },
    },
  },
} as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Room program ${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max = 500): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Room program ${field} must be a non-empty string`);
  }
  return value.trim().slice(0, max);
}

function list(value: unknown, field: string, min: number, max: number): string[] {
  if (!Array.isArray(value) || value.length < min) {
    throw new Error(`Room program ${field} must contain at least ${min} entries`);
  }
  return value.slice(0, max).map((entry, index) => text(entry, `${field}[${index}]`, 160));
}

function positive(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`Room program ${field} must be positive`);
  }
  return value;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function roomProgramMaxPieces(
  analysis: RoomAnalysis,
  dimensions?: RoomDimensions,
): number {
  if (dimensions?.widthFt && dimensions.lengthFt) {
    return clamp(Math.round((dimensions.widthFt * dimensions.lengthFt) / 30), 3, 8);
  }
  return clamp(Math.round(analysis.capacity.recommendedPieceCount.max), 3, 8);
}

function normalizedMaterial(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function materialBelongsToStyle(material: string, allowed: string[]): boolean {
  const normalized = normalizedMaterial(material);
  return allowed.some((candidate) => {
    const styleMaterial = normalizedMaterial(candidate);
    return normalized === styleMaterial ||
      normalized.includes(styleMaterial) ||
      styleMaterial.includes(normalized);
  });
}

function fixedFloorTone(analysis: RoomAnalysis): string {
  const floor = analysis.fixedElements.flooring;
  return `${floor.value} ${floor.tone} ${floor.material}: ${floor.description}`;
}

function normalizeRole(value: unknown, index: number): RoomProgramRole {
  const role = object(value, `roles[${index}]`);
  if (![1, 2, 3].includes(Number(role.priority))) {
    throw new Error(`Room program roles[${index}].priority is invalid`);
  }
  const footprint = role.targetFootprintIn === undefined || role.targetFootprintIn === null
    ? undefined
    : object(role.targetFootprintIn, `roles[${index}].targetFootprintIn`);
  return {
    id: text(role.id, `roles[${index}].id`, 80)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, ""),
    label: text(role.label, `roles[${index}].label`, 120),
    priority: Number(role.priority) as 1 | 2 | 3,
    rationale: text(role.rationale, `roles[${index}].rationale`),
    matchTerms: list(role.matchTerms, `roles[${index}].matchTerms`, 1, 16)
      .map((term) => term.toLowerCase()),
    materialBrief: text(role.materialBrief, `roles[${index}].materialBrief`),
    placementIntent: text(role.placementIntent, `roles[${index}].placementIntent`),
    ...(footprint
      ? {
          targetFootprintIn: {
            maxWidth: positive(footprint.maxWidth, `roles[${index}].targetFootprintIn.maxWidth`),
            maxDepth: positive(footprint.maxDepth, `roles[${index}].targetFootprintIn.maxDepth`),
          },
        }
      : {}),
  };
}

export function validateRoomProgram(
  value: unknown,
  analysis: RoomAnalysis,
  styleId: string | undefined,
  moodId: string,
  dimensions?: RoomDimensions,
): RoomProgram {
  const root = object(value, "root");
  if (root.version !== 1) throw new Error("Room program version must be 1");
  if (!MOODS[moodId]) throw new Error(`Unknown room program mood "${moodId}"`);
  if (styleId && !STYLE_ADDITIONS[styleId]) {
    throw new Error(`Unknown room program style "${styleId}"`);
  }
  const anchors = object(root.paletteAnchors, "paletteAnchors");
  const materialStory = list(root.materialStory, "materialStory", 3, 5);
  const styleMaterials = styleId
    ? STYLE_ADDITIONS[styleId].paletteMaterials
    : [
        "warm wood", "linen", "wool", "natural stone", "woven texture",
        "aged metal", "warm metal", "ceramic", "restrained black",
      ];
  if (styleId && materialStory.some((material) => !materialBelongsToStyle(material, styleMaterials))) {
    throw new Error("Room program materialStory must use the selected style paletteMaterials");
  }
  const accentColor = text(anchors.accentColor, "paletteAnchors.accentColor", 100);
  if (/^(beige|cream|ivory|white|gray|grey|greige|taupe|neutral)$/i.test(accentColor)) {
    throw new Error("Room program accentColor must provide saturated earth contrast");
  }
  const groundingValue = text(anchors.groundingValue, "paletteAnchors.groundingValue", 100);
  if (/^(white|cream|ivory|pale|light|beige)$/i.test(groundingValue)) {
    throw new Error("Room program groundingValue must be a dark value");
  }
  if (!Array.isArray(root.roles) || root.roles.length < 3) {
    throw new Error("Room program roles must contain at least three room-derived roles");
  }
  const roles = root.roles.map(normalizeRole);
  const unique = roles.filter((role, index) =>
    role.id && roles.findIndex((candidate) => candidate.id === role.id) === index);
  if (unique.length < 3) throw new Error("Room program roles must have unique IDs");
  unique.sort((a, b) => a.priority - b.priority);
  const maxPieces = roomProgramMaxPieces(analysis, dimensions);
  const included = unique.slice(0, maxPieces);
  const truncated = unique.slice(maxPieces);
  const rawExcluded = Array.isArray(root.excluded)
    ? root.excluded.map((entry, index) => {
        const excluded = object(entry, `excluded[${index}]`);
        return {
          role: text(excluded.role, `excluded[${index}].role`, 120),
          reason: text(excluded.reason, `excluded[${index}].reason`),
        };
      })
    : [];
  return {
    version: 1,
    ...(styleId ? { styleId } : {}),
    moodId,
    paletteAnchors: {
      // The observed floor is immutable context; never trust a freely chosen model value here.
      floorTone: fixedFloorTone(analysis),
      wallTreatment: text(anchors.wallTreatment, "paletteAnchors.wallTreatment", 160),
      dominantWood: text(anchors.dominantWood, "paletteAnchors.dominantWood", 100),
      metalFinish: text(anchors.metalFinish, "paletteAnchors.metalFinish", 100),
      accentColor,
      groundingValue,
    },
    materialStory,
    roles: included,
    maxPieces,
    compositionNotes: text(root.compositionNotes, "compositionNotes"),
    excluded: [
      ...rawExcluded,
      ...truncated.map((role) => ({
        role: role.label,
        reason: `Excluded because the room capacity is limited to ${maxPieces} movable pieces.`,
      })),
    ],
  };
}

export function parseRoomProgramResponse(
  raw: string,
  analysis: RoomAnalysis,
  styleId: string | undefined,
  moodId: string,
  dimensions?: RoomDimensions,
): RoomProgram {
  const trimmed = raw.trim();
  if (/my name is meta ai/i.test(trimmed)) {
    throw new Error("Room program provider returned its canned identity response");
  }
  const json = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return validateRoomProgram(JSON.parse(json), analysis, styleId, moodId, dimensions);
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

async function waitForProgram(
  prediction: Record<string, unknown>,
  token: string,
): Promise<string> {
  let current = prediction;
  for (let poll = 0; poll < 90; poll += 1) {
    if (current.status === "succeeded") return joinedOutput(current.output);
    if (current.status === "failed" || current.status === "canceled") {
      throw new Error(`Room program prediction ${String(current.status)}`);
    }
    const get = (current.urls as { get?: string } | undefined)?.get;
    if (!get) throw new Error("Room program prediction returned no polling URL");
    await sleep(2_000);
    const response = await fetch(get, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Room program polling failed (${response.status})`);
    current = await response.json() as Record<string, unknown>;
  }
  throw new Error("Room program prediction timed out");
}

function programPrompt(
  analysis: RoomAnalysis,
  selectedRoomType: string,
  styleId: string | undefined,
  moodId: string,
  dimensions?: RoomDimensions,
): string {
  const rules = loadRoomRulesGuidance();
  const style = styleId ? STYLE_ADDITIONS[styleId] : undefined;
  const measuredArea = dimensions?.widthFt && dimensions.lengthFt
    ? dimensions.widthFt * dimensions.lengthFt
    : null;
  const maxPieces = roomProgramMaxPieces(analysis, dimensions);
  return (
    "You are North + Neighbor's senior residential interior designer. Produce a room-specific design program before " +
    "catalog matching. Derive functional roles from this exact analysis; do not use a generic room-type checklist and " +
    "do not target a fixed count of six. Roles must be ordered by priority, with 1 as hero/must-exist, 2 as supporting, " +
    "and 3 only when capacity allows. Return more candidate roles than capacity when useful; the server will truncate " +
    "them and diagnose exclusions. Give each role concrete catalog match terms, a material brief, placement intent, and " +
    "a conservative maximum footprint when useful. Preserve openings, focal wall, fixed elements, and circulation. " +
    `The final maxPieces is ${maxPieces}; ${measuredArea
      ? `the authoritative measured floor area is ${measuredArea} sq ft and overrides the vision estimate`
      : `use the analysis capacity; its floor area is only a visual estimate`}. ` +
    `The floor anchor must remain ${fixedFloorTone(analysis)}. Wall treatment must either keep the observed ` +
    `${analysis.fixedElements.wallFinish.color} ${analysis.fixedElements.wallFinish.value} ` +
    `${analysis.fixedElements.wallFinish.undertone} wall or name one specific compatible repaint color. ` +
    "Require one saturated earth accent and one dark grounding value so the result cannot become all-neutral beige. " +
    "Honor anti-sameness: do not default every room to olive, greige, brass, vintage rugs, linen curtains, or muted " +
    "landscapes. Choose art only when this room needs it and rotate among botanicals, abstracts, architectural drawings, " +
    "photography, antique sketches, textile art, landscapes, sculpture, and intentional negative space. " +
    `Brand direction: ${rules.designDirection} Visual standard: ${rules.visualQuality} Avoid: ${rules.avoidList} ` +
    (style
      ? `Selected style ${style.name}: ${style.thesis} Allowed materialStory values must be drawn only from this exact ` +
        `paletteMaterials list: ${JSON.stringify(style.paletteMaterials)}. Forms: ${style.forms.join(", ")}. `
      : "No legacy style is selected; use three to five materials from the shared brand vocabulary. ") +
    `Mood ${MOODS[moodId]?.label ?? moodId}: ${MOODS[moodId]?.direction ?? rules.moodFragment} ` +
    `Selected room type: ${selectedRoomType}. Source analysis: ${JSON.stringify(analysis)}. ` +
    `Provided measurements: ${JSON.stringify(dimensions ?? null)}. ` +
    "Return strict JSON only, matching this schema exactly: " +
    JSON.stringify(ROOM_PROGRAM_JSON_SCHEMA)
  );
}

async function generateProgramOnce(
  analysis: RoomAnalysis,
  selectedRoomType: string,
  styleId: string | undefined,
  moodId: string,
  dimensions: RoomDimensions | undefined,
  log: PipelineLogger,
): Promise<RoomProgram> {
  const replicateToken = process.env.REPLICATE_API_TOKEN;
  const managedToken = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const managedBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  const prompt = programPrompt(analysis, selectedRoomType, styleId, moodId, dimensions);
  let lastError: unknown = new Error("No room program provider is configured");

  if (replicateToken) {
    for (let attempt = 1; attempt <= PROGRAM_ATTEMPTS; attempt += 1) {
      try {
        const response = await fetch(PROGRAM_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${replicateToken}`,
            "Content-Type": "application/json",
            Prefer: "wait=30",
          },
          body: JSON.stringify({
            input: {
              messages: [
                { role: "system", content: prompt },
                { role: "user", content: "Return the strict JSON room program only." },
              ],
              max_tokens: 2200,
            },
          }),
          signal: AbortSignal.timeout(60_000),
        });
        if (!response.ok) throw new Error(`Replicate room program unavailable (${response.status})`);
        const prediction = await response.json() as Record<string, unknown>;
        const raw = prediction.status === "succeeded"
          ? joinedOutput(prediction.output)
          : await waitForProgram(prediction, replicateToken);
        return parseRoomProgramResponse(raw, analysis, styleId, moodId, dimensions);
      } catch (error) {
        lastError = error;
        log.info({ attempt, err: String(error) }, "Replicate room program was unusable");
        if (attempt < PROGRAM_ATTEMPTS) await sleep(RETRY_DELAY_MS);
      }
    }
  }

  if (managedToken && managedBaseUrl) {
    log.info({ replicateError: String(lastError) }, "Trying backup structured room-program provider");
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
          { role: "user", content: "Return the strict JSON room program only." },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "room_program", strict: true, schema: ROOM_PROGRAM_JSON_SCHEMA },
        },
        max_completion_tokens: 3500,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) throw new Error(`Backup room program unavailable (${response.status})`);
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    return parseRoomProgramResponse(
      joinedOutput(payload.choices?.[0]?.message?.content),
      analysis,
      styleId,
      moodId,
      dimensions,
    );
  }
  throw lastError;
}

/**
 * Generate one immutable room program from the source analysis. This remains
 * fail-soft so provider downtime falls back to the established static plan.
 */
export async function generateRoomProgram(
  analysis: RoomAnalysis | null,
  selectedRoomType: string,
  styleId: string | undefined,
  moodId: string,
  dimensions: RoomDimensions | undefined,
  log: PipelineLogger,
): Promise<RoomProgram | null> {
  if (!analysis) return null;
  try {
    const program = await generateProgramOnce(
      analysis,
      selectedRoomType,
      styleId,
      moodId,
      dimensions,
      log,
    );
    log.info({ selectedRoomType, roomProgram: program }, "Completed immutable room design program");
    return program;
  } catch (error) {
    log.info(
      { selectedRoomType, err: String(error) },
      "Room program unavailable; using the established static furnishing fallback",
    );
    return null;
  }
}

export function describeRoomProgram(program: RoomProgram): string {
  const anchors = program.paletteAnchors;
  return (
    `ROOM DESIGN PROGRAM: max ${program.maxPieces} movable pieces. Palette anchors: floor ${anchors.floorTone}; ` +
    `walls ${anchors.wallTreatment}; dominant wood ${anchors.dominantWood}; metal ${anchors.metalFinish}; required ` +
    `accent ${anchors.accentColor}; required dark grounding value ${anchors.groundingValue}. Material story: ` +
    `${program.materialStory.join(", ")}. Composition: ${program.compositionNotes} Roles: ` +
    program.roles.map((role) =>
      `${role.label} (priority ${role.priority}; ${role.materialBrief}; place ${role.placementIntent})`,
    ).join("; ") +
    (program.excluded.length
      ? `. Deliberately excluded: ${program.excluded.map((item) => `${item.role} — ${item.reason}`).join("; ")}`
      : "")
  );
}