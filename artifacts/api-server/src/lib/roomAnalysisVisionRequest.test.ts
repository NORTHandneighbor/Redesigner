import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeSourceRoom, clearRoomAnalysisCache } from "./roomAnalysis.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";

const fingerprint = "c".repeat(64);

beforeEach(() => {
  clearRoomAnalysisCache();
  vi.stubEnv("REPLICATE_API_TOKEN", "replicate-test-token");
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "managed-test-token");
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://ai.example.test/v1");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearRoomAnalysisCache();
});

describe("customer room analysis vision request", () => {
  it("skips text-only Scout and sends the photo inline to the vision model", async () => {
    const observations = offlinePhotoAnalysis(fingerprint).observations;
    const fetchMock = vi.fn(async (_url: string, _request: RequestInit) => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(observations) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const log = { info: vi.fn() };
    const photo = "data:image/png;base64,abc";
    const result = await analyzeSourceRoom(photo, "customer-photo", "living-room", log, undefined, {
      schemaVersion: 2, sourceSha256: fingerprint,
    });
    expect(result?.observations).toEqual(observations);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("ai.example.test");
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.model).toBe("gpt-5.4-mini");
    expect(body.temperature).toBeUndefined();
    expect(body.messages[1].content[1].image_url.url).toBe(photo);
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({
      model: "meta/llama-4-scout-instruct", fallbackReason: "text_only_model_cannot_analyze_image",
    }), "Skipping redundant Scout room-analysis prediction");
  });

  it("logs the vision provider error instead of stopping silently", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      error: { message: "model unavailable" },
    }), { status: 404 })));
    const log = { info: vi.fn() };
    expect(await analyzeSourceRoom("data:image/png;base64,abc", "customer-photo", "living-room", log, undefined, {
      schemaVersion: 2, sourceSha256: fingerprint,
    })).toBeNull();
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({
      httpStatus: 404, model: "gpt-5.4-mini",
    }), "Room analysis vision provider returned an error");
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({
      step: "room-analysis",
    }), "Customer room photo analysis failed");
  });
});
