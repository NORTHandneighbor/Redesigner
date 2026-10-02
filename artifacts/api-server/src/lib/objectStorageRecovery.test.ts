import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  save: vi.fn(), file: vi.fn(), bucket: vi.fn(),
}));
vi.mock("@google-cloud/storage", () => ({
  Storage: class { bucket = mocks.bucket; },
  File: class {},
}));
vi.mock("./objectAcl", () => ({
  canAccessObject: vi.fn(), getObjectAclPolicy: vi.fn(), setObjectAclPolicy: vi.fn(),
  ObjectPermission: { READ: "read" },
}));
import { ObjectStorageService } from "./objectStorage.js";

describe("original storage restoration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PRIVATE_OBJECT_DIR", "/mock-bucket/private");
    mocks.bucket.mockReturnValue({ file: mocks.file });
    mocks.file.mockReturnValue({ save: mocks.save });
    mocks.save.mockResolvedValue(undefined);
  });

  it("writes byte-identical originals at the recorded legacy key with a create-only generation guard", async () => {
    const bytes = Buffer.from("original bytes");
    await new ObjectStorageService().restoreOriginalBuffer(
      bytes, "image/png", "/objects/uploads/12345678-1234-1234-1234-123456789abc",
    );
    expect(mocks.bucket).toHaveBeenCalledWith("mock-bucket");
    expect(mocks.file).toHaveBeenCalledWith("private/uploads/12345678-1234-1234-1234-123456789abc");
    expect(mocks.save).toHaveBeenCalledWith(bytes, {
      contentType: "image/png", resumable: false, validation: "crc32c",
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  });

  it("propagates a concurrent-object conflict instead of retrying or overwriting", async () => {
    mocks.save.mockRejectedValueOnce(Object.assign(new Error("precondition"), { code: 412 }));
    await expect(new ObjectStorageService().restoreOriginalBuffer(
      Buffer.from("original"), "image/png", "/objects/uploads/12345678-1234-1234-1234-123456789abc",
    )).rejects.toMatchObject({ code: 412 });
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it.each(["/objects/uploads/../../other", "https://example.com/original.png", "/objects/other"])(
    "rejects an untrusted target path %s before writing", async key => {
      await expect(new ObjectStorageService().restoreOriginalBuffer(
        Buffer.from("original"), "image/png", key,
      )).rejects.toThrow("Invalid original storage key");
      expect(mocks.save).not.toHaveBeenCalled();
    },
  );
});