import type { CatalogPromptItem, PipelineLogger } from "./interiorRestyle.js";
import {
  loadRoomRulesGuidance,
} from "./interiorRestyle.js";
import { inferProductVisualAttributes } from "./catalogCasting.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import {
  buildDesignDirectorPlanJsonSchema,
  validateDesignDirectorPlan,
  type DesignDirectorPlan,
} from "./designDirectorPlanV2.js";

export const OPENAI_DESIGN_DIRECTOR_V2_MODEL = "gpt-5.6-sol";

export interface DesignDirectorV2Input {
  sourceImageUrl: string;
  roomAnalysis: RoomAnalysis;
  roomType: string;
  customerRequest?: string | null;
  moodId?: string | null;
  eligibleCatalogCandidates: CatalogPromptItem[];
}

export interface DesignDirectorV2Result {
  plan: DesignDirectorPlan;
  provider: string;
  latencyMs: number;
}

export interface DesignDirectorV2Provider {
  readonly id: string;
  createPlan(
    input: DesignDirectorV2Input,
    log: PipelineLogger,
  ): Promise<DesignDirectorV2Result>;
}

export const V2_SUPPORTING_DESIGN_GUIDANCE = [
  "Supporting design should make the room feel visually complete, layered, welcoming, and professionally styled—not merely functionally organized.",
  "Prioritize additions that materially improve the visible composition: visual weight, softness, organic form, texture, scale variation, vertical interest, foreground/middle-ground/background depth, and the relationship between furnished and open areas.",
  "Functional support items such as cable management, printer storage, waste storage, and organizational hardware may be specified when useful, but they should not consume the design's supporting vocabulary at the expense of visible interior-design elements.",
  "Think like an interior designer preparing the room for an editorial photograph, while keeping it believable as a real home.",
  "Consider furnishings, greenery, textiles, art, lighting, baskets, books, ceramics, occasional furniture, and other supporting elements freely when they improve the composition. These are examples, not requirements.",
  "Do not maximize item count. A few substantial, well-scaled additions are preferable to many small accessories.",
  "Preserve negative space where it strengthens the design, but make sure the finished image has enough visual layering, softness, scale variation, and material richness to feel intentionally designed rather than sparsely furnished.",
  "Existing finishes may also be refined when authorized and when doing so materially strengthens the design. Do not preserve an existing finish merely because it already exists.",
].join("\n");

export const V2_PRINCIPLE_FIRST_RECALIBRATION_GUIDANCE = [
  "PRINCIPLE-FIRST DESIGN REASONING",
  "When design-quality exemplars are available, before creating the plan, internally identify approximately 3–5 transferable compositional principles relevant to this specific source room.",
  "Express those principles as relationships—such as hierarchy, relative scale, spatial layering, distribution of visual weight, softness versus hard surfaces, organic versus rectilinear forms, material repetition, intentional negative space, styling relationships, or atmospheric lighting—not as object or category prescriptions.",
  "Do not copy exemplar objects, categories, or layouts. The extracted principles are internal reasoning context only; do not add them to DesignDirectorPlan.",
  "When an otherwise valuable design move creates a scale, circulation, density, hierarchy, or integration problem, first consider whether its DESIGN FUNCTION can be preserved through recalibration before eliminating that function.",
  "Recalibration may change scale, proportion, visual weight, placement, orientation, spacing, silhouette, material, density, height, quantity, or relationship to surrounding elements.",
  "Do not preserve an object merely because a prior design used it. Do not remove a design function merely because one physical expression of that function was poorly calibrated.",
  "Keep this reasoning qualitative and model-driven.",
].join("\n");

export function designDirectorCatalogFacts(candidate: CatalogPromptItem) {
  return {
    productId: candidate.id,
    name: candidate.name,
    category: candidate.category,
    productSubcategory: candidate.productSubcategory ?? null,
    dimensionsIn: {
      width: candidate.widthIn ?? null,
      depth: candidate.depthIn ?? null,
      height: candidate.heightIn ?? null,
    },
    materialFinishAttributes:
      candidate.visualAttributes ?? inferProductVisualAttributes(candidate),
    notes: candidate.notes ?? null,
    hasReferenceImage: Boolean(candidate.primaryReferenceImage?.url ?? candidate.imageUrls?.[0]),
  };
}

export function buildDesignDirectorV2Prompt(input: DesignDirectorV2Input): string {
  const rules = loadRoomRulesGuidance();
  return [
    "You are North + Neighbor's senior Design Director. Inspect the exact source room image directly and make one coherent set of interior-design decisions.",
    "CENTRAL QUESTION",
    "Given this exact photographed room, what would a North + Neighbor designer actually change, preserve, add, remove, and emphasize to create the strongest finished room while incorporating only catalog products that genuinely improve the design?",
    "Reason about the room as one complete visual composition, never as a catalog-role checklist.",
    "DECISION RULES",
    "- Architecture is not furniture. Preserve all grounded architecture, openings, camera, crop, proportions, and circulation.",
    "- Existing function may remain without preserving the exact visible movable object, but replace it only when replacement is materially beneficial.",
    "- Separate functional requirements from exact object preservation. Keep a movable object exactly only when its scale, material, condition, and position intentionally support the design.",
    "- Never use a generic room checklist. A home office does not automatically need a new desk, chair, lamp, and storage when those functions already exist.",
    "- Select zero or more catalog products only when they genuinely improve this exact composition. Selected products remain exact and shoppable.",
    "- Put every eligible product in catalogDecisions exactly once as selected or rejected, with a room-specific rationale.",
    "- Design the entire visible room, not merely the catalog products. Eligible catalog products should be incorporated when they genuinely improve the design, but the catalog is not the complete furnishing vocabulary of the finished room.",
    "- You may introduce non-shoppable supporting furnishings and decor whenever needed for a complete North + Neighbor interior. These may include, where appropriate, plants, baskets, art, books, ceramics, textiles, pillows, throws, small tables, lamps, shelving, storage pieces, occasional seating, rugs, or other supporting elements.",
    "- Record those generated, non-catalog additions only in supportingDesign. Choose them through design judgment, never a required checklist or category quota. Do not add an item merely because its category is available.",
    V2_SUPPORTING_DESIGN_GUIDANCE,
    V2_PRINCIPLE_FIRST_RECALIBRATION_GUIDANCE,
    "- A rejected catalog product rejects that exact product, not its entire category. Exclude a whole category only for a genuine room-specific design, architecture, circulation, function, or buildability reason.",
    "- Evaluate foreground, middle ground, background, vertical surfaces, floor area, visual weight, scale, softness, texture, and negative space as one complete composition.",
    "- Negative space must be intentional. Do not leave a large visually inactive area merely because no suitable catalog product exists.",
    "- Before finalizing, imagine a finished editorial interior photograph. If any visible area feels unfinished, sparse, accidental, or under-designed, improve it with appropriate supportingDesign while preserving architecture, circulation, function, and intentional breathing room.",
    "- wholeRoomAssessment.compositionAssessment must explain whether the visible room feels intentionally composed and complete rather than simply uncluttered. Large empty areas are acceptable only when they serve the composition.",
    "- If excluding a major intervention such as an area rug, secondary seating, console/storage furniture, major artwork, or major lighting, negativeDirection must explain why that specific intervention would weaken this exact room.",
    "NORTH + NEIGHBOR",
    rules.houseStyle,
    `Quality: ${rules.visualQuality}`,
    "EARTHY MODERN",
    `Design thesis: ${rules.designThesis}`,
    `Required signals: ${rules.requiredSignals.join("; ")}`,
    `Palette and materials: ${rules.paletteMaterials.join("; ")}`,
    `Forms: ${rules.forms.join("; ")}`,
    `Avoid: ${rules.styleAvoid.join("; ")}`,
    "CUSTOMER CONTEXT",
    JSON.stringify({
      requestedRoomType: input.roomType,
      customerRequest: input.customerRequest ?? null,
      moodId: input.moodId ?? rules.defaultMoodId,
    }),
    "STRUCTURED ROOM ANALYSIS — objective source facts",
    JSON.stringify(input.roomAnalysis),
    "ELIGIBLE CATALOG CANDIDATES — these are the only shoppable product identities",
    JSON.stringify(input.eligibleCatalogCandidates.map(designDirectorCatalogFacts)),
    "OUTPUT",
    "Return only the compact DesignDirectorPlan JSON. Do not emit coordinates, regions, dimensions, evidence IDs, search terms, filler IDs, internal role IDs, scene graphs, composition bookkeeping, or commentary.",
  ].join("\n");
}

export function buildDesignDirectorV2UserContent(input: DesignDirectorV2Input): unknown[] {
  const content: unknown[] = [
    {
      type: "text",
      text: "IMAGE 1 is the authoritative original room photograph. Inspect it directly.",
    },
    {
      type: "image_url",
      image_url: { url: input.sourceImageUrl, detail: "high" },
    },
  ];
  for (const candidate of input.eligibleCatalogCandidates) {
    const imageUrl = candidate.primaryReferenceImage?.url ?? candidate.imageUrls?.[0];
    if (!candidate.id || !imageUrl) continue;
    content.push({
      type: "text",
      text: `CATALOG REFERENCE — exact productId=${candidate.id}; name=${candidate.name}; category=${candidate.category}.`,
    });
    content.push({
      type: "image_url",
      image_url: { url: imageUrl, detail: "high" },
    });
  }
  content.push({
    type: "text",
    text: "Make the complete room decision now and return only the strict JSON plan.",
  });
  return content;
}

function responseText(payload: unknown): string {
  const content = (payload as {
    choices?: Array<{ message?: { content?: unknown } }>;
  }).choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    return content.map((part) =>
      typeof part === "string"
        ? part
        : part && typeof part === "object" &&
            typeof (part as { text?: unknown }).text === "string"
          ? String((part as { text: string }).text)
          : "",
    ).join("");
  }
  return String(content ?? "");
}

export class OpenAiDesignDirectorV2Provider implements DesignDirectorV2Provider {
  readonly id = `openai/${OPENAI_DESIGN_DIRECTOR_V2_MODEL}`;

  async createPlan(
    input: DesignDirectorV2Input,
    log: PipelineLogger,
  ): Promise<DesignDirectorV2Result> {
    const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    if (!token || !baseUrl) {
      throw new Error("Managed OpenAI multimodal provider is not configured");
    }
    const eligibleIds = input.eligibleCatalogCandidates.flatMap((candidate) =>
      candidate.id ? [candidate.id] : []);
    const startedAt = Date.now();
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: OPENAI_DESIGN_DIRECTOR_V2_MODEL,
        messages: [
          { role: "system", content: buildDesignDirectorV2Prompt(input) },
          { role: "user", content: buildDesignDirectorV2UserContent(input) },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "design_director_plan_v2",
            strict: true,
            schema: buildDesignDirectorPlanJsonSchema(eligibleIds),
          },
        },
        max_completion_tokens: 8_000,
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      const providerDetail = (await response.text()).slice(0, 2_000);
      throw new Error(
        `Design Director V2 provider unavailable (${response.status}): ${providerDetail}`,
      );
    }
    const raw = responseText(await response.json())
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const plan = validateDesignDirectorPlan(JSON.parse(raw), eligibleIds);
    const latencyMs = Date.now() - startedAt;
    log.info({
      pipelineVersion: "v2",
      provider: this.id,
      latencyMs,
      eligibleCatalogCandidateCount: eligibleIds.length,
      selectedCatalogIds: plan.catalogSelections.map((selection) => selection.productId),
      transformationLevel: plan.transformationLevel,
      designMoveCount: plan.designMoves.length,
      rawPlanAfterValidation: plan,
    }, "Completed multimodal Design Director V2 plan");
    return { plan, provider: this.id, latencyMs };
  }
}

export function configuredDesignDirectorV2Provider(): DesignDirectorV2Provider {
  return new OpenAiDesignDirectorV2Provider();
}