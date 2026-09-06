import sharp from "sharp";
import type { CatalogPromptItem, PipelineLogger } from "./interiorRestyle.js";

const MAX_PRODUCTS = 8;
const MIN_IDENTITY_CONFIDENCE = 0.75;

const PRESENCE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["results"],
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["productId", "present", "confidence", "evidence"],
        properties: {
          productId: { type: "string" },
          present: { type: "boolean" },
          confidence: { type: "number", minimum: 0, maximum: 1 },
          evidence: { type: "string", maxLength: 500 },
        },
      },
    },
  },
} as const;

export interface ProductPresenceFinding {
  productId: string;
  present: boolean;
  confidence: number;
  evidence: string;
}

export interface ProductPresenceVerificationResult {
  outcome: "verified" | "unavailable" | "error" | "malformed" | "no-reference-images";
  findings: ProductPresenceFinding[];
  verifiedItems: CatalogPromptItem[];
}

function isShoppable(item: CatalogPromptItem): boolean {
  return !item.isPlaceholder && item.shoppable !== false && typeof item.id === "string";
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) =>
    typeof part === "string" ? part
      : part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
        ? (part as { text: string }).text
        : "",
  ).join("");
}

function rejectedFindings(items: CatalogPromptItem[]): ProductPresenceFinding[] {
  return items
    .filter(isShoppable)
    .map((item) => ({
      productId: item.id!,
      present: false,
      confidence: 0,
      evidence: "No primary reference image available for verification.",
    }));
}

function logOutcome(
  log: PipelineLogger | undefined,
  result: ProductPresenceVerificationResult,
): void {
  // Deliberately log only IDs and verdict metadata: never image URLs/data URLs.
  log?.info({
    outcome: result.outcome,
    findings: result.findings.map(({ productId, present, confidence }) => ({
      productId, present, confidence,
    })),
    verifiedProductIds: result.verifiedItems.map((item) => item.id),
  }, "Product presence verification completed");
}

/**
 * Verifies that the exact catalog products survived into the final render.
 * This is diagnostic evidence only. The accepted render's immutable catalog
 * selection owns Shop the Look membership, so provider failure here must not
 * erase retailer links.
 */
export async function verifyProductPresence(
  finalImage: Buffer,
  products: CatalogPromptItem[],
  log?: PipelineLogger,
): Promise<ProductPresenceVerificationResult> {
  const shoppable = products.filter(isShoppable);
  const candidates = shoppable
    .filter((item) => typeof item.imageUrls?.[0] === "string" && item.imageUrls[0].length > 0)
    .slice(0, MAX_PRODUCTS);
  const withoutReference = shoppable.filter((item) => !candidates.includes(item));

  if (candidates.length === 0) {
    const result: ProductPresenceVerificationResult = {
      outcome: "no-reference-images",
      findings: rejectedFindings(withoutReference),
      verifiedItems: [],
    };
    logOutcome(log, result);
    return result;
  }

  const token = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!token || !baseUrl) {
    const result: ProductPresenceVerificationResult = {
      outcome: "unavailable",
      findings: rejectedFindings(shoppable),
      verifiedItems: [],
    };
    logOutcome(log, result);
    return result;
  }

  try {
    const finalJpeg = await sharp(finalImage)
      .rotate()
      .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    const finalDataUrl = `data:image/jpeg;base64,${finalJpeg.toString("base64")}`;
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-5.4-mini",
        messages: [{
          role: "user",
          content: [
            {
              type: "text",
              text: "Verify product identity, not merely category. IMAGE 1 is the final room render. Each following image is the primary reference for the named catalog product. For every listed product, return present=true only when the exact product identity is visibly present in the final room; use confidence 0 to 1 and concise visual evidence. Return one result for every product.",
            },
            { type: "image_url", image_url: { url: finalDataUrl } },
            ...candidates.flatMap((item) => [
              { type: "text" as const, text: `Product ${item.id}: ${item.name} (${item.category})` },
              { type: "image_url" as const, image_url: { url: item.imageUrls![0] } },
            ]),
          ],
        }],
        response_format: {
          type: "json_schema",
          json_schema: { name: "product_presence_verification", strict: true, schema: PRESENCE_SCHEMA },
        },
        temperature: 0,
        max_completion_tokens: 1200,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`presence provider returned ${response.status}`);
    const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
    const parsed = JSON.parse(contentText(payload.choices?.[0]?.message?.content)
      .replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, ""));
    if (!parsed || !Array.isArray(parsed.results)) throw new Error("invalid presence result");

    const byId = new Map<string, ProductPresenceFinding>();
    for (const raw of parsed.results) {
      if (!raw || typeof raw !== "object") throw new Error("invalid presence finding");
      const finding = raw as Record<string, unknown>;
      if (typeof finding.productId !== "string" || typeof finding.present !== "boolean" ||
          typeof finding.confidence !== "number" || !Number.isFinite(finding.confidence) ||
          finding.confidence < 0 || finding.confidence > 1 || typeof finding.evidence !== "string" ||
          !candidates.some((item) => item.id === finding.productId) || byId.has(finding.productId)) {
        throw new Error("invalid presence finding");
      }
      byId.set(finding.productId, {
        productId: finding.productId, present: finding.present,
        confidence: finding.confidence, evidence: finding.evidence.slice(0, 500),
      });
    }
    if (byId.size !== candidates.length) throw new Error("incomplete presence result");

    const findings = [
      ...candidates.map((item) => byId.get(item.id!)!),
      ...rejectedFindings(withoutReference),
    ];
    const verifiedIds = new Set(findings
      .filter((finding) => finding.present && finding.confidence >= MIN_IDENTITY_CONFIDENCE)
      .map((finding) => finding.productId));
    const result: ProductPresenceVerificationResult = {
      outcome: "verified",
      findings,
      verifiedItems: candidates.filter((item) => verifiedIds.has(item.id!)),
    };
    logOutcome(log, result);
    return result;
  } catch (error) {
    const outcome = error instanceof SyntaxError || (error instanceof Error && error.message.startsWith("invalid")) ||
      (error instanceof Error && error.message === "incomplete presence result")
      ? "malformed"
      : "error";
    const result: ProductPresenceVerificationResult = {
      outcome,
      findings: rejectedFindings(shoppable),
      verifiedItems: [],
    };
    logOutcome(log, result);
    return result;
  }
}