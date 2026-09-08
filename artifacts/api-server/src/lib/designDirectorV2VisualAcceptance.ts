export const V2_VISUAL_ACCEPTANCE_MODEL = "gpt-5.6-terra";

export const V2_VISUAL_ACCEPTANCE_CHECK_KEYS = [
  "architectureFidelity",
  "cameraCropFidelity",
  "catalogLampBaseFidelity",
  "catalogLampShadeFidelity",
  "lampComponentsAssembled",
  "existingDeskRetained",
  "monitorAndMonitorArmRetained",
  "replacementTaskChairRealized",
  "lowWalnutCredenzaRealized",
  "credenzaPlacement",
  "largeVerticalAbstractArtworkRealized",
  "tallOliveTreeRealized",
  "articulatedTaskLampRealized",
  "ringLightRemoved",
  "workstationDecluttered",
  "printerSuppliesDiscreet",
  "cablesConcealed",
  "rightSideCirculationPreserved",
  "paneledWallSubstantiallyExposed",
  "noAreaRug",
  "noCeilingFixture",
] as const;

export const V2_SUPPORTING_DESIGN_KEYS = [
  "credenza",
  "artwork",
  "oliveTree",
  "taskChair",
  "taskLamp",
  "credenzaStyling",
] as const;

export type V2VisualAcceptanceCheckKey =
  (typeof V2_VISUAL_ACCEPTANCE_CHECK_KEYS)[number];
export type V2SupportingDesignKey =
  (typeof V2_SUPPORTING_DESIGN_KEYS)[number];
export type V2VisualFindingStatus = "pass" | "partial" | "fail" | "uncertain";

export interface V2VisualFinding {
  status: V2VisualFindingStatus;
  score: number;
  rationale: string;
}

export interface V2VisualAcceptanceAssessment {
  checks: Record<V2VisualAcceptanceCheckKey, V2VisualFinding>;
  holisticAssessment: {
    perceivedPrimaryStyle: string;
    earthyModernConfidence: number;
    compositionStyleScore: number;
    wholeRoomFeelsResolved: boolean;
    visualBlankSpaceAssessment: {
      status: "intentional" | "under_designed";
      rationale: string;
    };
    supportingDesignRealization: Record<V2SupportingDesignKey, V2VisualFinding>;
  };
  rightSideBalanceAssessment: {
    visuallyBalanced: boolean;
    rationale: string;
  };
}

export interface V2VisualAcceptanceInput {
  originalImageUrl: string;
  generatedImageDataUrl: string;
  lampBaseUrl: string;
  lampShadeUrl: string;
  approvedPrompt: string;
}

const FINDING_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["status", "score", "rationale"],
  properties: {
    status: {
      type: "string",
      enum: ["pass", "partial", "fail", "uncertain"],
    },
    score: { type: "number", minimum: 0, maximum: 100 },
    rationale: { type: "string" },
  },
} as const;

export function buildV2VisualAcceptanceJsonSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["checks", "holisticAssessment", "rightSideBalanceAssessment"],
    properties: {
      checks: {
        type: "object",
        additionalProperties: false,
        required: [...V2_VISUAL_ACCEPTANCE_CHECK_KEYS],
        properties: Object.fromEntries(
          V2_VISUAL_ACCEPTANCE_CHECK_KEYS.map((key) => [key, FINDING_SCHEMA]),
        ),
      },
      holisticAssessment: {
        type: "object",
        additionalProperties: false,
        required: [
          "perceivedPrimaryStyle",
          "earthyModernConfidence",
          "compositionStyleScore",
          "wholeRoomFeelsResolved",
          "visualBlankSpaceAssessment",
          "supportingDesignRealization",
        ],
        properties: {
          perceivedPrimaryStyle: { type: "string" },
          earthyModernConfidence: {
            type: "number",
            minimum: 0,
            maximum: 100,
          },
          compositionStyleScore: {
            type: "number",
            minimum: 0,
            maximum: 100,
          },
          wholeRoomFeelsResolved: { type: "boolean" },
          visualBlankSpaceAssessment: {
            type: "object",
            additionalProperties: false,
            required: ["status", "rationale"],
            properties: {
              status: {
                type: "string",
                enum: ["intentional", "under_designed"],
              },
              rationale: { type: "string" },
            },
          },
          supportingDesignRealization: {
            type: "object",
            additionalProperties: false,
            required: [...V2_SUPPORTING_DESIGN_KEYS],
            properties: Object.fromEntries(
              V2_SUPPORTING_DESIGN_KEYS.map((key) => [key, FINDING_SCHEMA]),
            ),
          },
        },
      },
      rightSideBalanceAssessment: {
        type: "object",
        additionalProperties: false,
        required: ["visuallyBalanced", "rationale"],
        properties: {
          visuallyBalanced: { type: "boolean" },
          rationale: { type: "string" },
        },
      },
    },
  };
}

function buildEvaluatorInstructions(approvedPrompt: string): string {
  return [
    "You are a read-only post-render visual acceptance evaluator. Evaluate the supplied render; do not redesign it, propose a replacement design, or generate an image.",
    "The image mapping in this evaluation is deliberately distinct from the renderer mapping:",
    "- Image 1 = authoritative original room photograph.",
    "- Image 2 = generated room render being evaluated.",
    "- Image 3 = exact catalog reference for Ceramic Lamp Base Black.",
    "- Image 4 = exact catalog reference for Burlap Tapered Lamp Shade Brown.",
    "Use only visually supportable evidence. Never claim that a hidden or occluded item was retained. Mark a finding uncertain when visibility is inadequate; in particular, an occluded monitor arm must be uncertain rather than inferred from the approved prompt.",
    "Evaluate every checks field separately. Catalog fidelity applies only to the lamp base and lamp shade reference images. Supporting-design items are evaluated for realization, not catalog fidelity.",
    "Evaluate noAreaRug and noCeilingFixture independently; each passes only when that prohibited addition is absent.",
    "For rightSideBalanceAssessment, judge whether the right side is intentionally designed and visually balanced, not how many objects it contains. Account for composition, scale, visual weight, layering, circulation, exposed paneling, and intentional negative space.",
    "Scores and confidence values must be numbers from 0 through 100. Rationales must be concise, image-grounded, and explicit about uncertainty.",
    "The approved renderer prompt is evidence of requested intent only. It is not evidence that any requested item appears or that any existing item was retained:",
    approvedPrompt,
    "Return only JSON satisfying the response schema.",
  ].join("\n");
}

function buildEvaluatorUserContent(input: V2VisualAcceptanceInput): unknown[] {
  return [
    {
      type: "text",
      text: "Image 1 — ORIGINAL: authoritative original room photograph.",
    },
    {
      type: "image_url",
      image_url: { url: input.originalImageUrl, detail: "high" },
    },
    {
      type: "text",
      text: "Image 2 — GENERATED: post-render room image to evaluate.",
    },
    {
      type: "image_url",
      image_url: { url: input.generatedImageDataUrl, detail: "high" },
    },
    {
      type: "text",
      text: "Image 3 — BASE: exact Ceramic Lamp Base Black catalog reference.",
    },
    {
      type: "image_url",
      image_url: { url: input.lampBaseUrl, detail: "high" },
    },
    {
      type: "text",
      text: "Image 4 — SHADE: exact Burlap Tapered Lamp Shade Brown catalog reference.",
    },
    {
      type: "image_url",
      image_url: { url: input.lampShadeUrl, detail: "high" },
    },
    {
      type: "text",
      text: "Assess the generated image now. Return only the strict JSON assessment.",
    },
  ];
}

function assertExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
  path: string,
): void {
  const actual = Object.keys(value);
  const missing = expected.filter((key) => !actual.includes(key));
  const extra = actual.filter((key) => !expected.includes(key));
  if (missing.length || extra.length) {
    throw new Error(
      `Invalid V2 visual acceptance response at ${path}: missing [${missing.join(", ")}], extra [${extra.join(", ")}]`,
    );
  }
}

function requireObject(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid V2 visual acceptance response at ${path}: expected object`);
  }
  return value as Record<string, unknown>;
}

function requireString(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(
      `Invalid V2 visual acceptance response at ${path}: expected non-empty string`,
    );
  }
  return value;
}

function requireScore(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(
      `Invalid V2 visual acceptance response at ${path}: expected number from 0 to 100`,
    );
  }
  return value;
}

function validateFinding(value: unknown, path: string): V2VisualFinding {
  const finding = requireObject(value, path);
  assertExactKeys(finding, ["status", "score", "rationale"], path);
  const status = finding.status;
  if (!["pass", "partial", "fail", "uncertain"].includes(String(status))) {
    throw new Error(`Invalid V2 visual acceptance response at ${path}.status`);
  }
  return {
    status: status as V2VisualFindingStatus,
    score: requireScore(finding.score, `${path}.score`),
    rationale: requireString(finding.rationale, `${path}.rationale`),
  };
}

export function validateV2VisualAcceptance(
  value: unknown,
): V2VisualAcceptanceAssessment {
  const root = requireObject(value, "$");
  assertExactKeys(
    root,
    ["checks", "holisticAssessment", "rightSideBalanceAssessment"],
    "$",
  );

  const rawChecks = requireObject(root.checks, "$.checks");
  assertExactKeys(rawChecks, V2_VISUAL_ACCEPTANCE_CHECK_KEYS, "$.checks");
  const checks = Object.fromEntries(
    V2_VISUAL_ACCEPTANCE_CHECK_KEYS.map((key) => [
      key,
      validateFinding(rawChecks[key], `$.checks.${key}`),
    ]),
  ) as Record<V2VisualAcceptanceCheckKey, V2VisualFinding>;

  const rawHolistic = requireObject(
    root.holisticAssessment,
    "$.holisticAssessment",
  );
  assertExactKeys(
    rawHolistic,
    [
      "perceivedPrimaryStyle",
      "earthyModernConfidence",
      "compositionStyleScore",
      "wholeRoomFeelsResolved",
      "visualBlankSpaceAssessment",
      "supportingDesignRealization",
    ],
    "$.holisticAssessment",
  );
  if (typeof rawHolistic.wholeRoomFeelsResolved !== "boolean") {
    throw new Error(
      "Invalid V2 visual acceptance response at $.holisticAssessment.wholeRoomFeelsResolved",
    );
  }

  const rawBlankSpace = requireObject(
    rawHolistic.visualBlankSpaceAssessment,
    "$.holisticAssessment.visualBlankSpaceAssessment",
  );
  assertExactKeys(
    rawBlankSpace,
    ["status", "rationale"],
    "$.holisticAssessment.visualBlankSpaceAssessment",
  );
  if (!["intentional", "under_designed"].includes(String(rawBlankSpace.status))) {
    throw new Error(
      "Invalid V2 visual acceptance response at $.holisticAssessment.visualBlankSpaceAssessment.status",
    );
  }

  const rawSupporting = requireObject(
    rawHolistic.supportingDesignRealization,
    "$.holisticAssessment.supportingDesignRealization",
  );
  assertExactKeys(
    rawSupporting,
    V2_SUPPORTING_DESIGN_KEYS,
    "$.holisticAssessment.supportingDesignRealization",
  );
  const supportingDesignRealization = Object.fromEntries(
    V2_SUPPORTING_DESIGN_KEYS.map((key) => [
      key,
      validateFinding(
        rawSupporting[key],
        `$.holisticAssessment.supportingDesignRealization.${key}`,
      ),
    ]),
  ) as Record<V2SupportingDesignKey, V2VisualFinding>;

  const rawBalance = requireObject(
    root.rightSideBalanceAssessment,
    "$.rightSideBalanceAssessment",
  );
  assertExactKeys(
    rawBalance,
    ["visuallyBalanced", "rationale"],
    "$.rightSideBalanceAssessment",
  );
  if (typeof rawBalance.visuallyBalanced !== "boolean") {
    throw new Error(
      "Invalid V2 visual acceptance response at $.rightSideBalanceAssessment.visuallyBalanced",
    );
  }

  return {
    checks,
    holisticAssessment: {
      perceivedPrimaryStyle: requireString(
        rawHolistic.perceivedPrimaryStyle,
        "$.holisticAssessment.perceivedPrimaryStyle",
      ),
      earthyModernConfidence: requireScore(
        rawHolistic.earthyModernConfidence,
        "$.holisticAssessment.earthyModernConfidence",
      ),
      compositionStyleScore: requireScore(
        rawHolistic.compositionStyleScore,
        "$.holisticAssessment.compositionStyleScore",
      ),
      wholeRoomFeelsResolved: rawHolistic.wholeRoomFeelsResolved,
      visualBlankSpaceAssessment: {
        status: rawBlankSpace.status as "intentional" | "under_designed",
        rationale: requireString(
          rawBlankSpace.rationale,
          "$.holisticAssessment.visualBlankSpaceAssessment.rationale",
        ),
      },
      supportingDesignRealization,
    },
    rightSideBalanceAssessment: {
      visuallyBalanced: rawBalance.visuallyBalanced,
      rationale: requireString(
        rawBalance.rationale,
        "$.rightSideBalanceAssessment.rationale",
      ),
    },
  };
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
  return typeof content === "string" ? content : "";
}

function validateInput(input: V2VisualAcceptanceInput): void {
  for (const key of [
    "originalImageUrl",
    "generatedImageDataUrl",
    "lampBaseUrl",
    "lampShadeUrl",
    "approvedPrompt",
  ] as const) {
    if (typeof input?.[key] !== "string" || !input[key].trim()) {
      throw new Error(`V2 visual acceptance requires a non-empty ${key}`);
    }
  }
}

export async function assessV2VisualAcceptance(
  input: V2VisualAcceptanceInput,
): Promise<V2VisualAcceptanceAssessment> {
  validateInput(input);
  const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!token || !baseUrl) {
    throw new Error("Managed OpenAI visual acceptance provider is not configured");
  }

  const response = await fetch(
    `${baseUrl.replace(/\/$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: V2_VISUAL_ACCEPTANCE_MODEL,
        messages: [
          {
            role: "system",
            content: buildEvaluatorInstructions(input.approvedPrompt),
          },
          { role: "user", content: buildEvaluatorUserContent(input) },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "design_director_v2_visual_acceptance",
            strict: true,
            schema: buildV2VisualAcceptanceJsonSchema(),
          },
        },
        max_completion_tokens: 6_000,
      }),
      signal: AbortSignal.timeout(180_000),
    },
  );

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 2_000);
    throw new Error(
      `V2 visual acceptance provider unavailable (${response.status}): ${detail}`,
    );
  }

  const raw = responseText(await response.json())
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!raw) {
    throw new Error("V2 visual acceptance provider returned empty content");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `V2 visual acceptance provider returned invalid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  return validateV2VisualAcceptance(parsed);
}