import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  editRoomWithReferences,
  editWithGptImage,
  MAX_PRODUCT_REFERENCES,
  OPENAI_IMAGE_MODEL,
  mapOutputToSourceFrame,
  outputSizeForSource,
} from "./openaiImage.js";

const PREDICTION_URL = "https://api.replicate.com/v1/models/openai/gpt-image-2/predictions";
const OUTPUT_URL = "https://replicate.delivery/generated-room.webp";

async function imageBuffer(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 236, g: 230, b: 218 } },
  }).jpeg().toBuffer();
}

function succeededPrediction() {
  return {
    id: "prediction-123",
    status: "succeeded",
    output: [OUTPUT_URL],
    urls: { get: "https://api.replicate.com/v1/predictions/prediction-123" },
  };
}

function outputResponse() {
  return new Response(Buffer.from("generated-image"), {
    status: 200,
    headers: { "content-type": "image/webp" },
  });
}

describe("editWithGptImage", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses the Room Rules' fixed Replicate GPT Image 2 edit contract", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const landscape = await imageBuffer(300, 200);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(landscape, { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(succeededPrediction()), { status: 200 }))
      .mockResolvedValueOnce(outputResponse());
    vi.stubGlobal("fetch", fetchMock);

    const result = await editRoomWithReferences(
      "https://storage.example.com/room.jpg",
      [
        "https://storage.example.com/sofa.png",
        "https://storage.example.com/table.png",
        "https://storage.example.com/lamp.png",
      ],
      "Place the product in the room.",
    );

    expect(result).toEqual({
      buffer: Buffer.from("generated-image"),
      contentType: "image/webp",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe(PREDICTION_URL);
    const request = fetchMock.mock.calls[1][1] as RequestInit;
    expect(request.method).toBe("POST");
    expect(request.headers).toEqual({
      Authorization: "Bearer test-token",
      "Content-Type": "application/json",
      Prefer: "wait=60",
    });
    expect(JSON.parse(String(request.body))).toEqual({
      input: {
        prompt: "Place the product in the room.",
        input_images: [
          "https://storage.example.com/room.jpg",
            "https://storage.example.com/sofa.png",
            "https://storage.example.com/table.png",
            "https://storage.example.com/lamp.png",
        ],
        aspect_ratio: "1536x1024",
        quality: "high",
        number_of_images: 1,
        output_format: "png",
        background: "opaque",
      },
    });
  });

  it("keeps all seven product references and the room first", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const source = await imageBuffer(300, 200);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(succeededPrediction()), { status: 200 }))
      .mockResolvedValueOnce(outputResponse());
    vi.stubGlobal("fetch", fetchMock);
    const references = Array.from({ length: 7 }, (_, index) => `https://catalog.test/product-${index}.png`);

    await editRoomWithReferences(
      { buffer: source, contentType: "image/jpeg" },
      references,
      "Furnish this room.",
    );

    const input = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)).input;
    expect(MAX_PRODUCT_REFERENCES).toBe(7);
    expect(input.input_images).toEqual([
      `data:image/jpeg;base64,${source.toString("base64")}`,
      ...references,
    ]);
  });
  it("rejects excess references before transport rather than silently truncating them", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const source = await imageBuffer(30, 20);
    await expect(editRoomWithReferences(
      { buffer: source, contentType: "image/jpeg" },
      Array.from({ length: 8 }, (_, i) => `https://catalog.test/${i}.png`), "Keep every selected product.",
    )).rejects.toThrow(/Nothing was discarded/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [300, 200, "1536x1024"],
    [200, 200, "2048x2048"],
    [200, 300, "1024x1536"],
  ])("uses %s for a %ix%i in-memory room image", async (width, height, expectedRatio) => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const source = await imageBuffer(width, height);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(succeededPrediction()), { status: 200 }))
      .mockResolvedValueOnce(outputResponse());
    vi.stubGlobal("fetch", fetchMock);

    await editWithGptImage([{ buffer: source, contentType: "image/jpeg" }], "Refresh this room.");

    const input = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)).input;
    expect(input.aspect_ratio).toBe(expectedRatio);
  });

  it("uses the fixed Replicate model identity and encodes in-memory retry images as data URLs", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const retryImage = await imageBuffer(300, 200);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(succeededPrediction()), { status: 200 }))
      .mockResolvedValueOnce(outputResponse());
    vi.stubGlobal("fetch", fetchMock);

    await editWithGptImage(
      [{ buffer: retryImage, contentType: "image/jpeg" }],
      "Preserve the window.",
    );

    expect(OPENAI_IMAGE_MODEL).toBe("openai/gpt-image-2");
    const input = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)).input;
    expect(input).not.toHaveProperty("model");
    expect(input.input_images).toEqual([
      `data:image/jpeg;base64,${retryImage.toString("base64")}`,
    ]);
  });

  it("honors a pinned original canvas rather than deriving a retry canvas", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const retryImage = await imageBuffer(200, 300);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(succeededPrediction()), { status: 200 }))
      .mockResolvedValueOnce(outputResponse());
    vi.stubGlobal("fetch", fetchMock);

    await editWithGptImage(
      [{ buffer: retryImage, contentType: "image/jpeg" }],
      "Keep the source framing.",
      "1536x1024",
    );
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)).input.aspect_ratio)
      .toBe("1536x1024");
  });

  it("chooses a supported canvas from the original source dimensions", async () => {
    expect(await outputSizeForSource({ buffer: await imageBuffer(300, 200), contentType: "image/jpeg" }))
      .toBe("1536x1024");
  });

  it("maps a mismatched generated canvas back to the source framing", async () => {
    const source = await imageBuffer(300, 200);
    const generated = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 20, g: 40, b: 60 } },
    }).png().toBuffer();
    const mapped = await mapOutputToSourceFrame(
      { buffer: source, contentType: "image/jpeg" },
      { buffer: generated, contentType: "image/png" },
      "1536x1024",
    );
    const metadata = await sharp(mapped.buffer).metadata();
    expect(metadata.width).toBe(1536);
    expect(metadata.height).toBe(1024);
  });

  it("applies EXIF orientation before choosing the output canvas", async () => {
    const rotated = await sharp({
      create: { width: 300, height: 200, channels: 3, background: { r: 236, g: 230, b: 218 } },
    }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    expect(await outputSizeForSource({ buffer: rotated, contentType: "image/jpeg" })).toBe("1024x1536");
  });

  it("polls a pending prediction until Replicate returns an output", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const pending = {
      id: "prediction-123",
      status: "processing",
      urls: { get: "https://api.replicate.com/v1/predictions/prediction-123" },
    };
    const source = await imageBuffer(300, 200);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(pending), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(succeededPrediction()), { status: 200 }))
      .mockResolvedValueOnce(outputResponse());
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      editWithGptImage([{ buffer: source, contentType: "image/jpeg" }], "Refresh this room."),
    ).resolves.toMatchObject({ contentType: "image/webp" });
    expect(fetchMock.mock.calls[1][0]).toBe(pending.urls.get);
  });

  it.each([
    [401, "invalid api token", "not configured correctly"],
    [402, "quota exceeded", "temporarily unavailable"],
    [429, "rate limit reached", "busy right now"],
    [400, "image blocked by safety policy", "content safety"],
  ])("maps Replicate HTTP %i errors to a safe user message", async (status, body, message) => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const source = await imageBuffer(300, 200);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status })));

    await expect(editWithGptImage([{ buffer: source, contentType: "image/jpeg" }], "Refresh this room."))
      .rejects.toMatchObject({ userMessage: expect.stringContaining(message) });
  });

  it("rejects a successful prediction without an output URL", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "test-token");
    const source = await imageBuffer(300, 200);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "prediction-123",
      status: "succeeded",
      output: [],
    }), { status: 200 })));

    await expect(editWithGptImage([{ buffer: source, contentType: "image/jpeg" }], "Refresh this room."))
      .rejects.toMatchObject({ userMessage: "The AI image service returned no image. Please try again." });
  });
});