import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { PipelineLogger } from "./interiorRestyle.js";
import {
  buildDesignDirectorPlanJsonSchema,
  validateDesignDirectorPlan,
  type DesignDirectorPlan,
} from "./designDirectorPlanV2.js";
import {
  buildDesignDirectorV2Prompt,
  designDirectorCatalogFacts,
  OPENAI_DESIGN_DIRECTOR_V2_MODEL,
  type DesignDirectorV2Input,
} from "./designDirectorProviderV2.js";

export const DESIGN_QUALITY_EXEMPLAR_GUIDANCE = `The additional North + Neighbor reference images collectively demonstrate
the target level of design quality.

Study them as a set rather than copying any single image.

Infer the recurring design principles that make these rooms feel complete,
sophisticated, residential, collected and professionally designed.

Pay particular attention to:

- visual hierarchy
- spatial layering
- foreground, middle-ground and background relationships
- furniture scale and proportion
- balance of substantial and delicate forms
- softness versus hard surfaces
- material and texture relationships
- asymmetry
- art scale and placement
- greenery and organic form
- lighting atmosphere
- styling restraint and richness
- intentional negative space
- visual weight across the complete photograph

Do not copy furniture, architecture, layouts, colors or individual objects
merely because they appear in an exemplar.

Do not force every observed principle into every room.

Determine which principles are appropriate for the actual source room.

Design the strongest North + Neighbor room possible while preserving the
source room's authoritative architecture and satisfying its real functional
requirements.

Catalog products are commercial opportunities, not the complete furnishing
vocabulary of the design.

Select catalog products when they genuinely improve the room.

Use non-shoppable supporting furnishings, art, textiles, greenery, lighting,
accessories and decor when they are needed to complete the composition.

Do not leave a room sparse simply because the catalog lacks an appropriate
supporting item.

Do not maximize object count or fill every empty surface. Negative space is
valuable when it is intentional and compositionally useful.

Before finalizing the plan, mentally compare the proposed finished room
against the quality represented by the exemplar set.

Ask:

"Does this feel like the same caliber of professionally designed interior,
adapted intelligently to this specific room?"

If not, improve the design before returning the final DesignDirectorPlan.`;

export const DESIGN_QUALITY_EXEMPLARS = [
  {
    imageNumber: 2,
    path: "design-references/nn-quality-reference-01.png",
    sha256: "32d7c53a566c1eca4ec2c4a0353feaf30d09a8b06c2b70adff81ff6510fe1651",
    dimensions: { width: 1254, height: 1254 },
  },
  {
    imageNumber: 3,
    path: "design-references/nn-quality-reference-02.png",
    sha256: "c1e5dc766367f7e4ff0b41f7e6ae891e867d484317e02c26b623f75fd965dd5c",
    dimensions: { width: 1448, height: 1086 },
  },
  {
    imageNumber: 4,
    path: "design-references/nn-quality-reference-03.png",
    sha256: "d4e0b1cb649d951eec6378acee511dbc0a052cae5da31e7f06efcb3ee0d76a29",
    dimensions: { width: 1254, height: 1254 },
  },
  {
    imageNumber: 5,
    path: "design-references/nn-quality-reference-04.png",
    sha256: "34f9f20ed5fd694bb96152589df5f2ddb92669201d30ddada9381bbdcf1a0c16",
    dimensions: { width: 1402, height: 1122 },
  },
] as const;

export interface ExperimentReferenceManifestEntry {
  imageNumber: number;
  role: "authoritative-original-room" | "design-quality-exemplar" | "catalog-candidate-reference";
  kind: "original-room" | "design-quality-exemplar" | "catalog-candidate";
  label: string;
  authority: "sole-source-room-authority" | "zero-authority" | "product-identity-only";
  exactPath: string | null;
  sha256: string | null;
  dimensions: { width: number; height: number } | null;
  productId?: string;
}

export interface LoadedDesignQualityExemplars {
  manifest: ExperimentReferenceManifestEntry[];
  images: Array<{ dataUrl: string; imageNumber: number }>;
}

function pngDimensions(buffer: Buffer): { width: number; height: number } {
  const pngSignature = "89504e470d0a1a0a";
  if (buffer.length < 24 || buffer.subarray(0, 8).toString("hex") !== pngSignature) {
    throw new Error("Design-quality exemplar is not a valid PNG");
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export async function loadDesignQualityExemplars(
  workspaceRoot: string,
): Promise<LoadedDesignQualityExemplars> {
  const manifest: ExperimentReferenceManifestEntry[] = [];
  const images: Array<{ dataUrl: string; imageNumber: number }> = [];
  for (const expected of DESIGN_QUALITY_EXEMPLARS) {
    const exactPath = path.resolve(workspaceRoot, expected.path);
    let buffer: Buffer;
    try {
      buffer = await fs.readFile(exactPath);
    } catch (error) {
      throw new Error(
        `Design-quality exemplar startup configuration missing: ${expected.path}`,
        { cause: error },
      );
    }
    const sha256 = createHash("sha256").update(buffer).digest("hex");
    const dimensions = pngDimensions(buffer);
    if (sha256 !== expected.sha256) {
      throw new Error(`Exemplar hash drift at ${expected.path}: ${sha256}`);
    }
    if (
      dimensions.width !== expected.dimensions.width ||
      dimensions.height !== expected.dimensions.height
    ) {
      throw new Error(
        `Exemplar dimension drift at ${expected.path}: ${dimensions.width}x${dimensions.height}`,
      );
    }
    manifest.push({
      imageNumber: expected.imageNumber,
      role: "design-quality-exemplar",
      kind: "design-quality-exemplar",
      label: `IMAGE ${expected.imageNumber} — North + Neighbor design-quality exemplar; zero source-room or architectural authority`,
      authority: "zero-authority",
      exactPath: expected.path,
      sha256,
      dimensions,
    });
    images.push({
      imageNumber: expected.imageNumber,
      dataUrl: `data:image/png;base64,${buffer.toString("base64")}`,
    });
  }
  return { manifest, images };
}

export interface DesignDirectorV2ExemplarExperimentInput extends DesignDirectorV2Input {
  sourceImagePath: string;
}

export interface DesignDirectorV2ExemplarExperimentResult {
  plan: DesignDirectorPlan;
  provider: string;
  latencyMs: number;
  callCount: 1;
  referenceManifest: ExperimentReferenceManifestEntry[];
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
          : ""
    ).join("");
  }
  return String(content ?? "");
}

export class OpenAiDesignDirectorV2ExemplarExperimentProvider {
  readonly id = `openai/${OPENAI_DESIGN_DIRECTOR_V2_MODEL}`;

  constructor(
    private readonly exemplars: LoadedDesignQualityExemplars,
  ) {}

  async createPlan(
    input: DesignDirectorV2ExemplarExperimentInput,
    log: PipelineLogger,
  ): Promise<DesignDirectorV2ExemplarExperimentResult> {
    const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    if (!token || !baseUrl) {
      throw new Error("Managed OpenAI multimodal provider is not configured");
    }
    const eligibleIds = input.eligibleCatalogCandidates.flatMap((candidate) =>
      candidate.id ? [candidate.id] : []);
    const manifest: ExperimentReferenceManifestEntry[] = [{
      imageNumber: 1,
      role: "authoritative-original-room",
      kind: "original-room",
      label: "IMAGE 1 — authoritative original customer room photograph",
      authority: "sole-source-room-authority",
      exactPath: input.sourceImagePath,
      sha256: null,
      dimensions: null,
    }, ...this.exemplars.manifest];
    const userContent: unknown[] = [
      {
        type: "text",
        text: "IMAGE 1 is the authoritative original customer room and the sole authority for camera, perspective, crop, architecture, walls, openings, ceiling, built-ins, millwork geometry, and existing-room conditions.",
      },
      { type: "image_url", image_url: { url: input.sourceImageUrl, detail: "high" } },
    ];
    for (const exemplar of this.exemplars.images) {
      userContent.push({
        type: "text",
        text: `IMAGE ${exemplar.imageNumber} is kind=design-quality-exemplar. It has zero source-room, camera, perspective, crop, architectural, layout, object, or catalog authority.`,
      });
      userContent.push({
        type: "image_url",
        image_url: { url: exemplar.dataUrl, detail: "high" },
      });
    }
    let imageNumber = 6;
    for (const candidate of input.eligibleCatalogCandidates) {
      const imageUrl = candidate.primaryReferenceImage?.url ?? candidate.imageUrls?.[0];
      if (!candidate.id || !imageUrl) continue;
      const label =
        `IMAGE ${imageNumber} — CATALOG CANDIDATE REFERENCE; product identity only; exact productId=${candidate.id}; name=${candidate.name}; category=${candidate.category}; not a design-quality exemplar and no source-room authority`;
      userContent.push({ type: "text", text: label });
      userContent.push({
        type: "image_url",
        image_url: { url: imageUrl, detail: "high" },
      });
      manifest.push({
        imageNumber,
        role: "catalog-candidate-reference",
        kind: "catalog-candidate",
        label,
        authority: "product-identity-only",
        exactPath: null,
        sha256: null,
        dimensions: null,
        productId: candidate.id,
      });
      imageNumber += 1;
    }
    userContent.push({
      type: "text",
      text: "Make the complete room decision now and return only the strict JSON plan.",
    });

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
          {
            role: "system",
            content: `${buildDesignDirectorV2Prompt(input)}\nVISUAL-EXEMPLAR GUIDANCE — EXPERIMENT ONLY\n${DESIGN_QUALITY_EXEMPLAR_GUIDANCE}`,
          },
          { role: "user", content: userContent },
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
      const detail = (await response.text()).slice(0, 2_000);
      throw new Error(
        `Design Director V2 exemplar experiment unavailable (${response.status}): ${detail}`,
      );
    }
    const raw = responseText(await response.json())
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const plan = validateDesignDirectorPlan(JSON.parse(raw), eligibleIds);
    const latencyMs = Date.now() - startedAt;
    log.info({
      experiment: "v2-multi-image-visual-exemplars",
      provider: this.id,
      latencyMs,
      callCount: 1,
      catalogFacts: input.eligibleCatalogCandidates.map(designDirectorCatalogFacts),
    }, "Completed the one-call Design Director V2 exemplar experiment");
    return {
      plan,
      provider: this.id,
      latencyMs,
      callCount: 1,
      referenceManifest: manifest,
    };
  }
}