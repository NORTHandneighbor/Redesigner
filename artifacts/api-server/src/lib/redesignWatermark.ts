import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const WATERMARK_PATH = path.resolve(
  process.cwd(),
  "../../attached_assets/ChatGPT_Image_Aug_25,_2026_at_10_36_08_AM_1787765052550.png",
);

const watermarkSources = new Map<number, Promise<Buffer>>();

async function getTransparentWatermark(width: number): Promise<Buffer> {
  const resized = await sharp(WATERMARK_PATH)
    .resize(width, width, { fit: "contain" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = resized.data;

  // The attached file is a transparent mark shown over a checkerboard. Make
  // near-white checkerboard pixels transparent while retaining the gold mark.
  for (let i = 0; i < pixels.length; i += 4) {
    const darkestChannel = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
    pixels[i + 3] = Math.max(0, Math.min(220, (247 - darkestChannel) * 7));
  }

  return sharp(pixels, {
    raw: { width: resized.info.width, height: resized.info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

async function loadWatermark(width: number): Promise<Buffer> {
  const cached = watermarkSources.get(width);
  if (cached) return cached;
  const source = fs.access(WATERMARK_PATH).then(() => getTransparentWatermark(width));
  watermarkSources.set(width, source);
  try {
    return await source;
  } catch (error) {
    watermarkSources.delete(width);
    throw error;
  }
}

/** Add the North + Neighbor mark and preserve the full-resolution master losslessly. */
export async function applyRedesignWatermark(input: Buffer): Promise<Buffer> {
  const image = sharp(input);
  const metadata = await image.metadata();
  if (!metadata.width || !metadata.height) {
    throw new Error("Generated redesign has no measurable image dimensions");
  }

  const markWidth = Math.max(96, Math.min(180, Math.round(metadata.width * 0.16)));
  const mark = await loadWatermark(markWidth);
  const margin = Math.max(18, Math.round(metadata.width * 0.025));

  return image
    .composite([{
      input: mark,
      left: margin,
      top: Math.max(0, metadata.height - markWidth - margin),
    }])
    .png({ compressionLevel: 6, adaptiveFiltering: true })
    .toBuffer();
}