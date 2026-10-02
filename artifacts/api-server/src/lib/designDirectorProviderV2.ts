import type { CatalogPromptItem, PipelineLogger } from "./interiorRestyle.js";
import {
  loadRoomRulesGuidance,
} from "./interiorRestyle.js";
import { inferProductVisualAttributes } from "./catalogCasting.js";
import type { RoomAnalysis } from "./roomAnalysis.js";
import {
  architectureOnlyRoomAnalysis,
  type FreshFitAssessment,
} from "./freshRoomPlanning.js";
import type { RoomProgram } from "./roomProgram.js";
import {
  buildDesignDirectorPlanJsonSchema,
  validateDesignDirectorPlan,
  type DesignDirectorPlan,
} from "./designDirectorPlanV2.js";
import type { LoadedDesignQualityExemplars } from "./designDirectorV2ExemplarExperiment.js";
import { isApprovedDesignQualityExemplarLoad } from "./designQualityExemplars.js";

export const OPENAI_DESIGN_DIRECTOR_V2_MODEL = "gpt-5.6-sol";

export interface DesignDirectorV2Input {
  sourceImageUrl: string;
  roomAnalysis: RoomAnalysis;
  roomType: string;
  customerRequest?: string | null;
  moodId?: string | null;
  eligibleCatalogCandidates: CatalogPromptItem[];
  /** New-job-only policy: start from an empty room and use verified catalog products only. */
  freshCatalogFurnishing?: boolean;
  furnishingBrief?: RoomProgram;
  fitAssessment?: FreshFitAssessment;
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
  "Functional support items may be specified when they genuinely solve an observed need, but they should not consume the design's supporting vocabulary at the expense of visible interior-design elements.",
  "Think like an interior designer preparing the room for an editorial photograph, while keeping it believable as a real home.",
  "Consider furnishings, greenery, textiles, art, lighting, baskets, books, ceramics, occasional furniture, and other supporting elements freely when they improve the composition. These are examples, not requirements.",
  "Do not maximize item count. A few substantial, well-scaled additions are preferable to many small accessories.",
  "Preserve negative space where it strengthens the design, but make sure the finished image has enough visual layering, softness, scale variation, and material richness to feel intentionally designed rather than sparsely furnished.",
  "Existing finishes may also be refined when authorized and when doing so materially strengthens the design. Do not preserve an existing finish merely because it already exists.",
].join("\n");

export const V2_CROSS_ROOM_TONAL_LIGHTING_GUIDANCE = [
  "Evaluate the photographed room's existing tonal weight first. Earthy Modern does not mean maximizing brown, walnut, espresso, tobacco, beige, or charcoal; when a substantial dark or medium-dark material mass exists, consider tonal counterbalance and seek range rather than repetition. Dark materials remain valid when they intentionally provide grounding, hierarchy, or contrast.",
  "The combined effect should feel current, relaxed, residential, sophisticated, tactile, warm, and collected rather than unintentionally rustic, farmhouse, traditionally executive, heavy transitional, generically brown, or artificially aged. Judge material, silhouette, proportion, finish, and visual weight together; aged materials remain allowed when compositionally appropriate.",
  "Describe lighting as a whole-room atmosphere: soft natural illumination, warm-neutral light, luminous but realistic exposure, gentle dimensional shadows, gradual transitions, natural highlight rolloff, and tactile material response. Avoid cool gray cast, clinical brightness, harsh contrast, isolated orange pools, and flat uniform exposure. Never invent windows, hardwired fixtures, or architectural lighting infrastructure.",
  "Before returning the plan, assess foreground, middle ground, background, vertical and floor planes, visual weight, scale, softness, texture, negative space, tonal range, organic versus rectilinear balance, circulation, and completeness. Resolve areas that feel unresolved, unnecessarily heavy, repetitive, sparse, or cluttered while preserving intentional breathing room.",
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
    dimensionProvenance: {
      measurementSource: candidate.measurementSource ?? null,
      verifiedAt: candidate.dimensionsVerifiedAt ?? null,
      note: candidate.dimensionsNote ?? null,
      status: candidate.measurementSource && candidate.dimensionsVerifiedAt
        ? "catalog-verification-recorded" : "recorded-not-verified",
    },
    materialFinishAttributes:
      candidate.visualAttributes ?? inferProductVisualAttributes(candidate),
    notes: candidate.notes ?? null,
    hasReferenceImage: Boolean(candidate.primaryReferenceImage?.url ?? candidate.imageUrls?.[0]),
  };
}

export function buildDesignDirectorV2Prompt(input: DesignDirectorV2Input): string {
  const rules = loadRoomRulesGuidance();
  const freshCatalogPolicy = input.freshCatalogFurnishing === true;
  return [
    "You are North + Neighbor's senior Design Director. Inspect the exact source room image directly and make one coherent set of interior-design decisions.",
    "CENTRAL QUESTION",
    freshCatalogPolicy
      ? "Given this exact photographed room, furnish a fresh empty-room composition using only the verified catalog products shown in this request."
      : "Given this exact photographed room, what would a North + Neighbor designer actually change, preserve, add, remove, and emphasize to create the strongest finished room while incorporating only catalog products that genuinely improve the design?",
    "Reason about the room as one complete visual composition, never as a catalog-role checklist.",
    "DECISION RULES",
    "- Architecture is not furniture. Preserve all grounded architecture, openings, camera, crop, proportions, and circulation.",
    ...(freshCatalogPolicy ? [
      "- The source photograph is authority for camera pose, framing, walls, windows, fireplace, openings, fixed architecture, floor, fixed finishes, and room layout only.",
      "- Remove every photographed movable furnishing and decor item. Never preserve, match, reuse, restyle, or anchor the new palette to any photographed movable item.",
      "- Furnish only with the exact eligible catalog products that have verified usable reference-image bytes. Do not invent products, substitute alternatives, add non-catalog supportingDesign, or add decorative fillers.",
      "- Set exactExistingObjectsToKeep, redesignExisting, and supportingDesign to empty arrays. Every furnishing or decor item in the result must be a selected catalog product.",
      "- Reconsider the available catalog sofa/sectional as primary seating and the catalog chair as conditional secondary seating; do not reject them because the photograph already contains seating.",
      "- Catalog product references outrank generic style negatives: cream upholstery is allowed when it is the exact catalog product. Never recolor a product or infer chrome hardware from a color name.",
      "- Missing optional pillows, artwork, plants, and accessories are not design failures. Omit them; never invent or substitute products to satisfy a styling signal.",
      "- Name the exact selected catalog product in placement/composition instructions. An 'existing sectional', photographed chair, old media console, or other removed movable item is not an authorized placement anchor.",
      "- Recorded catalog dimensions and photo estimates are not independently verified measurements. Preserve actual product proportions/configuration; move or rotate the whole product, never shrink, stretch, dismantle, or reconfigure it to fit.",
      "- Keep practical circulation to every opening and allow the full recliner/swivel operating envelope. Treat 36-inch primary-route clearance as a planning recommendation, not a measured fact or a universal code requirement.",
      "- If placement remains uncertain, say which clear room spans, opening offsets/swing areas, exact sectional configuration measurements, or chair operating clearances must be confirmed. Never declare uncertain fit verified.",
    ] : [
      "- Existing function may remain without preserving the exact visible movable object, but replace it only when replacement is materially beneficial.",
      "- Separate functional requirements from exact object preservation. Keep a movable object exactly only when its scale, material, condition, and position intentionally support the design.",
    ]),
    freshCatalogPolicy
      ? "- Do not use photographed movable objects as furnishing, color, material, palette, or composition anchors. Derive new furnishing decisions from fixed architecture, room use, mood/style, and verified catalog product references."
      : "- Never use a generic room checklist or assume replacement versions of conventional furnishings associated with a room type. Evaluate the photographed room, its actual functional requirements, usable furnishings, circulation, and design opportunity first.",
    freshCatalogPolicy
      ? "- Select only exact eligible catalog products with verified references that materially improve this fresh composition. The fresh result must have at least one selected catalog product."
      : "- Select zero or more catalog products only when they genuinely improve this exact composition. Selected products remain exact and shoppable.",
    "- Put every eligible product in catalogDecisions exactly once as selected or rejected, with a room-specific rationale.",
    ...(freshCatalogPolicy ? [
      "- The eligible catalog is the complete furnishing vocabulary. Select only useful verified catalog products; do not create supportingDesign entries or render any unselected movable item.",
    ] : [
      "- Design the entire visible room, not merely the catalog products. Eligible catalog products should be incorporated when they genuinely improve the design, but the catalog is not the complete furnishing vocabulary of the finished room.",
      "- You may introduce non-shoppable supporting furnishings and decor whenever needed for a complete North + Neighbor interior. These may include, where appropriate, plants, baskets, art, books, ceramics, textiles, pillows, throws, small tables, lamps, shelving, storage pieces, occasional seating, rugs, or other supporting elements.",
      "- Record those generated, non-catalog additions only in supportingDesign. Choose them through design judgment, never a required checklist or category quota. Do not add an item merely because its category is available.",
      V2_SUPPORTING_DESIGN_GUIDANCE,
    ]),
    freshCatalogPolicy
      ? "Transfer exemplar compositional relationships only. Recalibrate placement, whole-product orientation, spacing, and selection—not exact catalog product scale, silhouette, material, configuration, or identity."
      : V2_PRINCIPLE_FIRST_RECALIBRATION_GUIDANCE,
    ...(freshCatalogPolicy
      ? [
          "Keep the source camera, geometry, openings, fixed architecture, floor, and all fixed finishes unchanged. Use the requested mood/style and verified product references—not photographed movable furniture—as the furnishing palette authority.",
          "Describe balanced realistic whole-room illumination without inventing windows, hardwired fixtures, or architectural lighting infrastructure.",
        ]
      : [V2_CROSS_ROOM_TONAL_LIGHTING_GUIDANCE]),
    "- A rejected catalog product rejects that exact product, not its entire category. Exclude a whole category only for a genuine room-specific design, architecture, circulation, function, or buildability reason.",
    "- Evaluate foreground, middle ground, background, vertical surfaces, floor area, visual weight, scale, softness, texture, and negative space as one complete composition.",
    ...(freshCatalogPolicy
      ? ["- Do not invent a substitute or filler to address negative space when a verified catalog product is unavailable."]
      : ["- Negative space must be intentional. Do not leave a large visually inactive area merely because no suitable catalog product exists."]),
    ...(freshCatalogPolicy ? [] : [
      "- Before finalizing, imagine a finished editorial interior photograph. If any visible area feels unfinished, sparse, accidental, or under-designed, improve it with appropriate supportingDesign while preserving architecture, circulation, function, and intentional breathing room.",
    ]),
    "- wholeRoomAssessment.compositionAssessment must explain whether the visible room feels intentionally composed and complete rather than simply uncluttered. Large empty areas are acceptable only when they serve the composition.",
    "- If excluding a major intervention such as an area rug, secondary seating, console/storage furniture, major artwork, or major lighting, negativeDirection must explain why that specific intervention would weaken this exact room.",
    "NORTH + NEIGHBOR",
    rules.houseStyle,
    `Quality: ${rules.visualQuality}`,
    "EARTHY MODERN",
    `Design thesis: ${rules.designThesis}`,
    `${freshCatalogPolicy ? "Design preferences, only when achievable with actual catalog products; never mandatory accessory quotas" : "Required signals"}: ${rules.requiredSignals.join("; ")}`,
    `Palette and materials: ${rules.paletteMaterials.join("; ")}`,
    `Forms: ${rules.forms.join("; ")}`,
    `Avoid: ${rules.styleAvoid.join("; ")}`,
    "CUSTOMER CONTEXT",
    JSON.stringify({
      requestedRoomType: input.roomType,
      customerRequest: input.customerRequest ?? null,
      moodId: input.moodId ?? rules.defaultMoodId,
      ...(freshCatalogPolicy ? { furnishingPolicy: "new-job-fresh-catalog-only" } : {}),
    }),
    "STRUCTURED ROOM ANALYSIS — objective source facts",
    JSON.stringify(freshCatalogPolicy
      ? architectureOnlyRoomAnalysis(input.roomAnalysis) : input.roomAnalysis),
    ...(freshCatalogPolicy ? [
      "CATALOG-BACKED FURNISHING BRIEF — opportunities, not mandatory accessory quotas",
      JSON.stringify(input.furnishingBrief ?? null),
      "FIT UNCERTAINTY AND SPECIFIC MEASUREMENT REQUESTS",
      JSON.stringify(input.fitAssessment ?? null),
    ] : []),
    "ELIGIBLE CATALOG CANDIDATES — these are the only shoppable product identities",
    JSON.stringify(input.eligibleCatalogCandidates.map(designDirectorCatalogFacts)),
    "OUTPUT",
    "Return only the compact DesignDirectorPlan JSON. Do not emit coordinates, regions, dimensions, evidence IDs, search terms, filler IDs, internal role IDs, scene graphs, composition bookkeeping, or commentary.",
  ].join("\n");
}

export function buildDesignDirectorV2UserContent(
  input: DesignDirectorV2Input,
  exemplars?: LoadedDesignQualityExemplars,
): unknown[] {
  const content: unknown[] = [
    {
      type: "text",
      text: input.freshCatalogFurnishing
        ? "IMAGE 1 is the authoritative original room photograph for camera pose/framing and fixed architecture/finishes only. Remove every movable furnishing and decor item; never preserve or match photographed movable contents."
        : "IMAGE 1 is the authoritative original room photograph. Inspect it directly.",
    },
    {
      type: "image_url",
      image_url: { url: input.sourceImageUrl, detail: "high" },
    },
  ];
  if (exemplars) {
    content.push({
      type: "text",
      text: "The following four images are reasoning-only North + Neighbor design-quality exemplars. They have zero source-room, architecture, layout, object, or catalog authority. Extract approximately 3–5 transferable relationships from the set; do not copy their objects or layouts, and keep the extracted principles internal rather than serializing them into the plan.",
    });
    for (const exemplar of exemplars.images) {
      content.push({
        type: "text",
        text: `DESIGN-QUALITY EXEMPLAR IMAGE ${exemplar.imageNumber}: reasoning reference only; never send this image to a renderer.`,
      });
      content.push({
        type: "image_url",
        image_url: { url: exemplar.dataUrl, detail: "high" },
      });
    }
  }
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
    text: input.freshCatalogFurnishing
      ? "Select only referenced eligible catalog products. Add no non-catalog objects, fillers, or photographed movable keeps. Return the strict JSON plan."
      : "Make the complete room decision now and return only the strict JSON plan.",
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

  constructor(
    private readonly exemplars?: LoadedDesignQualityExemplars,
  ) {}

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
          { role: "user", content: buildDesignDirectorV2UserContent(input, this.exemplars) },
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
      pipelineVersion: input.freshCatalogFurnishing ? "v2-fresh" : "v2",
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

let configuredExemplars: LoadedDesignQualityExemplars | undefined;

export function configureDesignDirectorV2Exemplars(
  exemplars: LoadedDesignQualityExemplars,
): void {
  if (!isApprovedDesignQualityExemplarLoad(exemplars)) {
    throw new Error(
      "Design Director V2 startup configuration rejected: exemplars must come from the approved local-media loader",
    );
  }
  configuredExemplars = exemplars;
}

export function designDirectorV2ExemplarProviderReadiness(): {
  ready: boolean;
  approvedImageCount: number;
  error?: string;
} {
  if (!configuredExemplars || !isApprovedDesignQualityExemplarLoad(configuredExemplars)) {
    return {
      ready: false,
      approvedImageCount: 0,
      error: "Approved design-quality exemplars were not loaded and configured",
    };
  }
  return {
    ready: true,
    approvedImageCount: configuredExemplars.images.length,
  };
}

/**
 * Safe health/status introspection. This reports only local startup
 * configuration and never constructs or calls a model provider.
 */
export function getConfiguredExemplarsReadiness(): {
  loaded: boolean;
  count: number;
} {
  if (!configuredExemplars || !isApprovedDesignQualityExemplarLoad(configuredExemplars)) {
    return { loaded: false, count: 0 };
  }
  return { loaded: true, count: configuredExemplars.images.length };
}

export function configuredDesignDirectorV2Provider(): DesignDirectorV2Provider {
  if (!configuredExemplars || !isApprovedDesignQualityExemplarLoad(configuredExemplars)) {
    throw new Error(
      "Design Director V2 startup configuration is incomplete: approved design-quality exemplars were not loaded",
    );
  }
  return new OpenAiDesignDirectorV2Provider(configuredExemplars);
}