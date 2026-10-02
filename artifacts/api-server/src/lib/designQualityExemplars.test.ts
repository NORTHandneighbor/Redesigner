import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  DESIGN_QUALITY_EXEMPLARS,
  inspectRuntimeDesignQualityExemplarReadiness,
  loadDesignQualityExemplars,
  loadRuntimeDesignQualityExemplars,
} from "./designQualityExemplars.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    fs.rm(directory, { recursive: true, force: true })));
});

describe("approved design-quality exemplar loading", () => {
  it("loads the four existing originals only after validating their manifest and PNG pixel dimensions", async () => {
    const workspaceRoot = path.resolve(
      path.dirname(new URL(import.meta.url).pathname),
      "../../../../",
    );
    const loaded = await loadDesignQualityExemplars(workspaceRoot);

    expect(loaded.images).toHaveLength(4);
    expect(loaded.manifest).toHaveLength(4);
    for (const [index, expected] of DESIGN_QUALITY_EXEMPLARS.entries()) {
      const manifest = loaded.manifest[index];
      const image = loaded.images[index];
      expect(manifest).toMatchObject({
        imageNumber: expected.imageNumber,
        exactPath: expected.path,
        sha256: expected.sha256,
        dimensions: expected.dimensions,
        authority: "zero-authority",
      });
      expect(image?.imageNumber).toBe(expected.imageNumber);
      const bytes = Buffer.from(image!.dataUrl.replace(/^data:image\/png;base64,/, ""), "base64");
      expect(bytes.readUInt32BE(16)).toBe(expected.dimensions.width);
      expect(bytes.readUInt32BE(20)).toBe(expected.dimensions.height);
    }
  });

  it("finds packaged/source assets from module-relative roots rather than assuming the launch cwd", async () => {
    const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "exemplar-runtime-cwd-"));
    temporaryDirectories.push(temporaryRoot);
    const loaded = await loadRuntimeDesignQualityExemplars({
      cwd: temporaryRoot,
    });

    expect(loaded.images).toHaveLength(4);
    const readiness = await inspectRuntimeDesignQualityExemplarReadiness({
      cwd: temporaryRoot,
    });
    expect(readiness).toMatchObject({ ready: true, approvedImageCount: 4 });
  });

  it("reports exact approved originals and roots when none are available", async () => {
    const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "exemplar-missing-"));
    temporaryDirectories.push(temporaryRoot);
    const isolatedModuleUrl = pathToFileURL(
      path.join(temporaryRoot, "dist", "index.mjs"),
    ).href;

    const readiness = await inspectRuntimeDesignQualityExemplarReadiness({
      cwd: temporaryRoot,
      moduleUrl: isolatedModuleUrl,
    });

    expect(readiness.ready).toBe(false);
    expect(readiness.error).toContain("Approved design-quality exemplars unavailable");
    for (const expected of DESIGN_QUALITY_EXEMPLARS) {
      expect(readiness.error).toContain(expected.path);
    }
  });
});