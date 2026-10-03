import { Router } from "express";
import multer from "multer";
import { CreateCustomerFindBody, UpdateCustomerFindBody, PreviewCustomerFindImportBody } from "@workspace/api-zod";
import { customerFindService } from "../lib/customerFindDependencies.js";
import { CustomerFindService, validFindSourceUrl } from "../lib/customerFindService.js";
import { inspectCustomerFindUrl, type CatalogImportDraft } from "../lib/catalogImport.js";
import { createRateLimiter } from "../lib/rateLimit.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 1 } });
const limit = createRateLimiter({ scope: "customer-finds", limit: 80, windowMs: 60 * 60 * 1000 });
export function createCustomerFindRouter(service: CustomerFindService,
  inspect: (url: string) => Promise<CatalogImportDraft & { color?: string | null; material?: string | null }> = inspectCustomerFindUrl, rateLimit = limit) {
  const router = Router();
  router.use("/customer-projects", async (req, res, next) => {
    if (req.method !== "GET" && !(await rateLimit.check(req.ip ?? "anonymous")).ok) { res.status(429).json({ error: "Please wait before adding more Finds." }); return; }
    next();
  });
  router.post("/customer-projects", async (_req, res) => { res.status(201).json(await service.createProject()); });
  router.use("/customer-projects/:projectId", async (req, res, next) => {
    if (!await service.authorize(String(req.params.projectId), req.get("X-Customer-Project-Token") ?? "")) {
      res.status(403).json({ error: "This project’s Customer Finds are private." }); return;
    }
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/customer-projects/:projectId/finds", async (req, res) => { res.json(await service.list(String(req.params.projectId))); });
  router.post("/customer-projects/:projectId/finds/import", async (req, res) => {
    const parsed = PreviewCustomerFindImportBody.safeParse(req.body);
    if (!parsed.success || !validFindSourceUrl(parsed.data.url)) { res.status(400).json({ error: "Enter the original http or https product URL." }); return; }
    try {
      const preview = await inspect(parsed.data.url);
      // A generic page with multiple variants does not identify the customer's
      // selected SKU. Never promote one variant's size or price to that Find.
      res.json({ ...preview, sourceUrl: parsed.data.url,
        ...(preview.availableVariants.length > 1 ? { widthIn: null, depthIn: null, heightIn: null, diameterIn: null, price: null } : {}) });
    }
    catch { res.status(422).json({ error: "We could not read this product page. Upload an image or enter its details manually; nothing was saved." }); }
  });
  router.post("/customer-projects/:projectId/finds", async (req, res) => {
    const parsed = CreateCustomerFindBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Check the name, product type, dimensions and price." }); return; }
    try { res.status(201).json(await service.save(String(req.params.projectId), parsed.data)); }
    catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : "Find could not be saved." }); }
  });
  router.put("/customer-projects/:projectId/finds/:findId", async (req, res) => {
    const parsed = UpdateCustomerFindBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Check the name, product type, dimensions and price." }); return; }
    try { res.json(await service.save(String(req.params.projectId), parsed.data, String(req.params.findId))); }
    catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : "Find could not be saved." }); }
  });
  router.post("/customer-projects/:projectId/finds/:findId/image", (req, res, next) => {
    upload.single("image")(req, res, error => {
      if (error) { res.status(400).json({ error: "Use one product image smaller than 12 MB." }); return; } next();
    });
  }, async (req, res) => {
    if (!req.file) { res.status(400).json({ error: "Choose a PNG, JPEG or WebP image." }); return; }
    try { res.json(await service.image(String(req.params.projectId), String(req.params.findId), req.file.buffer)); }
    catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : "Product image could not be saved." }); }
  });
  return router;
}
export default createCustomerFindRouter(customerFindService);