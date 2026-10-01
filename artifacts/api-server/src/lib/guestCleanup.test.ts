import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  list: vi.fn(),
  deletePrimary: vi.fn(),
  deleteExtra: vi.fn(),
  deleteExtraOnly: vi.fn(),
  deleteOrphan: vi.fn(),
}));
vi.mock("@workspace/db", () => ({
  db: { select: mocks.select },
  catalogItems: { imageStorageKey: "primary", extraImageKeys: "extras" },
  usersTable: {}, homeImagesTable: {}, homeImageVariantsTable: {}, restyleJobsTable: {},
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), isNotNull: vi.fn() }));
vi.mock("./objectStorage", () => ({
  ObjectStorageService: class { listUploadObjects = mocks.list; },
}));
vi.mock("./logger", () => ({ logger: { warn: vi.fn() } }));

import { GUEST_OBJECT_TTL_MS, sweepGuestObjects } from "./guestCleanup.js";

describe("catalog reference retention during guest cleanup", () => {
  it("keeps all primary, extra, and extra-only catalog objects older than the guest TTL", async () => {
    mocks.select.mockImplementation(fields => {
      const rows = "extraImageKeys" in fields ? [
        { imageStorageKey: "/objects/uploads/primary", extraImageKeys: '["/objects/uploads/extra"]' },
        { imageStorageKey: null, extraImageKeys: '["/objects/uploads/extra-only"]' },
      ] : [];
      const result = Promise.resolve(rows);
      const query = {
        from: () => query,
        innerJoin: () => query,
        where: () => query,
        then: result.then.bind(result),
      };
      return query;
    });
    const now = Date.now();
    const createdAt = new Date(now - GUEST_OBJECT_TTL_MS - 1);
    mocks.list.mockResolvedValue([
      { storageKey: "/objects/uploads/primary", createdAt, file: { delete: mocks.deletePrimary } },
      { storageKey: "/objects/uploads/extra", createdAt, file: { delete: mocks.deleteExtra } },
      { storageKey: "/objects/uploads/extra-only", createdAt, file: { delete: mocks.deleteExtraOnly } },
      { storageKey: "/objects/uploads/unowned", createdAt, file: { delete: mocks.deleteOrphan } },
    ]);
    expect(await sweepGuestObjects(now)).toEqual({ scanned: 4, deleted: 1, kept: 3, errors: 0 });
    expect(mocks.deletePrimary).not.toHaveBeenCalled();
    expect(mocks.deleteExtra).not.toHaveBeenCalled();
    expect(mocks.deleteExtraOnly).not.toHaveBeenCalled();
    expect(mocks.deleteOrphan).toHaveBeenCalledOnce();
  });
});