import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { applyRedesignWatermark } from "./redesignWatermark.js";

describe("applyRedesignWatermark", () => {
  it("returns a JPEG with the North + Neighbor mark in the bottom-left area", async () => {
    const original = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 3,
        background: { r: 44, g: 52, b: 58 },
      },
    }).png().toBuffer();

    const result = await applyRedesignWatermark(original);
    const output = sharp(result);
    const [metadata, pixels] = await Promise.all([
      output.metadata(),
      output.raw().toBuffer({ resolveWithObject: true }),
    ]);

    expect(metadata.format).toBe("jpeg");
    expect(metadata.width).toBe(800);
    expect(metadata.height).toBe(600);

    const sample = (x: number, y: number) => {
      const offset = (y * pixels.info.width + x) * pixels.info.channels;
      return Array.from(pixels.data.slice(offset, offset + pixels.info.channels));
    };
    expect(sample(100, 520)).not.toEqual(sample(700, 100));
  });
});