import { describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import {
  fetchPublicCatalogImage,
  requestPinnedAddress,
  type CatalogPublicImageFetchDependencies,
} from "./catalogPublicImageFetch.js";
import { verifyCatalogReferenceUrl } from "./catalogReferenceVerification.js";

function response(status: number, headers: Record<string, string> = {}, bytes: number[] = []) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (bytes.length) controller.enqueue(Uint8Array.from(bytes));
      controller.close();
    },
  });
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    body: stream,
  };
}

function pendingResponse(status: number, headers: Record<string, string>, onCancel: () => void) {
  const stream = new ReadableStream<Uint8Array>({ cancel: onCancel });
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    body: stream,
  };
}

function dependencies(
  request: CatalogPublicImageFetchDependencies["request"],
  resolve: CatalogPublicImageFetchDependencies["resolve"] = async () => [
    { address: "93.184.216.34", family: 4 },
  ],
): CatalogPublicImageFetchDependencies {
  return { request: vi.fn(request), resolve: vi.fn(resolve) };
}

describe("secure catalog image fetch", () => {
  it("rejects private literal hosts and credentialed URLs before resolving or fetching", async () => {
    const deps = dependencies(async () => response(200));
    await expect(fetchPublicCatalogImage("http://127.0.0.1/image.jpg", new AbortController().signal, deps))
      .rejects.toThrow(/non-public address/);
    await expect(fetchPublicCatalogImage("https://user:pass@example.com/image.jpg", new AbortController().signal, deps))
      .rejects.toThrow(/public HTTP\(S\)/);
    expect(deps.resolve).not.toHaveBeenCalled();
    expect(deps.request).not.toHaveBeenCalled();
  });

  it("rejects a hostname if any DNS answer is private", async () => {
    const deps = dependencies(async () => response(200), async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.4", family: 4 },
    ]);
    await expect(fetchPublicCatalogImage("https://images.example/p.jpg", new AbortController().signal, deps))
      .rejects.toThrow(/exclusively to public/);
    expect(deps.request).not.toHaveBeenCalled();
  });

  it("validates redirect destinations before issuing their requests", async () => {
    const cancelBody = vi.fn();
    const deps = dependencies(async () => pendingResponse(
      302, { location: "http://169.254.169.254/latest/meta-data" }, cancelBody,
    ));
    await expect(fetchPublicCatalogImage("https://images.example/p.jpg", new AbortController().signal, deps))
      .rejects.toThrow(/non-public address/);
    expect(deps.request).toHaveBeenCalledOnce();
    expect(deps.resolve).toHaveBeenCalledOnce();
    expect(cancelBody).toHaveBeenCalledOnce();
  });

  it("enforces a maximum of three followed redirects", async () => {
    const cancelBody = vi.fn();
    const deps = dependencies(async (url) => pendingResponse(
      302, { location: `/redirect-${url.pathname}` }, cancelBody,
    ));
    await expect(fetchPublicCatalogImage("https://images.example/start", new AbortController().signal, deps))
      .rejects.toThrow(/redirect limit/);
    expect(deps.request).toHaveBeenCalledTimes(4);
    expect(deps.resolve).toHaveBeenCalledTimes(4);
    expect(cancelBody).toHaveBeenCalledTimes(4);
  });

  it("pins callback DNS results for native lookup modes and cancels/aborts native response streams offline", async () => {
    const controller = new AbortController();
    const nativeResponse = new Readable({ read() {} }) as Readable & {
      statusCode?: number;
      headers?: Record<string, string>;
    };
    nativeResponse.statusCode = 200;
    nativeResponse.headers = {};
    const lookupResults: unknown[][] = [];
    const nativeRequest = vi.fn((_url, options, callback) => {
      const lookup = options.lookup as unknown as (
        hostname: string,
        lookupOptions: { all: boolean },
        callback: (...values: unknown[]) => void,
      ) => void;
      lookup("images.example", { all: false }, (...values) => lookupResults.push(values));
      lookup("images.example", { all: true }, (...values) => lookupResults.push(values));
      options.signal?.addEventListener("abort", () => nativeResponse.destroy(new Error("aborted")));
      queueMicrotask(() => callback(nativeResponse as import("node:http").IncomingMessage));
      return { once: vi.fn().mockReturnThis(), end: vi.fn() };
    });

    const fetched = await requestPinnedAddress(
      new URL("https://images.example/photo.jpg"),
      controller.signal,
      [{ address: "93.184.216.34", family: 4 }],
      nativeRequest,
    );
    expect(lookupResults).toEqual([
      [null, "93.184.216.34", 4],
      [null, [{ address: "93.184.216.34", family: 4 }]],
    ]);
    expect(nativeRequest.mock.calls[0]?.[1].autoSelectFamily).toBe(false);
    const reader = fetched.body!.getReader();
    const pendingRead = reader.read();
    controller.abort();
    await expect(pendingRead).rejects.toThrow(/aborted/);
    expect(nativeResponse.destroyed).toBe(true);

    const cancelResponse = new Readable({ read() {} }) as Readable & {
      statusCode?: number;
      headers?: Record<string, string>;
    };
    cancelResponse.statusCode = 200;
    cancelResponse.headers = {};
    const cancelFetch = await requestPinnedAddress(
      new URL("https://images.example/photo.jpg"),
      new AbortController().signal,
      [{ address: "93.184.216.34", family: 4 }],
      (_url, _options, callback) => {
        queueMicrotask(() => callback(cancelResponse as import("node:http").IncomingMessage));
        return { once: vi.fn().mockReturnThis(), end: vi.fn() };
      },
    );
    await cancelFetch.body!.cancel();
    expect(cancelResponse.destroyed).toBe(true);
  });

  it("returns public image bytes compatible with the verifier's bounded stream reader", async () => {
    const deps = dependencies(async () => response(200, { "content-length": "5" }, [1, 2, 3, 4, 5]));
    const fetchImage = (url: string, signal: AbortSignal) => fetchPublicCatalogImage(url, signal, deps);
    const proof = await verifyCatalogReferenceUrl("https://images.example/signed?signature=kept", {
      signStorageKey: async () => "",
      fetchImage,
      decodeImage: async () => ({ width: 1, height: 1, format: "png" }),
      maxBytes: 4,
    });
    expect(proof).toEqual({ ok: false, failure: "image_too_large" });
    expect(deps.request).toHaveBeenCalledOnce();

    const boundedDeps = dependencies(async () => response(200, { "content-length": "3" }, [7, 8, 9]));
    const boundedProof = await verifyCatalogReferenceUrl("https://images.example/signed?signature=not-logged", {
      signStorageKey: async () => "",
      fetchImage: (url, signal) => fetchPublicCatalogImage(url, signal, boundedDeps),
      decodeImage: async () => ({ width: 1, height: 1, format: "png" }),
      maxBytes: 4,
    });
    expect(boundedProof).toMatchObject({ ok: true, bytes: Buffer.from([7, 8, 9]) });
  });
});