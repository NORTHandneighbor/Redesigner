import { db, customerProjects, customerFinds, customerProjectFinds } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import type { CustomerFindInput } from "@workspace/api-zod";
import { CustomerFindService, type FindRecord, type FindRepository } from "./customerFindService.js";
import { ObjectStorageService } from "./objectStorage.js";
import { verifyCatalogReferenceUrl, defaultCatalogReferenceVerificationDependencies } from "./catalogReferenceVerification.js";

const record = (row: typeof customerFinds.$inferSelect): FindRecord => ({ ...row, data: row.data as unknown as CustomerFindInput });
const repository: FindRepository = {
  createProject: async (id, tokenHash) => { await db.insert(customerProjects).values({ id, tokenHash }); },
  projectHash: async id => (await db.select().from(customerProjects).where(eq(customerProjects.id, id)))[0]?.tokenHash ?? null,
  list: async projectId => (await db.select({ row: customerFinds }).from(customerProjectFinds)
    .innerJoin(customerFinds, eq(customerProjectFinds.findId, customerFinds.id))
    .where(eq(customerProjectFinds.projectId, projectId))).map(x => record(x.row)),
  get: async (projectId, findId) => {
    const rows = await db.select({ row: customerFinds }).from(customerProjectFinds)
      .innerJoin(customerFinds, eq(customerProjectFinds.findId, customerFinds.id))
      .where(and(eq(customerProjectFinds.projectId, projectId), eq(customerFinds.id, findId)));
    return rows[0] ? record(rows[0].row) : null;
  },
  insert: async (projectId, row) => { await db.transaction(async tx => {
    await tx.insert(customerFinds).values({ ...row, data: { ...row.data }, originProjectId: projectId });
    await tx.insert(customerProjectFinds).values({ projectId, findId: row.id });
  }); },
  update: async (_projectId, row) => {
    const changed = await db.update(customerFinds).set({ data: { ...row.data }, imageStorageKey: row.imageStorageKey,
      version: sql`${customerFinds.version} + 1`, updatedAt: row.updatedAt })
      .where(and(eq(customerFinds.id, row.id), eq(customerFinds.version, row.version - 1))).returning({ id: customerFinds.id });
    if (!changed.length) throw new Error("This Find changed while you were editing. Reload My Finds before saving again.");
  },
};
const storage = new ObjectStorageService();
export const customerFindService = new CustomerFindService(repository, {
  read: async key => (await (await storage.getObjectEntityFile(key)).download())[0],
  sign: key => storage.getSignedDownloadUrl(key),
  write: (id, bytes) => storage.uploadCustomerFindBuffer(bytes, id),
  remote: async url => {
    const ref = await verifyCatalogReferenceUrl(url, defaultCatalogReferenceVerificationDependencies());
    if (!ref.ok) throw new Error("Product image could not be retained. Upload an image instead.");
    return ref.bytes;
  },
});