import { Router } from "express";
import type { AppDraftService } from "../lib/appDraftService.js";
import { isProductionCustomerDraftRoute, isSavedCustomerDraft } from "../lib/appDraftRoutePolicy.js";
import { PrepareAppDraftBody, UpdateCustomerMeasurementsBody, UpdateSavedArrangementBody,
   ApproveRenderedDraftBody, SaveDraftCorrectionsBody, CreateDraftRevisionBody, PrepareGuidedRevisionBody } from "@workspace/api-zod";

export function createAppDraftRouter(deps: {
  service: AppDraftService;
  enabled(): boolean;
  customerOnly?(): boolean;
  validSource(key: string, token: string): boolean;
  token(id: string): string;
  validToken(id: string, token: string): boolean;
  resumeToken?(id: string): string;
  validResumeToken?(id: string, token: string): boolean;
  savedFinds?(id: string): Promise<unknown>;
  read(id: string, name: string): Promise<Buffer>;
  limit?(scope: "prepare" | "execute" | "analyze", key: string): Promise<boolean>;
  authorizeFinds?(projectId: string, token: string, ids: string[]): Promise<boolean>;
}) {
  const router = Router();
  router.use("/image-gen/drafts", (req, res, next) => {
    if (!deps.enabled()) { res.status(404).json({ error: "Draft routes are unavailable in this environment." }); return; }
    if (deps.customerOnly?.() && !isProductionCustomerDraftRoute(req.method, req.path)) {
      res.sendStatus(404); return;
    }
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  const logDraftValidation = (req: { log?: { warn: (fields: unknown, message: string) => void } }, issues: { path: PropertyKey[]; message: string }[]) => {
    req.log?.warn({ issues: issues.map(issue => ({ path: issue.path.join("."), message: issue.message })) },
      "Draft input failed validation");
  };
  router.post("/image-gen/drafts", async (req, res) => {
    const parsed = PrepareAppDraftBody.safeParse(req.body);
    if (!parsed.success) {
      const detail = parsed.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ");
      logDraftValidation(req, parsed.error.issues);
      res.status(400).json({ error: "Invalid draft input; nothing was truncated.", detail });
      return;
    }
    const data = { ...parsed.data, direction: parsed.data.direction ?? "",
      products: parsed.data.products.map(p => ({ ...p, placementIntent: p.placementIntent ?? "" })),
      // The simplified customer screen sends change categories and no placement notes.
      // The studio still reviews layout conflicts, so only the customer screen auto-resolves them.
      customerAutoFlow: Array.isArray(req.body?.changeCategories) && req.body.changeCategories.length > 0 };
    if (deps.customerOnly?.() && !data.customerFlow) {
      res.status(404).json({ error: "Legacy drafts are unavailable in production." }); return;
    }
    const findIds = data.products.filter(p => p.productSource === "customer_find").map(p => p.productId);
    if (findIds.length && (!data.customerFlow || !data.customerProjectId || !deps.authorizeFinds ||
      !await deps.authorizeFinds(data.customerProjectId, req.get("X-Customer-Project-Token") ?? "", findIds))) {
      res.status(403).json({ error: "Customer Finds must belong to your current authorized room project." }); return;
    }
    if (!data.customerFlow && (data.products.length > 3 || !data.direction.trim() || data.products.some(p => !p.placementIntent.trim()))) {
      res.status(400).json({ error: "For an automatic proposed layout, use the customer selection flow. Legacy drafts require one to three products and explicit placements." }); return;
    }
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
      res.status(422).json({ error: "Draft preflight failed; no image was requested.",
        detail: error instanceof Error ? error.message : "Input could not be prepared." });
    }
  });
  // Read-only opening of an explicitly authorized selection. An ID alone never grants access.
  router.get("/image-gen/drafts/:id/resume", async (req, res) => {
    const id = String(req.params.id);
    if (!/^[0-9a-f-]{36}$/i.test(id) ||
      !(deps.validToken(id, req.get("X-Draft-Token") ?? "") ||
        deps.validResumeToken?.(id, req.get("X-Draft-Resume-Token") ?? ""))) {
      res.status(403).json({ error: "Use a valid private saved-project link." }); return;
    }
    try {
      if (deps.customerOnly?.() && !await isSavedCustomerDraft(deps.read, id)) {
        res.status(404).json({ error: "Customer selection not found." }); return;
      }
      const state = await deps.service.status(id);
      res.json({ state, token: deps.token(id), resumeToken: deps.resumeToken?.(id) });
    } catch { res.status(404).json({ error: "Saved selection not found. No other selection was opened." }); }
  });
  router.use("/image-gen/drafts/:id", async (req, res, next) => {
    const id = String(req.params.id);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !deps.validToken(id, req.get("X-Draft-Token") ?? "")) {
      res.status(403).json({ error: "A valid draft capability is required." }); return;
    }
    if (deps.customerOnly?.() && !await isSavedCustomerDraft(deps.read, id)) {
      res.status(404).json({ error: "Customer selection not found." }); return;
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
  router.post("/image-gen/drafts/:id/prepare", async (req, res) => {
    try {
      const state = await deps.service.prepareSelection(String(req.params.id), req.get("X-Customer-Auto-Flow") === "1");
      res.json(state);
    } catch (error) {
      req.log?.warn({ err: error }, "Customer selection preparation blocked; saved layout unchanged");
      res.status(422).json({ error: error instanceof Error && /capacity|photos|conflict|missing|already|expired/i.test(error.message)
        ? error.message : "This selection could not be prepared. Your proposed layout and every selected item are still saved; no image was requested." });
    }
  });
  router.post("/image-gen/drafts/:id/analyze", async (req, res) => {
    if (deps.limit && !await deps.limit("analyze", req.ip ?? "anonymous")) {
      res.status(429).json({ error: "Room analysis limit reached. Your full selection remains saved." }); return;
    }
    try {
      const claim = await deps.service.claimAnalysis(String(req.params.id));
      res.status(202).json({ ...claim, token: deps.token(claim.id) });
      // Only this explicit user request continues a vision call. No scheduled recovery.
      void deps.service.runAnalysis(claim).catch(error => req.log?.error({ err: error }, "Room analysis continuation failed; no automatic retry"));
    } catch {
      res.status(409).json({ error: "Room analysis is already in progress or this selection is unavailable. Read its status; do not automatically resubmit." });
    }
  });
  router.post("/image-gen/drafts/:id/measurements", async (req, res) => {
    const parsed = UpdateCustomerMeasurementsBody.safeParse(req.body);
    if (!parsed.success) { logDraftValidation(req, parsed.error.issues); res.status(400).json({ error: "Enter positive measurements in the labeled units. Nothing was changed." }); return; }
    if (deps.limit && !await deps.limit("prepare", req.ip ?? "anonymous")) {
      res.status(429).json({ error: "Measurement update limit reached. Your previous values are still saved." }); return;
    }
    try {
      const state = await deps.service.updateMeasurements(String(req.params.id), parsed.data);
      res.json({ ...state, token: deps.token(state.id) });
    } catch {
      res.status(422).json({ error: "Measurements could not be updated while this selection has an active attempt or is unavailable. No image was requested." });
    }
  });
  router.post("/image-gen/drafts/:id/arrangement", async (req, res) => {
    const parsed = UpdateSavedArrangementBody.safeParse(req.body);
    if (!parsed.success) {
      logDraftValidation(req, parsed.error.issues);
      res.status(400).json({ error: "Use valid product notes up to 500 characters and a correction choice. Nothing was changed." }); return;
    }
    if (deps.limit && !await deps.limit("prepare", req.ip ?? "anonymous")) {
      res.status(429).json({ error: "Update limit reached. Your saved arrangement is unchanged." }); return;
    }
    try {
      const state = await deps.service.updateArrangement(String(req.params.id), parsed.data);
      res.json({ ...state, token: deps.token(state.id) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Arrangement could not be updated.";
      res.status(/changed|layout review/i.test(message) ? 409 : 422)
        .json({ error: message, detail: "Saved analysis and previous arrangement are unchanged. No vision or image request was made." });
    }
  });
  router.get("/image-gen/drafts/:id", async (req, res) => {
    try { res.json(await deps.service.status(String(req.params.id))); }
    catch { res.status(404).json({ error: "Draft evidence not found." }); }
  });
  router.get("/image-gen/drafts/:id/finds", async (req, res) => {
    try {
      const state = await deps.service.status(String(req.params.id));
      res.json(state.products.some(p => p.productSource === "customer_find") && deps.savedFinds
        ? await deps.savedFinds(state.id) : []);
    } catch { res.status(404).json({ error: "This project's saved Finds could not be opened." }); }
  });
  router.get("/image-gen/drafts/:id/review", async (req, res) => {
    try { res.json(await deps.service.getReview(String(req.params.id))); }
    catch { res.status(422).json({ error: "Rendered draft history is unavailable. Nothing was changed or generated." }); }
  });
  router.get("/image-gen/drafts/:id/revision-options/:revisionId", async (req, res) => {
    try { res.json(await deps.service.getRevisionOptions(String(req.params.id), String(req.params.revisionId))); }
    catch { res.status(422).json({ error: "Could not load the saved draft products and catalog alternatives." }); }
  });
  router.post("/image-gen/drafts/:id/prepare-revision", async (req, res) => {
    const parsed = PrepareGuidedRevisionBody.safeParse(req.body);
    if (!parsed.success) { logDraftValidation(req, parsed.error.issues); res.status(400).json({ error: "Choose valid product changes and mark their areas. Nothing was prepared." }); return; }
    if (deps.limit && !await deps.limit("prepare", req.ip ?? "anonymous")) {
      res.status(429).json({ error: "Revision preparation limit reached. Your saved draft is unchanged." }); return;
    }
    try { res.json(await deps.service.prepareRevision(String(req.params.id), parsed.data)); }
    catch (e) { res.status(422).json({ error: e instanceof Error ? e.message : "The revised arrangement could not be prepared." }); }
  });
  router.post("/image-gen/drafts/:id/approve", async (req, res) => {
    const parsed = ApproveRenderedDraftBody.safeParse(req.body);
    if (!parsed.success) { logDraftValidation(req, parsed.error.issues); res.status(400).json({ error: "Choose a rendered revision to approve." }); return; }
    try { res.json(await deps.service.approveRevision(String(req.params.id), parsed.data.revisionId)); }
    catch (e) { res.status(409).json({ error: e instanceof Error ? e.message : "Approval unavailable" }); }
  });
  router.post("/image-gen/drafts/:id/corrections", async (req, res) => {
    const parsed = SaveDraftCorrectionsBody.safeParse(req.body);
    if (!parsed.success) { logDraftValidation(req, parsed.error.issues); res.status(400).json({ error: "Supply a correction type, text up to 1000 characters, product and valid marked area. Nothing was truncated." }); return; }
    try { res.json(await deps.service.saveCorrections(String(req.params.id), parsed.data)); }
    catch (e) { res.status(409).json({ error: e instanceof Error ? e.message : "Corrections could not be saved" }); }
  });
  router.post("/image-gen/drafts/:id/revise", async (req, res) => {
    if (req.get("X-Draft-Intent") !== "one-paid-revision") {
      res.status(400).json({ error: "An explicit one-paid-revision button action is required." }); return;
    }
    const parsed = CreateDraftRevisionBody.safeParse(req.body);
    if (!parsed.success) { logDraftValidation(req, parsed.error.issues); res.status(400).json({ error: "Save and review a correction summary first." }); return; }
    if (deps.limit && !await deps.limit("execute", req.ip ?? "anonymous")) {
      res.status(429).json({ error: "Render attempt limit reached. No revised image was requested." }); return;
    }
    if (deps.limit && !await deps.limit("execute", req.ip ?? "anonymous")) {
      res.status(429).json({ error: "Paid revision limit reached. Nothing rendered; do not automatically retry." }); return;
    }
    try {
      const id = String(req.params.id), review = await deps.service.claimRevision(id, parsed.data);
      res.status(202).json(review);
      const revision = review.revisions[review.revisions.length - 1];
      void deps.service.runRevision(id, revision.id).catch(error =>
        req.log?.error({ err: error }, "Revision continuation stopped; never retry"));
    } catch (e) { res.status(409).json({ error: e instanceof Error ? e.message : "Paid revision could not be claimed" }); }
  });
  router.get("/image-gen/drafts/:id/assets/:name", async (req, res) => {
    const name = String(req.params.name);
    if (!/^(original-room\.png|product-(?:[2-9]|1[0-3])\.png|draft\.png|revision-[0-9a-f-]{36}\.png|outbound-request-body\.json|completion-receipt\.json)$/.test(name)) {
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