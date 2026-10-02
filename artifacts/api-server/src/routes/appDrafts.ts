import { Router } from "express";
import type { AppDraftService } from "../lib/appDraftService.js";
import { PrepareAppDraftBody } from "@workspace/api-zod";

export function createAppDraftRouter(deps: {
  service: AppDraftService;
  enabled(): boolean;
  validSource(key: string, token: string): boolean;
  token(id: string): string;
  validToken(id: string, token: string): boolean;
  read(id: string, name: string): Promise<Buffer>;
  limit?(scope: "prepare" | "execute", key: string): Promise<boolean>;
}) {
  const router = Router();
  router.use("/image-gen/drafts", (_req, res, next) => {
    if (!deps.enabled()) { res.status(404).json({ error: "Draft generation is available only in the paused development preview." }); return; }
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.post("/image-gen/drafts", async (req, res) => {
    const parsed = PrepareAppDraftBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Provide a room photo, direction, and one to three unique catalog products with placement notes." }); return; }
    const data = parsed.data;
    if (!/^\/objects\/uploads\/[0-9a-f-]{36}$/i.test(data.storageKey) ||
        !deps.validSource(data.storageKey, data.sourceToken)) {
      res.status(403).json({ error: "Re-upload the room: a valid upload-issued generation token is required." }); return;
    }
    if (new Set(data.products.map(p => p.productId)).size !== data.products.length) {
      res.status(400).json({ error: "Each selected product must be unique." }); return;
    }
    if (deps.limit && !await deps.limit("prepare", req.ip ?? "anonymous")) {
      res.status(429).json({ error: "Draft preparation limit reached. No render was requested." }); return;
    }
    try {
      const state = await deps.service.prepare(data);
      res.status(201).json({ ...state, token: deps.token(state.id) });
    } catch (error) {
      req.log?.warn({ err: error }, "Draft preflight stopped without provider dispatch");
      res.status(422).json({ error: "Draft preflight failed; no image was requested. Check product references and shorten placement/direction notes.",
        detail: error instanceof Error ? error.message : "Input could not be prepared." });
    }
  });
  router.use("/image-gen/drafts/:id", (req, res, next) => {
    const id = String(req.params.id);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !deps.validToken(id, req.get("X-Draft-Token") ?? "")) {
      res.status(403).json({ error: "A valid draft capability is required." }); return;
    }
    next();
  });
  router.post("/image-gen/drafts/:id/execute", async (req, res) => {
    if (req.get("X-Draft-Intent") !== "single-attempt-no-grading") {
      res.status(400).json({ error: "Explicit single-attempt draft intent is required." }); return;
    }
    if (deps.limit && !await deps.limit("execute", req.ip ?? "anonymous")) {
      res.status(429).json({ error: "Draft generation limit reached. No render was requested; do not automatically retry." }); return;
    }
    try {
      const claim = await deps.service.claim(String(req.params.id));
      res.status(202).json(claim);
      // Explicit request continuation, not a queued/recoverable production job.
      void deps.service.run(claim).catch(error => req.log?.error({ err: error }, "Draft continuation stopped; never retry"));
    } catch {
      res.status(409).json({ error: "Draft attempt already claimed or unavailable. Read its status; do not resubmit." });
    }
  });
  router.get("/image-gen/drafts/:id", async (req, res) => {
    try { res.json(await deps.service.status(String(req.params.id))); }
    catch { res.status(404).json({ error: "Draft evidence not found." }); }
  });
  router.get("/image-gen/drafts/:id/assets/:name", async (req, res) => {
    const name = String(req.params.name);
    if (!/^(original-room\.png|product-[234]\.png|draft\.png|outbound-request-body\.json|completion-receipt\.json)$/.test(name)) {
      res.sendStatus(404); return;
    }
    try {
      const bytes = await deps.read(String(req.params.id), name);
      res.type(name.endsWith(".png") ? "image/png" : "application/json");
      res.setHeader("Content-Disposition", `inline; filename="${name}"`);
      res.send(bytes);
    } catch { res.status(404).json({ error: "Draft asset is not available yet." }); }
  });
  return router;
}