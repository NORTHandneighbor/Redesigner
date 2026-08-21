import { afterEach, describe, expect, it, vi } from "vitest";
import { editWithGptImage, OPENAI_IMAGE_MODEL } from "./openaiImage.js";

describe("editWithGptImage", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses only gpt-image-2 and sends the room plus one product reference as edit inputs", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(Buffer.from("room"), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }))
      .mockResolvedValueOnce(new Response(Buffer.from("product"), {
        status: 200,
        headers: { "content-type": "image/png" },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ b64_json: Buffer.from("generated-image").toString("base64") }],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await editWithGptImage(
      ["https://storage.example.com/room.jpg", "https://storage.example.com/product.png"],
      "Place the product in the room.",
    );

    expect(result.buffer.toString()).toBe("generated-image");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const request = fetchMock.mock.calls[2][1] as RequestInit;
    expect(request.method).toBe("POST");
    expect(request.headers).toEqual({ Authorization: "Bearer test-key" });
    const form = request.body as FormData;
    expect(form.get("model")).toBe(OPENAI_IMAGE_MODEL);
    expect(form.get("prompt")).toBe("Place the product in the room.");
    expect(form.getAll("image")).toHaveLength(2);
  });

  it("does not use a caller-selectable model", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(Buffer.from("room"), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ b64_json: Buffer.from("generated-image").toString("base64") }],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await editWithGptImage(["https://storage.example.com/room.jpg"], "Refresh this room.");

    const form = (fetchMock.mock.calls[1][1] as RequestInit).body as FormData;
    expect([...form.keys()]).not.toContain("modelOverride");
    expect(form.get("model")).toBe("gpt-image-2");
  });
});