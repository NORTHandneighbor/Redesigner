import { describe, it, expect, beforeEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import sharp from "sharp";
import { CustomerFindService, normalizeFindImage, type FindRecord, type FindRepository } from "./customerFindService.js";
import { createCustomerFindRouter } from "../routes/customerFinds.js";
import { saveCustomerSelection, prepareSavedCustomerSelection, type SavedSelection } from "./appCustomerSelection.js";
import { AppDraftService, type AppDraftDependencies, type DraftPrepareInput } from "./appDraftService.js";
import { createAppDraftRouter } from "../routes/appDrafts.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import { proposePhotoAwareRoomLayout } from "./roomLayoutPlan.js";
import { applyCustomerMeasurements } from "./roomAnalysisPhoto.js";
import { parseCatalogImportHtml, parseCustomerFindImportHtml } from "./catalogImport.js";
import { draftSectionalInstructions } from "./draftSectionalConfiguration.js";
import type { CustomerFindInput } from "@workspace/api-zod";

let service: CustomerFindService, repo: FindRepository, bytes: Buffer;
let rows: Map<string, FindRecord>, projects: Map<string, string>, links: Map<string, Set<string>>, files: Map<string, Buffer>;
const input: CustomerFindInput = { name: "My outside armchair", category: "chair", productSubcategory: "accent-chairs",
  sourceUrl: "https://outside.example/item?variant=OAK&utm_source=customer#exact",
  widthIn: 31, depthIn: 32, heightIn: 33, dimensionProvenance: "customer-supplied",
  color: "Olive", material: "Linen", brand: "Outside Brand", store: "Outside Store", price: 245,
  currency: "USD", configurationVariant: "Oak legs", notes: "My saved product notes." };
beforeEach(async () => {
  rows = new Map(); projects = new Map(); links = new Map(); files = new Map();
  bytes = await sharp({ create: { width: 48, height: 64, channels: 3, background: "#738170" } }).png().toBuffer();
  repo = {
    createProject: async (id, hash) => { projects.set(id, hash); links.set(id, new Set()); },
    projectHash: async id => projects.get(id) ?? null,
    list: async id => [...(links.get(id) ?? [])].map(id => structuredClone(rows.get(id)!)),
    get: async (projectId, id) => links.get(projectId)?.has(id) ? structuredClone(rows.get(id)!) : null,
    insert: async (p, r) => { rows.set(r.id, structuredClone(r)); links.get(p)!.add(r.id); },
    update: async (_p, r) => { rows.set(r.id, structuredClone(r)); },
  };
  service = new CustomerFindService(repo, {
    write: async (id, bytes) => { const key = `/objects/customer-finds/${id}/${files.size}.png`; files.set(key, bytes); return key; },
    read: async key => { if (!files.has(key)) throw new Error("missing"); return files.get(key)!; },
    sign: async key => `https://offline.example/private/${encodeURIComponent(key)}`,
    remote: vi.fn(async () => bytes),
  });
});
const app = (inspect = vi.fn(async (url: string) => parseCatalogImportHtml(new URL(url),
  '<script type="application/ld+json">{"@type":"Product","name":"Imported oak table","category":"side-table","brand":{"name":"Outside"},"width":{"value":22,"unitCode":"INH"},"image":"https://outside.example/table.jpg"}</script>'))) =>
  express().use(express.json()).use("/api", createCustomerFindRouter(service, inspect, { check: async () => ({ ok: true as const }) }));

describe("Customer Finds — offline imports/assets; no catalog mutations or provider calls", () => {
  it("uses only explicit color/material/price and never treats an aggregate minimum as the chosen price", () => {
    const preview = parseCustomerFindImportHtml(input.sourceUrl!,
      `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", url: input.sourceUrl,
        name: "Outside chair", color: "Olive", material: "Linen",
        offers: { "@type": "AggregateOffer", lowPrice: 99, priceCurrency: "USD" } })}</script>`);
    expect(preview).toMatchObject({ color: "Olive", material: "Linen", price: null, widthIn: null, depthIn: null, heightIn: null });
    expect(draftSectionalInstructions([{ name: "Outside chair", category: "chair", configurationVariant: "Oak legs, armless" }]).join(" "))
      .toContain("Oak legs, armless");
    const sized = parseCustomerFindImportHtml(input.sourceUrl!,
      `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", url: input.sourceUrl,
        name: "Outside sectional", category: "sectional", width: { value: 220, unitCode: "CMT" }, depth: 90, height: "35 in" })}</script>`);
    expect(sized).toMatchObject({ category: "sectional", widthIn: 86.61, depthIn: null, heightIn: 35 });
    const unmatched = parseCustomerFindImportHtml(input.sourceUrl!,
      '<script type="application/ld+json">{"@type":"Product","name":"Outside chair","color":"Olive","material":"Linen","offers":{"price":99}}</script>');
    expect(unmatched).toMatchObject({ reviewStatus: "needs_review", color: null, material: null, price: null });
  });
  it("creates independent private identities and rejects another project's token/membership", async () => {
    const p = await service.createProject(), other = await service.createProject();
    expect(projects.get(p.id)).not.toBe(p.token);
    expect(await service.authorize(p.id, p.token)).toBe(true);
    expect(await service.authorize(p.id, other.token)).toBe(false);
    const f = await service.save(p.id, input);
    expect(await service.authorizedSelections(p.id, p.token, [f.id])).toBe(true);
    expect(await service.authorizedSelections(other.id, other.token, [f.id])).toBe(false);
    await request(app()).get(`/api/customer-projects/${p.id}/finds`).expect(403);
    await request(app()).get(`/api/customer-projects/${p.id}/finds`).set("X-Customer-Project-Token", other.token).expect(403);
    await request(app()).put(`/api/customer-projects/${other.id}/finds/${f.id}`).set("X-Customer-Project-Token", other.token).send(input).expect(422);
    await request(app()).post(`/api/customer-projects/${other.id}/finds/${f.id}/image`).set("X-Customer-Project-Token", other.token)
      .attach("image", bytes, "offline.png").expect(422);
    expect((await service.list(p.id))[0].name).toBe(input.name);
    expect(await service.list(other.id)).toEqual([]);
  });
  it("imports only a review, preserving the verbatim original URL, with unknown values null", async () => {
    const p = await service.createProject();
    const result = await request(app()).post(`/api/customer-projects/${p.id}/finds/import`)
      .set("X-Customer-Project-Token", p.token).send({ url: input.sourceUrl }).expect(200);
    expect(result.body.sourceUrl).toBe(input.sourceUrl);
    expect(result.body.name).toBe("Imported oak table");
    expect(result.body.depthIn).toBeNull();
    expect(result.body.heightIn).toBeNull();
    expect(result.body.price).toBeNull();
    expect(rows.size).toBe(0);
  });
  it("does not choose a variant's price/dimensions, or save a record, during review", async () => {
    const p = await service.createProject();
    const inspect = vi.fn(async () => ({ ...parseCatalogImportHtml(new URL(input.sourceUrl!), '<title>Variant sofa</title>'), name: "Variant sofa",
      widthIn: 90, depthIn: 39, heightIn: 34, price: 599, availableVariants: ["Small", "Large"] }));
    const result = await request(app(inspect)).post(`/api/customer-projects/${p.id}/finds/import`)
      .set("X-Customer-Project-Token", p.token).send({ url: input.sourceUrl }).expect(200);
    expect(result.body).toMatchObject({ widthIn: null, depthIn: null, heightIn: null, price: null });
    expect(rows.size).toBe(0);
  });
  it("saves without image and dimensions, keeps exact source, normalized type, and validates input", async () => {
    const p = await service.createProject(), api = app();
    const f = await request(api).post(`/api/customer-projects/${p.id}/finds`).set("X-Customer-Project-Token", p.token)
      .send({ ...input, category: "Sofa", productSubcategory: "Sofas", widthIn: null, depthIn: null, heightIn: null }).expect(201);
    expect(f.body).toMatchObject({ category: "sofa", widthIn: null, depthIn: null, heightIn: null, imageUrl: null, origin: "customer_find", sourceUrl: input.sourceUrl });
    const resolved = await service.selection(p.id, f.body.id);
    expect(resolved.references[0].error).toMatch(/usable product image/);
    for (const invalid of [{ widthIn: -1 }, { depthIn: 0 }, { sourceUrl: "javascript:alert(1)" }, { name: " " }, { category: "Sofas & Sectionals" }]) {
      const response = await request(api).post(`/api/customer-projects/${p.id}/finds`).set("X-Customer-Project-Token", p.token).send({ ...input, ...invalid });
      expect([400, 422]).toContain(response.status);
    }
    await request(api).put(`/api/customer-projects/${p.id}/finds/${f.body.id}`).set("X-Customer-Project-Token", p.token)
      .send({ ...input, sourceUrl: `${input.sourceUrl}&nn-affiliate=1` }).expect(422);
  });
  it("retains prior reference bytes and data through edits, without overwriting assets", async () => {
    const p = await service.createProject();
    const f = await service.save(p.id, input);
    await service.image(p.id, f.id, bytes);
    const snapshot = await service.selection(p.id, f.id);
    const oldKey = snapshot.findSnapshot!.imageStorageKey;
    const replacement = await sharp(bytes).negate().png().toBuffer();
    await service.save(p.id, { ...input, name: "Updated armchair", widthIn: 40 }, f.id);
    const updated = await service.image(p.id, f.id, replacement);
    const fresh = await service.selection(p.id, f.id);
    expect(updated.version).toBe(4);
    expect(fresh.findSnapshot!.imageStorageKey).not.toBe(oldKey);
    expect(snapshot.findSnapshot).toMatchObject({ name: input.name, widthIn: 31, sourceUrl: input.sourceUrl, version: 2 });
    expect(snapshot.references[0].bytes).toEqual(bytes);
    expect(files.get(oldKey as string)).toEqual(bytes);
    expect(fresh.candidate.name).toBe("Updated armchair");
    await expect(normalizeFindImage(Buffer.from("<svg></svg>"))).rejects.toThrow();
  });
  it("freezes a mixed selection with customer dimensions; missing images visibly block preparation", async () => {
    const p = await service.createProject(), f = await service.save(p.id, { ...input, widthIn: null, depthIn: null, heightIn: null });
    const evidence = new Map<string, Buffer>();
    const catalogId = "10000000-0000-4000-8000-000000000001";
    const catalogLookup = vi.fn(async () => ({ candidate: { id: catalogId, name: "Existing catalog sofa", category: "sofa" }, references: [{ bytes }] }));
    const d: AppDraftDependencies = {
      read: async (id, name) => evidence.get(`${id}/${name}`)!,
      write: async (id, name, b) => { evidence.set(`${id}/${name}`, b); }, source: async () => bytes,
      product: vi.fn(async () => { throw new Error("Wrong resolver"); }), selection: catalogLookup,
      findSelection: (pid, id) => service.selection(pid, id),
    };
    const data: DraftPrepareInput = { customerFlow: true, customerProjectId: p.id, storageKey: "/objects/uploads/offline",
      sourceToken: `${Math.ceil(Date.now() / 1000) + 3600}.offline`, roomType: "living-room", direction: "",
      products: [{ productId: catalogId, placementIntent: "" }, { productId: f.id, productSource: "customer_find", placementIntent: "Beside the sofa." }] };
    const state = await saveCustomerSelection(d, data, normalizeFindImage);
    expect(state.products).toHaveLength(2);
    expect(state.products[1]).toMatchObject({ productId: f.id, productSource: "customer_find", name: input.name, referenceAvailable: false });
    expect(catalogLookup).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(evidence.get(`${state.id}/customer-selection.json`)!.toString()) as SavedSelection;
    expect(saved.products[1].findSnapshot).toMatchObject({ sourceUrl: input.sourceUrl, notes: input.notes });
    expect(saved.products[1].dimensions).toEqual({ widthIn: null, depthIn: null, heightIn: null });
    const analysis = offlinePhotoAnalysis(saved.sourceSha256);
    const effective = applyCustomerMeasurements(analysis, {});
    const proposal = proposePhotoAwareRoomLayout(analysis, effective, saved.products.map(p => ({
      ...p.candidate, placementPreference: p.preference, ...p.dimensions,
    })), "");
    await expect(prepareSavedCustomerSelection(d, { ...state, status: "layout-review", roomAnalysis: analysis, proposal, effectiveMeasurements: effective }))
      .rejects.toThrow(/photo|missing/i);
    await service.save(p.id, input, f.id);
    await service.image(p.id, f.id, bytes);
    const next = await saveCustomerSelection(d, structuredClone(data), normalizeFindImage);
    expect(next.measurements?.productDimensionsIn?.[f.id]).toEqual({ widthIn: 31, depthIn: 32, heightIn: 33 });
    expect(evidence.get(`${state.id}/customer-selection.json`)!.toString()).toBe(JSON.stringify(saved, null, 2) + "\n");
  });
  it("rejects unauthorized Finds before reading the room or creating a draft; legacy catalog remains unchanged", async () => {
    const p = await service.createProject(), q = await service.createProject(), f = await service.save(p.id, input);
    const prepare = vi.fn();
    const source = "/objects/uploads/10000000-0000-4000-8000-000000000002";
    const router = createAppDraftRouter({ service: { prepare } as unknown as AppDraftService, enabled: () => true,
      read: vi.fn(), validSource: () => true, token: () => "offline", validToken: () => true,
      authorizeFinds: (id, token, ids) => service.authorizedSelections(id, token, ids) });
    const api = express().use(express.json()).use("/api", router);
    for (const [projectId, token] of [[p.id, q.token], [q.id, q.token], [p.id, ""]]) {
      await request(api).post("/api/image-gen/drafts").set("X-Customer-Project-Token", token!)
        .send({ storageKey: source, sourceToken: "offline", roomType: "living-room", customerFlow: true, customerProjectId: projectId,
          products: [{ productId: f.id, productSource: "customer_find" }] }).expect(403);
    }
    expect(prepare).not.toHaveBeenCalled();
    prepare.mockResolvedValue({ id: p.id });
    await request(api).post("/api/image-gen/drafts").send({ storageKey: source, sourceToken: "offline", roomType: "living-room",
      customerFlow: true, products: [{ productId: "10000000-0000-4000-8000-000000000010" }] }).expect(201);
    expect(prepare).toHaveBeenCalledOnce();
  });
});