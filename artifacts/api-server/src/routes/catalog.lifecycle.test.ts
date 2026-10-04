import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const state = vi.hoisted(() => ({ rows: [] as Record<string, any>[], imageReads: vi.fn() }));
vi.mock("@workspace/db", async () => {
  const schema = await import("@workspace/db/schema");
  const { PgDialect } = await import("drizzle-orm/pg-core");
  const dialect = new PgDialect();
  const condition = (sql: any) => dialect.sqlToQuery(sql);
  return { ...schema, db: {
    select: () => ({ from: () => {
      let rows = state.rows;
      const query = {
        where: (sql: any) => {
          const compiled = condition(sql);
          rows = compiled.sql.includes('"archived_at" is null')
            ? rows.filter(row => row.archivedAt === null)
            : rows.filter(row => row.id === compiled.params[0]);
          return query;
        },
        orderBy: () => Promise.resolve(rows),
        limit: (n: number) => Promise.resolve(rows.slice(0, n)),
        then: (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject),
      };
      return query;
    } }),
    update: () => ({ set: (values: object) => ({ where: (sql: any) => ({ returning: async () => {
      const id = condition(sql).params[0];
      const row = state.rows.find(row => row.id === id);
      if (row) Object.assign(row, values);
      return row ? [row] : [];
    } }) }) }),
    delete: () => ({ where: (sql: any) => ({ returning: async () => {
      const id = condition(sql).params[0];
      const row = state.rows.find(row => row.id === id);
      state.rows = state.rows.filter(row => row.id !== id);
      return row ? [row] : [];
    } }) }),
  } };
});
vi.mock("../lib/adminAccess.js", () => ({
  requireAdmin: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!req.headers.authorization) { res.status(401).json({ error: "Sign in required" }); return; }
    if (req.headers.authorization !== "Bearer catalog-admin-fixture") { res.status(403).json({ error: "Forbidden" }); return; }
    next();
  },
}));
vi.mock("../lib/interiorRestyle.js", () => ({ STYLE_ADDITIONS: {} }));
vi.mock("../lib/catalogCasting.js", () => ({ backfillCatalogVisualAttributes: vi.fn() }));
vi.mock("../lib/catalogImageWorkflow.js", () => ({
  CatalogImageError: class extends Error {}, CATALOG_IMAGE_MAX_BYTES: 10_000_000,
  inspectCatalogImages: async (row: any) => {
    state.imageReads(row.id);
    return { imageUrl: null, extraImageUrls: [], imageVerification: { status: "missing", eligibleForRedesign: false, errors: [] } };
  },
  uploadCatalogImage: vi.fn(), verifyUploadedCatalogImage: vi.fn(), validateCatalogImageOwnership: vi.fn(),
}));
import catalogRouter from "./catalog.js";
const app = express(); app.use(express.json()); app.use("/api", catalogRouter);
const activeId = "10000000-0000-4000-8000-000000000001";
const archivedId = "10000000-0000-4000-8000-000000000002";
const originalUrl = "https://retailer.example/bed?size=king&utm_source=affiliate";
const row = (id: string, archivedAt: Date | null) => ({
  id, name: "King Storage Bed", category: "bed", productSubcategory: "storage-bed",
  retailer: "Retailer", brand: "Brand", shopUrl: originalUrl, price: 1999,
  widthIn: 82.7, depthIn: 89.8, heightIn: 47.2, archivedAt,
  importMetadata: { originalUrl, selectedOptions: { size: "king" }, sku: "KING", material: "Linen" },
  imageStorageKey: null, externalImageUrl: null, extraImageKeys: "[]", externalImageUrls: "[]",
  styleTags: "[]", roomTypes: "[]", styles: "[]", availableVariants: "[]",
  designDirections: "[]", createdAt: new Date("2026-10-04T00:00:00Z"),
});
beforeEach(() => { state.rows = [row(activeId, null), row(archivedId, new Date("2026-10-03T00:00:00Z"))]; state.imageReads.mockClear(); });

describe("catalog archive boundary — mocked database; no product or provider writes", () => {
  it("public browsing returns only active products, including records missing images", async () => {
    const result = await request(app).get("/api/catalog").expect(200);
    expect(result.body.map((r: any) => r.id)).toEqual([activeId]);
    expect(result.body[0].archivedAt).toBeNull();
    expect(state.imageReads).toHaveBeenCalledTimes(1);
  });
  it("internal listing requires admin permission and includes archived records", async () => {
    await request(app).get("/api/catalog/admin").expect(401);
    await request(app).get("/api/catalog/admin").set("Authorization", "Bearer non-admin").expect(403);
    const result = await request(app).get("/api/catalog/admin").set("Authorization", "Bearer catalog-admin-fixture").expect(200);
    expect(result.body.map((r: any) => r.id)).toEqual([activeId, archivedId]);
  });
  it("archives and restores the same row without losing identity, metadata or measurements", async () => {
    const archive = await request(app).post(`/api/catalog/${activeId}/archive`)
      .set("Authorization", "Bearer catalog-admin-fixture").send({ archived: true }).expect(200);
    expect(archive.body).toMatchObject({ id: activeId, price: 1999, widthIn: 82.7,
      importMetadata: { originalUrl, sku: "KING", material: "Linen" } });
    expect(archive.body.archivedAt).toEqual(expect.any(String));
    expect(state.rows).toHaveLength(2);
    expect((await request(app).get("/api/catalog")).body).toHaveLength(0);
    const restored = await request(app).post(`/api/catalog/${activeId}/archive`)
      .set("Authorization", "Bearer catalog-admin-fixture").send({ archived: false }).expect(200);
    expect(restored.body).toMatchObject({ id: activeId, archivedAt: null, shopUrl: originalUrl });
    expect((await request(app).get("/api/catalog")).body).toHaveLength(1);
  });
  it("rejects unauthenticated, invalid and missing-product archive operations", async () => {
    await request(app).post(`/api/catalog/${activeId}/archive`).send({ archived: true }).expect(401);
    await request(app).post(`/api/catalog/${activeId}/archive`).set("Authorization", "Bearer non-admin").send({ archived: true }).expect(403);
    await request(app).post(`/api/catalog/${activeId}/archive`).set("Authorization", "Bearer catalog-admin-fixture").send({ archived: "true" }).expect(400);
    await request(app).post("/api/catalog/10000000-0000-4000-8000-000000000009/archive")
      .set("Authorization", "Bearer catalog-admin-fixture").send({ archived: true }).expect(404);
    expect(state.rows[0].archivedAt).toBeNull();
  });
  it("keeps permanent deletion distinct from archiving", async () => {
    await request(app).delete(`/api/catalog/${activeId}`).expect(401);
    await request(app).delete(`/api/catalog/${activeId}`).set("Authorization", "Bearer catalog-admin-fixture").expect(200);
    expect(state.rows.map(row => row.id)).toEqual([archivedId]);
  });
});