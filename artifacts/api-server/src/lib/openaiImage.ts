/**
 * The sole provider adapter for image creation in North + Neighbor.
 *
 * Every room render and legacy image-processing request must use this module
 * so callers cannot select a different image model.
 */

export const OPENAI_IMAGE_MODEL = "gpt-image-2";
const OPENAI_IMAGE_EDITS_URL = "https://api.openai.com/v1/images/edits";

export type ImageEditSource =
  | string
  | {
      buffer: Buffer;
      contentType: string;
      filename?: string;
    };

export interface GeneratedImage {
  buffer: Buffer;
  contentType: string;
}

export class OpenAiImageError extends Error {
  readonly userMessage: string;

  constructor(userMessage: string, internalDetail?: string) {
    super(internalDetail ?? userMessage);
    this.name = "OpenAiImageError";
    this.userMessage = userMessage;
  }
}

function classifyOpenAiImageFailure(status: number, body: string): OpenAiImageError {
  const lower = body.toLowerCase();
  if (status === 401 || status === 403) {
    return new OpenAiImageError(
      "The AI image service is not configured correctly. Please try again later.",
      `OpenAI image request rejected (${status}): ${body}`,
    );
  }
  if (status === 429) {
    return new OpenAiImageError(
      "The AI image service is busy right now. Please try again in a minute.",
      `OpenAI image request rate-limited: ${body}`,
    );
  }
  if (lower.includes("safety") || lower.includes("content policy") || lower.includes("moderation")) {
    return new OpenAiImageError(
      "Your photo couldn't be processed — the AI flagged it for content safety. Try a different image.",
      `OpenAI image safety response (${status}): ${body}`,
    );
  }
  return new OpenAiImageError(
    "The AI couldn't complete the redesign. Please try again.",
    `OpenAI image request failed (${status}): ${body}`,
  );
}

async function sourceToBlob(source: ImageEditSource, index: number): Promise<{ blob: Blob; filename: string }> {
  if (typeof source !== "string") {
    return {
      blob: new Blob([Uint8Array.from(source.buffer)], { type: source.contentType || "image/jpeg" }),
      filename: source.filename ?? `reference-${index + 1}.jpg`,
    };
  }

  const response = await fetch(source, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    throw new OpenAiImageError(
      "The source photo could not be prepared for AI editing. Please try again.",
      `Could not fetch image reference (${response.status})`,
    );
  }

  const contentType = response.headers.get("content-type")?.split(";")[0] || "image/jpeg";
  if (!contentType.startsWith("image/")) {
    throw new OpenAiImageError(
      "The source photo could not be prepared for AI editing. Please try another image.",
      `Unexpected source image content type: ${contentType}`,
    );
  }

  return {
    blob: new Blob([await response.arrayBuffer()], { type: contentType }),
    filename: `reference-${index + 1}.${contentType.split("/")[1] || "jpg"}`,
  };
}

function decodeImageResult(payload: unknown): { base64?: string; url?: string } | null {
  if (!payload || typeof payload !== "object") return null;
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data) || data.length === 0 || !data[0] || typeof data[0] !== "object") return null;
  const image = data[0] as { b64_json?: unknown; url?: unknown };
  return {
    ...(typeof image.b64_json === "string" ? { base64: image.b64_json } : {}),
    ...(typeof image.url === "string" ? { url: image.url } : {}),
  };
}

/**
 * Edit one room image, optionally with one product reference image. The OpenAI
 * API receives all image references in one request; the restyle pipeline
 * intentionally calls it sequentially so no request supplies multiple product
 * photos alongside the room.
 */
export async function editWithGptImage(
  sources: ImageEditSource[],
  prompt: string,
): Promise<GeneratedImage> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new OpenAiImageError(
      "The AI image service is not configured yet. Please try again later.",
      "OPENAI_API_KEY is not set",
    );
  }
  if (sources.length === 0) {
    throw new Error("At least one image source is required for an image edit");
  }

  const form = new FormData();
  form.set("model", OPENAI_IMAGE_MODEL);
  form.set("prompt", prompt);
  for (const [index, source] of sources.entries()) {
    const { blob, filename } = await sourceToBlob(source, index);
    form.append("image", blob, filename);
  }

  let response: Response;
  try {
    response = await fetch(OPENAI_IMAGE_EDITS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    throw new OpenAiImageError(
      "The AI image service could not be reached. Please try again.",
      `OpenAI image request failed: ${String(error)}`,
    );
  }

  if (!response.ok) {
    throw classifyOpenAiImageFailure(response.status, await response.text());
  }

  const result = decodeImageResult(await response.json());
  if (result?.base64) {
    return { buffer: Buffer.from(result.base64, "base64"), contentType: "image/png" };
  }
  if (result?.url) {
    const output = await fetch(result.url, { signal: AbortSignal.timeout(60_000) });
    if (!output.ok) {
      throw new OpenAiImageError(
        "The AI image service returned an unusable result. Please try again.",
        `OpenAI image output download failed (${output.status})`,
      );
    }
    return {
      buffer: Buffer.from(await output.arrayBuffer()),
      contentType: output.headers.get("content-type")?.split(";")[0] || "image/png",
    };
  }

  throw new OpenAiImageError(
    "The AI image service returned no image. Please try again.",
    "OpenAI image response did not include b64_json or url",
  );
}
