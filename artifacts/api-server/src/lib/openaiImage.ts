/**
 * The sole provider adapter for image creation in North + Neighbor.
 *
 * Every room render and legacy image-processing request must use this module
 * so callers cannot select a different image model.
 */

import sharp from "sharp";

export const OPENAI_IMAGE_MODEL = "openai/gpt-image-2";
export const MAX_PRODUCT_REFERENCES = 7;
const REPLICATE_GPT_IMAGE_URL =
  "https://api.replicate.com/v1/models/openai/gpt-image-2/predictions";
// GPT Image 2's live Replicate schema also offers experimental 4K sizes.
// Use the largest stable 2048-class size nearest the source ratio instead:
// this improves the provider's actual generated detail without upscaling or
// forcing every room into a square crop.
export const SUPPORTED_OUTPUT_SIZES = [
  { value: "2048x2048", ratio: 1 },
  { value: "2048x1152", ratio: 16 / 9 },
  { value: "1152x2048", ratio: 9 / 16 },
  { value: "1536x1152", ratio: 4 / 3 },
  { value: "1152x1536", ratio: 3 / 4 },
  { value: "1536x1024", ratio: 3 / 2 },
  { value: "1024x1536", ratio: 2 / 3 },
] as const;
export type SupportedOutputSize = (typeof SUPPORTED_OUTPUT_SIZES)[number]["value"];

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

/** Evidence hooks never receive authentication headers or credentials. */
export interface ImageRequestEvidenceHooks {
  beforeSubmit?: (request: {
    endpoint: string;
    method: "POST";
    body: string;
  }) => Promise<void>;
  onPrediction?: (prediction: { id: string; status: string }) => Promise<void>;
}

/** The single serializer used by both preflight evidence and actual submission. */
export function serializeImageEditRequest(
  sources: ImageEditSource[],
  prompt: string,
  outputSize: SupportedOutputSize,
): string {
  assertProductReferenceCapacity(Math.max(0, sources.length - 1));
  return JSON.stringify({
    input: {
      prompt,
      input_images: sources.map(sourceToReplicateReference),
      aspect_ratio: outputSize,
      quality: "high",
      number_of_images: 1,
      output_format: "png",
      background: "opaque",
      // GPT Image 2 has no input_fidelity or image-strength control. The model
      // always reads reference photos at high fidelity, so lighting correction
      // must be authorized in the prompt rather than by a preserve parameter.
    },
  });
}

export function assertProductReferenceCapacity(count: number): void {
  if (count > MAX_PRODUCT_REFERENCES)
    throw new OpenAiImageError(
      `This image requires ${count} product-reference photos, exceeding the supported limit of ${MAX_PRODUCT_REFERENCES}. Nothing was discarded; reduce references explicitly or keep the selection without rendering.`,
    );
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
      `Replicate GPT Image 2 request rejected (${status}): ${body}`,
    );
  }
  if (status === 429) {
    return new OpenAiImageError(
      "The AI image service is busy right now. Please try again in a minute.",
      `Replicate GPT Image 2 request rate-limited: ${body}`,
    );
  }
  if (status === 402) {
    return new OpenAiImageError(
      "The AI image service is temporarily unavailable. Please try again later.",
      `Replicate GPT Image 2 quota response: ${body}`,
    );
  }
  if (lower.includes("safety") || lower.includes("content policy") || lower.includes("moderation")) {
    return new OpenAiImageError(
      "Your photo couldn't be processed — the AI flagged it for content safety. Try a different image.",
      `Replicate GPT Image 2 safety response (${status}): ${body}`,
    );
  }
  return new OpenAiImageError(
    "The AI couldn't complete the redesign. Please try again.",
    `Replicate GPT Image 2 request failed (${status}): ${body}`,
  );
}

function sourceToReplicateReference(source: ImageEditSource): string {
  if (typeof source === "string") return source;
  return `data:${source.contentType || "image/jpeg"};base64,${source.buffer.toString("base64")}`;
}

async function orientSource(source: ImageEditSource): Promise<ImageEditSource> {
  if (typeof source === "string") return source;
  try {
    const image = sharp(source.buffer).rotate();
    const metadata = await sharp(source.buffer).metadata();
    if (!metadata.orientation || metadata.orientation === 1) return source;
    return { buffer: await image.png().toBuffer(), contentType: "image/png", filename: source.filename };
  } catch {
    return source;
  }
}

async function sourceBufferForMetadata(source: ImageEditSource): Promise<Buffer> {
  if (typeof source !== "string") return source.buffer;

  const response = await fetch(source, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    throw new OpenAiImageError(
      "The source photo could not be prepared for AI editing. Please try again.",
      `Could not download source image metadata (${response.status})`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

/** Select a provider canvas from the authoritative original, without cropping it. */
export async function outputSizeForSource(source: ImageEditSource): Promise<SupportedOutputSize> {
  try {
    const metadata = await sharp(await sourceBufferForMetadata(source)).metadata();
    if (!metadata.width || !metadata.height) throw new Error("image dimensions unavailable");
    const turned = metadata.orientation !== undefined && metadata.orientation >= 5;
    const width = turned ? metadata.height : metadata.width;
    const height = turned ? metadata.width : metadata.height;
    const sourceRatio = width / height;
    return SUPPORTED_OUTPUT_SIZES.reduce((closest, candidate) =>
      Math.abs(candidate.ratio - sourceRatio) < Math.abs(closest.ratio - sourceRatio)
        ? candidate
        : closest,
    ).value;
  } catch (error) {
    if (error instanceof OpenAiImageError) throw error;
    throw new OpenAiImageError(
      "The source photo could not be prepared for AI editing. Please try another image.",
      `Could not determine source image aspect ratio: ${String(error)}`,
    );
  }
}

type ReplicatePrediction = {
  id: string;
  status: string;
  output?: unknown;
  error?: unknown;
  urls?: { get?: string };
};

function outputUrl(prediction: ReplicatePrediction): string | null {
  const output = Array.isArray(prediction.output) ? prediction.output[0] : prediction.output;
  if (typeof output === "string") return output;
  if (output && typeof output === "object" && typeof (output as { url?: unknown }).url === "string") {
    return (output as { url: string }).url;
  }
  return null;
}

async function waitForOutput(
  prediction: ReplicatePrediction,
  token: string,
  hooks?: ImageRequestEvidenceHooks,
): Promise<string> {
  let current = prediction;
  for (let attempt = 0; attempt < 150; attempt++) {
    if (current.status === "succeeded") {
      const url = outputUrl(current);
      if (url) return url;
      throw new OpenAiImageError(
        "The AI image service returned no image. Please try again.",
        "Replicate GPT Image 2 succeeded without an output URL",
      );
    }
    if (current.status === "failed" || current.status === "canceled") {
      throw new OpenAiImageError(
        "The AI couldn't complete the redesign. Please try again.",
        `Replicate GPT Image 2 prediction ${current.status}: ${String(current.error ?? "unknown error")}`,
      );
    }
    if (!current.urls?.get) {
      throw new OpenAiImageError(
        "The AI image service returned an unusable result. Please try again.",
        "Replicate GPT Image 2 prediction missing polling URL",
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const response = await fetch(current.urls.get, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw classifyOpenAiImageFailure(response.status, await response.text());
    current = await response.json() as ReplicatePrediction;
    await hooks?.onPrediction?.({ id: current.id, status: current.status });
  }
  throw new OpenAiImageError(
    "The AI image service is taking too long. Please try again.",
    "Replicate GPT Image 2 prediction timed out after 5 minutes",
  );
}

/** Edit one room with a bounded set of product references through GPT Image 2. */
export async function editRoomWithReferences(
  roomSource: ImageEditSource,
  productSources: ImageEditSource[],
  prompt: string,
  outputSize?: SupportedOutputSize,
  hooks?: ImageRequestEvidenceHooks,
): Promise<GeneratedImage> {
  assertProductReferenceCapacity(productSources.length);
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) {
    throw new OpenAiImageError(
      "The AI image service is not configured yet. Please try again later.",
      "REPLICATE_API_TOKEN is not set",
    );
  }
  const roomBytes = typeof roomSource === "string"
    ? { buffer: await sourceBufferForMetadata(roomSource), contentType: "image/jpeg" }
    : roomSource;
  const orientedRoom = await orientSource(roomBytes);
  const roomForRequest = typeof roomSource === "string" && orientedRoom === roomBytes ? roomSource : orientedRoom;
  const orientedProducts = await Promise.all(productSources.map(orientSource));
  const inputImages = [roomForRequest, ...orientedProducts];
  const pinnedOutputSize = outputSize ?? await outputSizeForSource(orientedRoom);
  const body = serializeImageEditRequest(inputImages, prompt, pinnedOutputSize);
  // Deliberately outside the transport catch: a failed preflight is NOT a
  // provider failure, and it must stop before fetch. Submit these exact bytes.
  await hooks?.beforeSubmit?.({ endpoint: REPLICATE_GPT_IMAGE_URL, method: "POST", body });
  let response: Response;
  try {
    response = await fetch(REPLICATE_GPT_IMAGE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: "wait=60",
      },
      body,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    throw new OpenAiImageError(
      "The AI image service could not be reached. Please try again.",
      `Replicate GPT Image 2 request failed: ${String(error)}`,
    );
  }

  if (!response.ok) {
    throw classifyOpenAiImageFailure(response.status, await response.text());
  }

  const prediction = await response.json() as ReplicatePrediction;
  await hooks?.onPrediction?.({ id: prediction.id, status: prediction.status });
  const generatedUrl = await waitForOutput(prediction, token, hooks);
  const output = await fetch(generatedUrl, { signal: AbortSignal.timeout(60_000) });
  if (!output.ok) {
    throw new OpenAiImageError(
      "The AI image service returned an unusable result. Please try again.",
      `Replicate GPT Image 2 output download failed (${output.status})`,
    );
  }
  const generated = {
    buffer: Buffer.from(await output.arrayBuffer()),
    contentType: output.headers.get("content-type")?.split(";")[0] || "image/webp",
  };
  return mapOutputToSourceFrame(orientedRoom, generated, pinnedOutputSize);
}

/** Keep the returned image in the uploaded photo's framing and aspect ratio. */
export async function mapOutputToSourceFrame(
  roomSource: ImageEditSource,
  generated: GeneratedImage,
  pinnedSize?: SupportedOutputSize,
): Promise<GeneratedImage> {
  try {
    const source = sharp(await sourceBufferForMetadata(roomSource)).rotate();
    const sourceMeta = await source.metadata();
    const output = sharp(generated.buffer).rotate();
    const outputMeta = await output.metadata();
    if (!sourceMeta.width || !sourceMeta.height || !outputMeta.width || !outputMeta.height) return generated;
    const sourceRatio = sourceMeta.width / sourceMeta.height;
    const outputRatio = outputMeta.width / outputMeta.height;
    let framed = output;
    if (Math.abs(sourceRatio - outputRatio) > 0.01) {
      const cropWidth = outputRatio > sourceRatio
        ? Math.max(1, Math.round(outputMeta.height * sourceRatio))
        : outputMeta.width;
      const cropHeight = outputRatio > sourceRatio
        ? outputMeta.height
        : Math.max(1, Math.round(outputMeta.width / sourceRatio));
      framed = sharp(await framed.png().toBuffer()).extract({
        left: Math.max(0, Math.floor((outputMeta.width - cropWidth) / 2)),
        top: Math.max(0, Math.floor((outputMeta.height - cropHeight) / 2)),
        width: Math.min(cropWidth, outputMeta.width),
        height: Math.min(cropHeight, outputMeta.height),
      });
    }
    const target = pinnedSize?.split("x").map(Number);
    const width = target?.[0] ?? sourceMeta.width;
    const height = target?.[1] ?? sourceMeta.height;
    return {
      buffer: await framed.resize(width, height, { fit: "fill" }).png().toBuffer(),
      contentType: "image/png",
    };
  } catch {
    return generated;
  }
}

/**
 * Compatibility adapter for legacy image operations that already assemble a
 * source array. Room redesigns should call editRoomWithReferences directly.
 */
export async function editWithGptImage(
  sources: ImageEditSource[],
  prompt: string,
  outputSize?: SupportedOutputSize,
): Promise<GeneratedImage> {
  if (sources.length === 0) {
    throw new Error("At least one image source is required for an image edit");
  }
  return editRoomWithReferences(sources[0], sources.slice(1), prompt, outputSize);
}
