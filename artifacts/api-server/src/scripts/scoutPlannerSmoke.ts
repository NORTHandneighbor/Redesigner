import {
  buildRoomLayoutPlannerPrompt,
  buildScoutPlannerInput,
  ROOM_LAYOUT_JSON_SCHEMA,
  SCOUT_PLANNER_MODEL,
  validateRoomLayoutPlan,
  type LayoutProduct,
} from "../lib/roomLayoutPlan.js";
import type { RoomAnalysis } from "../lib/roomAnalysis.js";

const REPLICATE_BASE = "https://api.replicate.com/v1";
const token = process.env.REPLICATE_API_TOKEN;
if (!token) throw new Error("REPLICATE_API_TOKEN is not configured");

function joinedOutput(output: unknown): string {
  return Array.isArray(output) ? output.join("") : String(output ?? "");
}

function extractJson(raw: string): unknown {
  const match = /\{[\s\S]*\}/.exec(raw);
  if (!match) throw new Error(`No JSON object in response: ${raw.slice(0, 300)}`);
  return JSON.parse(match[0]);
}

async function waitForPrediction(prediction: Record<string, unknown>): Promise<Record<string, unknown>> {
  let current = prediction;
  for (let attempt = 0; attempt < 90; attempt += 1) {
    if (current.status === "succeeded") return current;
    if (current.status === "failed" || current.status === "canceled") {
      throw new Error(`Prediction ${String(current.status)}: ${String(current.error ?? "")}`);
    }
    const getUrl = (current.urls as { get?: string } | undefined)?.get;
    if (!getUrl) throw new Error("Prediction has no polling URL");
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const response = await fetch(getUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Polling failed (${response.status})`);
    current = await response.json() as Record<string, unknown>;
  }
  throw new Error("Prediction timed out");
}

function logPromptBoundaries(label: string, systemPrompt: string, prompt: string): void {
  console.log(JSON.stringify({
    event: "prompt_boundaries",
    label,
    systemPrompt: {
      length: systemPrompt.length,
      begin: systemPrompt.slice(0, 240),
      end: systemPrompt.slice(-240),
    },
    prompt: {
      length: prompt.length,
      begin: prompt.slice(0, 240),
      end: prompt.slice(-240),
    },
  }, null, 2));
}

async function invoke(label: string, systemPrompt: string, prompt: string, maxTokens: number) {
  const input = buildScoutPlannerInput(systemPrompt, prompt, maxTokens);
  console.log(JSON.stringify({
    event: "request_contract",
    label,
    endpoint: `/v1/models/${SCOUT_PLANNER_MODEL}/predictions`,
    requestShape: { topLevelKeys: ["input"], inputKeys: Object.keys(input) },
    schemaArguments: {
      transport: "embedded_in_system_prompt",
      schemaName: label === "room_layout_plan" ? "RoomLayoutPlan" : "trivial_json",
      schemaTopLevelKeys: label === "room_layout_plan" ? Object.keys(ROOM_LAYOUT_JSON_SCHEMA) : ["type", "required", "properties"],
    },
    responseFormatArguments: null,
  }, null, 2));
  logPromptBoundaries(label, systemPrompt, prompt);

  const response = await fetch(`${REPLICATE_BASE}/models/${SCOUT_PLANNER_MODEL}/predictions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "wait=30",
    },
    body: JSON.stringify({ input }),
    signal: AbortSignal.timeout(90_000),
  });
  const initial = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new Error(`Prediction create failed (${response.status}): ${JSON.stringify(initial)}`);
  const completed = await waitForPrediction(initial);
  const raw = joinedOutput(completed.output);
  console.log(JSON.stringify({
    event: "raw_response",
    label,
    httpStatus: response.status,
    predictionId: completed.id ?? initial.id ?? null,
    runtimeModel: completed.model ?? initial.model ?? SCOUT_PLANNER_MODEL,
    runtimeVersion: completed.version ?? initial.version ?? "provider-hidden",
    status: completed.status,
    raw,
  }, null, 2));
  return raw;
}

const metadataResponse = await fetch(`${REPLICATE_BASE}/models/${SCOUT_PLANNER_MODEL}`, {
  headers: { Authorization: `Bearer ${token}` },
  signal: AbortSignal.timeout(30_000),
});
if (!metadataResponse.ok) throw new Error(`Model metadata failed (${metadataResponse.status})`);
const metadata = await metadataResponse.json() as Record<string, unknown>;
const latestVersion = metadata.latest_version as {
  id?: string;
  openapi_schema?: { components?: { schemas?: { Input?: { properties?: Record<string, unknown> } } } };
} | undefined;
console.log(JSON.stringify({
  event: "runtime_model",
  configuredModel: SCOUT_PLANNER_MODEL,
  resolvedLatestVersion: latestVersion?.id ?? null,
  acceptedInputKeys: Object.keys(latestVersion?.openapi_schema?.components?.schemas?.Input?.properties ?? {}),
}, null, 2));

const trivialRaw = await invoke(
  "trivial_json",
  "You are a JSON API. Return only valid JSON with no markdown.",
  'Return exactly this JSON object: {"ok":true,"answer":42}',
  80,
);
const trivial = extractJson(trivialRaw) as { ok?: unknown; answer?: unknown };
if (trivial.ok !== true || trivial.answer !== 42) {
  throw new Error(`Trivial JSON assertion failed: ${JSON.stringify(trivial)}`);
}
console.log(JSON.stringify({ event: "assertion_passed", label: "trivial_json" }));

const product: LayoutProduct = {
  id: "smoke-desk",
  name: "Smoke Test Writing Desk",
  category: "desk",
  requiredCategory: "desk-task-zone",
  widthIn: 48,
  depthIn: 24,
  heightIn: 30,
};
const analysis: RoomAnalysis = {
  version: 1,
  observedRoomType: "home office",
  shape: "rectangular",
  proportions: "balanced",
  estimatedFloorAreaSqFt: 120,
  estimatedCeilingHeightFt: 9,
  confidence: "high",
  openings: { doors: [], windows: [] },
  focalWall: { wallId: "back-wall", rationale: "Primary uninterrupted wall." },
  circulationPaths: ["Keep a clear path through the center."],
  constraints: ["Do not block the center circulation path."],
  existingFurnishings: [],
  functionCriticalItems: [],
  naturalLight: { strength: "moderate", direction: "front", quality: "neutral" },
  fixedElements: {
    flooring: { material: "wood", tone: "warm", value: "mid", description: "Warm wood floor." },
    wallFinish: { color: "off-white", undertone: "warm", value: "light" },
    trimAndMillwork: "Simple painted trim.",
    builtIns: [],
    permanentFeatures: [],
  },
  capacity: {
    recommendedPieceCount: { min: 1, max: 3 },
    rationale: "Compact office.",
  },
};
const layoutSystemPrompt = buildRoomLayoutPlannerPrompt(
  "home-office",
  [product],
  { widthFt: 12, lengthFt: 10, ceilingHeightFt: 9 },
  analysis,
);
const layoutRaw = await invoke(
  "room_layout_plan",
  "You are a deterministic JSON planning API. Follow the user's JSON Schema exactly. Return bare JSON only: no prose, markdown, or extra wrapper keys.",
  `${layoutSystemPrompt}\nFINAL CHECK: Return root keys roomSummary and placements. ` +
    "For the front-facing smoke-desk, use normalized width 0.3333 (48/144) and depth 0.2 (24/120). " +
    "Place it at x 0.05, y 0.15. Make desk-zone contain that rectangle. Put the central circulation zone outside that rectangle. " +
    "Use four walls as thin 0.02 rectangles: back y 0 width 1 depth 0.02; front y 0.98 width 1 depth 0.02; " +
    "left x 0 width 0.02 depth 1; right x 0.98 width 0.02 depth 1. Put central circulation at x 0.55 y 0.1 width 0.2 depth 0.8. " +
    "Set frontClearanceIn, sideClearanceIn, and mainWalkwayIn to at least 30.",
  4096,
);
const plan = validateRoomLayoutPlan(
  extractJson(layoutRaw),
  [product],
  { widthFt: 12, lengthFt: 10, ceilingHeightFt: 9 },
);
console.log(JSON.stringify({
  event: "assertion_passed",
  label: "room_layout_plan",
  version: plan.version,
  verifiedFit: plan.verifiedFit,
  placements: plan.placements.length,
  omittedProducts: plan.omittedProducts.length,
}));