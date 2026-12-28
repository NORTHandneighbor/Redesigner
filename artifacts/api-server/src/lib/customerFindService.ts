import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { classifyProduct, normalizeCatalogTerm } from "@workspace/catalog-browser";
import type { CustomerFind, CustomerFindInput, CustomerProjectAccess } from "@workspace/api-zod";
import type { CustomerCatalogSelection } from "./appDraftService.js";

export type FindRecord = { id: string; data: CustomerFindInput; imageStorageKey: string | null; version: number; createdAt: Date; updatedAt: Date };
export interface FindRepository {
  createProject(id: string, tokenHash: string): Promise<void>;
  projectHash(id: string): Promise<string | null>;
  list(projectId: string): Promise<FindRecord[]>;
  get(projectId: string, findId: string): Promise<FindRecord | null>;
  insert(projectId: string, row: FindRecord): Promise<void>;
  update(projectId: string, row: FindRecord): Promise<void>;
}
export interface FindAssets {
  read(key: string): Promise<Buffer>;
  sign(key: string): Promise<string>;
  write(findId: string, bytes: Buffer): Promise<string>;
  remote(url: string): Promise<Buffer>;
}
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
export function validFindSourceUrl(value: string): boolean {
  try { const u = new URL(value); return value === value.trim() && ["https:", "http:"].includes(u.protocol) && !u.username && !u.password; }
  catch { return false; }
}
export async function normalizeFindImage(bytes: Buffer): Promise<Buffer> {
  if (bytes.length > 12 * 1024 * 1024) throw new Error("Use an image smaller than 12 MB.");
  const image = sharp(bytes, { failOn: "error", limitInputPixels: 20_000_000 });
  const meta = await image.metadata();
  if (!["png", "jpeg", "webp"].includes(meta.format ?? "") || (meta.pages ?? 1) > 1)
    throw new Error("Use a single PNG, JPEG or WebP product image.");
  return image.rotate().png().toBuffer();
}
export class CustomerFindService {
  constructor(private readonly repo: FindRepository, private readonly assets: FindAssets) {}
  async createProject(): Promise<CustomerProjectAccess> {
    const id = randomUUID(), token = randomBytes(32).toString("hex");
    await this.repo.createProject(id, hash(token));
    return { id, token };
  }
  async authorize(projectId: string, token: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(projectId) || !/^[0-9a-f]{64}$/i.test(token)) return false;
    const expected = await this.repo.projectHash(projectId);
    if (!expected) return false;
    const actual = Buffer.from(hash(token)), stored = Buffer.from(expected);
    return actual.length === stored.length && timingSafeEqual(actual, stored);
  }
  async authorizedSelections(projectId: string, token: string, ids: string[]): Promise<boolean> {
    if (!await this.authorize(projectId, token)) return false;
    return (await Promise.all(ids.map(id => this.repo.get(projectId, id)))).every(Boolean);
  }
  private async dto(row: FindRecord): Promise<CustomerFind> {
    return { ...row.data, ...classifyProduct(row.data), id: row.id, origin: "customer_find",
      version: row.version, imageUrl: row.imageStorageKey ? await this.assets.sign(row.imageStorageKey) : null,
      createdAt: row.createdAt, updatedAt: row.updatedAt };
  }
  async list(projectId: string) { return Promise.all((await this.repo.list(projectId)).map(r => this.dto(r))); }
  private clean(input: CustomerFindInput): CustomerFindInput {
    if (!input.name.trim() || !input.category.trim() || !input.productSubcategory.trim()) throw new Error("Enter a product name and type.");
    if (/sofa/i.test(input.category) && /sectional/i.test(input.category)) throw new Error("Choose a precise product type: sofa or sectional, not both.");
    if (input.sourceUrl && !validFindSourceUrl(input.sourceUrl)) throw new Error("Enter the original http or https product URL without spaces or credentials.");
    const { importImageUrl: _image, ...data } = input;
    return { ...data, category: normalizeCatalogTerm(data.category), productSubcategory: normalizeCatalogTerm(data.productSubcategory),
      widthIn: data.widthIn ?? null, depthIn: data.depthIn ?? null, heightIn: data.heightIn ?? null,
      sourceUrl: data.sourceUrl || null,
      dimensionProvenance: [data.widthIn, data.depthIn, data.heightIn].some(v => v != null)
        ? data.dimensionProvenance ?? "customer-supplied" : "unknown",
      currency: (data.currency ?? "USD").toUpperCase(), price: data.price ?? null };
  }
  async save(projectId: string, input: CustomerFindInput, findId?: string): Promise<CustomerFind> {
    const old = findId ? await this.repo.get(projectId, findId) : null;
    if (findId && !old) throw new Error("Customer Find is unavailable in this project.");
    if (old?.data.sourceUrl && input.sourceUrl !== old.data.sourceUrl) throw new Error("The original product URL cannot be replaced or modified.");
    if (!old && (await this.repo.list(projectId)).length >= 100) throw new Error("This project already has 100 saved Finds.");
    const row: FindRecord = { id: old?.id ?? randomUUID(), data: this.clean(input),
      imageStorageKey: old?.imageStorageKey ?? null, version: (old?.version ?? 0) + 1,
      createdAt: old?.createdAt ?? new Date(), updatedAt: new Date() };
    if (input.importImageUrl) {
      row.imageStorageKey = await this.assets.write(row.id, await normalizeFindImage(await this.assets.remote(input.importImageUrl)));
    }
    if (old) await this.repo.update(projectId, row); else await this.repo.insert(projectId, row);
    return this.dto(row);
  }
  async image(projectId: string, findId: string, bytes: Buffer): Promise<CustomerFind> {
    const row = await this.repo.get(projectId, findId);
    if (!row) throw new Error("Customer Find is unavailable in this project.");
    const key = await this.assets.write(findId, await normalizeFindImage(bytes));
    const next = { ...row, imageStorageKey: key, version: row.version + 1, updatedAt: new Date() };
    await this.repo.update(projectId, next);
    return this.dto(next);
  }
  async selection(projectId: string, findId: string): Promise<CustomerCatalogSelection> {
    const row = await this.repo.get(projectId, findId);
    if (!row) throw new Error("Customer Find is unavailable in this project.");
    const data = row.data;
    let references: CustomerCatalogSelection["references"] = [{ error: "Customer Find needs a usable product image before rendering. The item remains selected." }];
    if (row.imageStorageKey) {
      try { references = [{ bytes: await this.assets.read(row.imageStorageKey) }]; }
      catch { references = [{ error: "Customer Find image is unavailable. Add a usable image before rendering. The item remains selected." }]; }
    }
    return {
      productSource: "customer_find", dimensionProvenance: data.dimensionProvenance,
      findSnapshot: { ...data, id: row.id, version: row.version, imageStorageKey: row.imageStorageKey },
      candidate: { id: row.id, name: data.name, category: data.category,
        productSubcategory: data.productSubcategory, ...classifyProduct(data),
        widthIn: data.widthIn, depthIn: data.depthIn, heightIn: data.heightIn,
        price: data.price, shopUrl: data.sourceUrl,
        configurationVariant: data.configurationVariant ?? undefined,
        visualAttributes: { dominantColor: data.color ?? undefined, primaryMaterial: data.material ?? undefined } },
      widthIn: data.widthIn, depthIn: data.depthIn, heightIn: data.heightIn,
      references,
    };
  }
}