import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  verifyProductPresence,
} from "./productPresenceVerification.js";

const items = [
  { id: "chair", name: "Oak Chair", category: "chair", imageUrls: ["https://catalog.test/chair.jpg"] },
  { id: "rug", name: "Wool Rug", category: "rug", imageUrls: ["https://catalog.test/rug.jpg"] },
];

async function renderedImage(): Promise<Buffer> {
  return sharp({ create: { width: 12, height: 12, channels: 3, background: "white" } }).png().toBuffer();
}

function providerResponse(results: unknown) {
  return {
    ok: true,
    json: vi.fn().mockResolvedValue({
      choices: [{ message: { content: JSON.stringify({ results }) } }],
    }),
  };
}

describe("verifyProductPresence", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("keeps all products that are present with sufficient identity confidence", async () => {
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://openai.test/v1");
    const fetchMock = vi.fn().mockResolvedValue(providerResponse([
      { productId: "chair", present: true, confidence: 0.91, evidence: "Matching oak frame." },
      { productId: "rug", present: true, confidence: 0.75, evidence: "Matching woven pattern." },
    ]));
    vi.stubGlobal("fetch", fetchMock);

    const result = await verifyProductPresence(await renderedImage(), items);

    expect(result.outcome).toBe("verified");
    expect(result.verifiedItems.map((item) => item.id)).toEqual(["chair", "rug"]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("drops missing and low-confidence products", async () => {
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "test-key");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://openai.test/v1");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(providerResponse([
      { productId: "chair", present: true, confidence: 0.74, evidence: "Similar chair." },
      { productId: "rug", present: false, confidence: 0.99, evidence: "Not visible." },
    ])));

    const result = await verifyProductPresence(await renderedImage(), items);

    expect(result.verifiedItems).toEqual([]);
    expect(result.findings.map(({ productId, present, confidence }) => ({ productId, present, confidence })))
      .toEqual([
        { productId: "chair", present: true, confidence: 0.74 },
        { productId: "rug", present: false, confidence: 0.99 },
      ]);
  });

  it.each([
    ["malformed", providerResponse([{ productId: "chair", present: true, confidence: 1, evidence: "missing rug" }])],
    ["unavailable", undefined],
  ])("fails closed when the verifier is %s", async (_label, response) => {
    if (response) {
      vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "test-key");
      vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://openai.test/v1");
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    } else {
      vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "");
      vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "");
    }

    const result = await verifyProductPresence(await renderedImage(), items);

    expect(result.verifiedItems).toEqual([]);
    expect(["malformed", "unavailable"]).toContain(result.outcome);
  });
});