import { describe, expect, it, vi } from "vitest";
import { previewDiagnosticsOnly, previewProviderRoute, startPreviewBackgroundTasks } from "./previewDiagnostics.js";

describe("provider-free preview startup", () => {
  it("pauses only explicitly requested development verification, never production", () => {
    expect(previewDiagnosticsOnly({
      NODE_ENV: "development", REDESIGN_PREVIEW_DIAGNOSTICS_ONLY: "true",
    })).toBe(true);
    expect(previewDiagnosticsOnly({
      NODE_ENV: "production", REDESIGN_PREVIEW_DIAGNOSTICS_ONLY: "true",
    })).toBe(false);
    expect(previewDiagnosticsOnly({ NODE_ENV: "development" })).toBe(false);
  });
  it("does not resume jobs, call model probes, or clean storage during verification", () => {
    const tasks = { cleanup: vi.fn(), resumeV1: vi.fn(), resumeV2: vi.fn(), probe: vi.fn() };
    startPreviewBackgroundTasks(tasks, true, true);
    for (const callback of Object.values(tasks)) expect(callback).not.toHaveBeenCalled();
  });
  it("retains ordinary startup maintenance outside verification", () => {
    const tasks = { cleanup: vi.fn(), resumeV1: vi.fn(), resumeV2: vi.fn(), probe: vi.fn() };
    startPreviewBackgroundTasks(tasks, true, false);
    for (const callback of Object.values(tasks)) expect(callback).toHaveBeenCalledOnce();
  });
  it("blocks dispatch, retries, status-triggered dispatch, render, and vision backfill", () => {
    for (const path of [
      "/image-gen/restyle", "/image-gen/restyle-status", "/image-gen/process",
      "/image-gen/saved-designs/example/regenerate", "/home-images/example/restyle",
      "/internal/design-director-v2/jobs", "/catalog/backfill-visual-attributes",
      "/IMAGE-GEN/RESTYLE/",
      "/image-gen/drafts",
      "/image-gen/drafts/10000000-0000-4000-8000-000000000001/analyze",
      "/image-gen/drafts/10000000-0000-4000-8000-000000000001/prepare",
      "/image-gen/drafts/10000000-0000-4000-8000-000000000001/execute",
    ]) expect(previewProviderRoute("POST", path)).toBe(true);
  });
  it("does not block photo uploads, catalog edits, authentication, or read-only routes", () => {
    for (const path of [
      "/image-gen/upload", "/catalog/images/upload", "/catalog",
      "/auth/login", "/home-images/example/restyle-materialize",
    ]) expect(previewProviderRoute("POST", path)).toBe(false);
    expect(previewProviderRoute("GET", "/image-gen/restyle")).toBe(false);
  });
});