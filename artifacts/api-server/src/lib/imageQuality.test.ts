import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { ImageQualityError, validateGeneratedImage } from "./imageQuality.js";

async function splitImage(width = 1024, height = 1024): Promise<Buffer> {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = x < width / 2 ? 30 : 225;
      const offset = (y * width + x) * 3;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
    }
  }
  return sharp(data, { raw: { width, height, channels: 3 } }).webp({ lossless: true }).toBuffer();
}

describe("validateGeneratedImage", () => {
  it("accepts a decodable high-resolution image without changing its bytes", async () => {
    const buffer = await splitImage();
    const metrics = await validateGeneratedImage(buffer);
    expect(metrics).toMatchObject({ width: 1024, height: 1024, pixels: 1_048_576 });
    expect(metrics.focusVariance).toBeGreaterThan(12);
    expect(metrics.generationQualityScore).toBeGreaterThanOrEqual(55);
  });

  it("rejects corrupt image bytes", async () => {
    await expect(validateGeneratedImage(Buffer.from("not an image"))).rejects.toMatchObject({
      reason: "corrupt",
    });
  });

  it("rejects low-resolution output", async () => {
    await expect(validateGeneratedImage(await splitImage(640, 640))).rejects.toMatchObject({
      reason: "low_resolution",
    });
  });

  it("rejects an abnormally flat blurred output", async () => {
    const flat = await sharp({
      create: { width: 1024, height: 1024, channels: 3, background: "#aaa" },
    }).png().toBuffer();
    await expect(validateGeneratedImage(flat)).rejects.toBeInstanceOf(ImageQualityError);
    await expect(validateGeneratedImage(flat)).rejects.toMatchObject({ reason: "extreme_blur" });
  });

  it("rejects a decodable high-resolution image whose detail has been heavily blurred", async () => {
    const blurred = await sharp(await splitImage())
      .blur(8)
      .png()
      .toBuffer();
    await expect(validateGeneratedImage(blurred)).rejects.toMatchObject({ reason: "low_detail" });
  });

  it("rejects a washed-out low-contrast image even when it contains some edges", async () => {
    const data = Buffer.alloc(1024 * 1024 * 3);
    for (let y = 0; y < 1024; y += 1) {
      for (let x = 0; x < 1024; x += 1) {
        const value = 202 + ((x + y) % 7);
        data.fill(value, (y * 1024 + x) * 3, (y * 1024 + x) * 3 + 3);
      }
    }
    const washedOut = await sharp(data, { raw: { width: 1024, height: 1024, channels: 3 } }).png().toBuffer();
    await expect(validateGeneratedImage(washedOut)).rejects.toMatchObject({
      reason: expect.stringMatching(/low_detail|washed_out/),
    });
  });
});