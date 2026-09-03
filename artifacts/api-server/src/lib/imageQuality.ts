import sharp from "sharp";

export type ImageQualityReason =
  | "corrupt"
  | "low_resolution"
  | "extreme_aspect_ratio"
  | "extreme_blur";

export class ImageQualityError extends Error {
  readonly reason: ImageQualityReason;
  readonly userMessage =
    "The generated image did not meet the required quality standard. Please regenerate the design.";

  constructor(reason: ImageQualityReason, detail: string) {
    super(detail);
    this.name = "ImageQualityError";
    this.reason = reason;
  }
}

export interface ImageQualityMetrics {
  width: number;
  height: number;
  pixels: number;
  aspectRatio: number;
  focusVariance: number;
}

function laplacianVariance(pixels: Buffer, width: number, height: number): number {
  let count = 0;
  let sum = 0;
  let sumSquares = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const value =
        (4 * pixels[i]) -
        pixels[i - 1] -
        pixels[i + 1] -
        pixels[i - width] -
        pixels[i + width];
      count += 1;
      sum += value;
      sumSquares += value * value;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  return Math.max(0, (sumSquares / count) - (mean * mean));
}

/** Decode the complete image and reject only deterministic or extreme defects. */
export async function validateGeneratedImage(buffer: Buffer): Promise<ImageQualityMetrics> {
  try {
    const image = sharp(buffer, { failOn: "error", animated: false });
    const metadata = await image.metadata();
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (!width || !height) {
      throw new ImageQualityError("corrupt", "Generated image has no measurable dimensions");
    }
    if (width < 768 || height < 768 || width * height < 800_000) {
      throw new ImageQualityError(
        "low_resolution",
        `Generated image is below the minimum master resolution (${width}x${height})`,
      );
    }
    const aspectRatio = Math.max(width / height, height / width);
    if (aspectRatio > 3) {
      throw new ImageQualityError("extreme_aspect_ratio", `Generated image has an invalid aspect ratio (${aspectRatio})`);
    }

    // Force a complete decode. Measuring a small grayscale copy avoids holding
    // another full-resolution raw frame while still detecting near-flat output.
    const decoded = await image
      .clone()
      .greyscale()
      .resize(256, 256, { fit: "inside", withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const focusVariance = laplacianVariance(decoded.data, decoded.info.width, decoded.info.height);
    if (focusVariance < 1) {
      throw new ImageQualityError("extreme_blur", `Generated image focus variance is abnormally low (${focusVariance})`);
    }
    return { width, height, pixels: width * height, aspectRatio, focusVariance };
  } catch (error) {
    if (error instanceof ImageQualityError) throw error;
    throw new ImageQualityError("corrupt", `Generated image could not be decoded: ${String(error)}`);
  }
}