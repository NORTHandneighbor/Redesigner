import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DESIGN_QUALITY_EXEMPLARS = [
  {
    imageNumber: 2,
    path: "design-references/nn-quality-reference-01.png",
    sha256: "32d7c53a566c1eca4ec2c4a0353feaf30d09a8b06c2b70adff81ff6510fe1651",
    dimensions: { width: 1254, height: 1254 },
  },
  {
    imageNumber: 3,
    path: "design-references/nn-quality-reference-02.png",
    sha256: "c1e5dc766367f7e4ff0b41f7e6ae891e867d484317e02c26b623f75fd965dd5c",
    dimensions: { width: 1448, height: 1086 },
  },
  {
    imageNumber: 4,
    path: "design-references/nn-quality-reference-03.png",
    sha256: "d4e0b1cb649d951eec6378acee511dbc0a052cae5da31e7f06efcb3ee0d76a29",
    dimensions: { width: 1254, height: 1254 },
  },
  {
    imageNumber: 5,
    path: "design-references/nn-quality-reference-04.png",
    sha256: "34f9f20ed5fd694bb96152589df5f2ddb92669201d30ddada9381bbdcf1a0c16",
    dimensions: { width: 1402, height: 1122 },
  },
] as const;

export interface ExperimentReferenceManifestEntry {
  imageNumber: number;
  role: "authoritative-original-room" | "design-quality-exemplar" | "catalog-candidate-reference";
  kind: "original-room" | "design-quality-exemplar" | "catalog-candidate";
  label: string;
  authority: "sole-source-room-authority" | "zero-authority" | "product-identity-only";
  exactPath: string | null;
  sha256: string | null;
  dimensions: { width: number; height: number } | null;
  productId?: string;
}

export interface LoadedDesignQualityExemplars {
  manifest: ExperimentReferenceManifestEntry[];
  images: Array<{ dataUrl: string; imageNumber: number }>;
}

const approvedLoads = new WeakSet<object>();

function pngDimensions(buffer: Buffer): { width: number; height: number } {
  const pngSignature = "89504e470d0a1a0a";
  if (buffer.length < 24 || buffer.subarray(0, 8).toString("hex") !== pngSignature) {
    throw new Error("Design-quality exemplar is not a valid PNG");
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function freezeLoadedExemplars(
  manifest: ExperimentReferenceManifestEntry[],
  images: Array<{ dataUrl: string; imageNumber: number }>,
): LoadedDesignQualityExemplars {
  for (const entry of manifest) {
    if (entry.dimensions) Object.freeze(entry.dimensions);
    Object.freeze(entry);
  }
  for (const image of images) Object.freeze(image);
  const loaded = Object.freeze({
    manifest: Object.freeze(manifest),
    images: Object.freeze(images),
  }) as unknown as LoadedDesignQualityExemplars;
  approvedLoads.add(loaded);
  return loaded;
}

/**
 * Load the four approved originals from a project root. Each local file is
 * validated against the locked full-file SHA-256 and PNG pixel dimensions.
 */
export async function loadDesignQualityExemplars(
  workspaceRoot: string,
): Promise<LoadedDesignQualityExemplars> {
  const manifest: ExperimentReferenceManifestEntry[] = [];
  const images: Array<{ dataUrl: string; imageNumber: number }> = [];
  for (const expected of DESIGN_QUALITY_EXEMPLARS) {
    const exactPath = path.resolve(workspaceRoot, expected.path);
    let buffer: Buffer;
    try {
      buffer = await fs.readFile(exactPath);
    } catch (error) {
      throw new Error(
        `Approved design-quality exemplar missing at ${exactPath} (${expected.path})`,
        { cause: error },
      );
    }
    const sha256 = createHash("sha256").update(buffer).digest("hex");
    const dimensions = pngDimensions(buffer);
    if (sha256 !== expected.sha256) {
      throw new Error(
        `Approved design-quality exemplar hash mismatch at ${exactPath}: expected ${expected.sha256}, received ${sha256}`,
      );
    }
    if (
      dimensions.width !== expected.dimensions.width ||
      dimensions.height !== expected.dimensions.height
    ) {
      throw new Error(
        `Approved design-quality exemplar pixel-dimension mismatch at ${exactPath}: expected ${expected.dimensions.width}x${expected.dimensions.height}, received ${dimensions.width}x${dimensions.height}`,
      );
    }
    manifest.push({
      imageNumber: expected.imageNumber,
      role: "design-quality-exemplar",
      kind: "design-quality-exemplar",
      label: `IMAGE ${expected.imageNumber} — North + Neighbor design-quality exemplar; zero source-room or architectural authority`,
      authority: "zero-authority",
      exactPath: expected.path,
      sha256,
      dimensions,
    });
    images.push({
      imageNumber: expected.imageNumber,
      dataUrl: `data:image/png;base64,${buffer.toString("base64")}`,
    });
  }
  return freezeLoadedExemplars(manifest, images);
}

function ancestorDirectories(directory: string): string[] {
  const result: string[] = [];
  let current = path.resolve(directory);
  for (;;) {
    result.push(current);
    const parent = path.dirname(current);
    if (parent === current) return result;
    current = parent;
  }
}

/**
 * Runtime roots cover development (workspace cwd), artifact cwd, and a
 * packaged dist directory containing build-copied originals. Module-relative
 * roots are considered before cwd so launching from an unrelated directory
 * cannot select unrelated files.
 */
export function designQualityExemplarRoots(
  cwd = process.cwd(),
  moduleUrl = import.meta.url,
): string[] {
  const moduleDirectory = path.dirname(fileURLToPath(moduleUrl));
  const roots = [
    ...ancestorDirectories(moduleDirectory),
    ...ancestorDirectories(cwd),
  ];
  return [...new Set(roots)];
}

export async function loadRuntimeDesignQualityExemplars(
  options: { cwd?: string; moduleUrl?: string } = {},
): Promise<LoadedDesignQualityExemplars> {
  const roots = designQualityExemplarRoots(options.cwd, options.moduleUrl);
  const tried: string[] = [];
  let lastError: unknown;
  for (const root of roots) {
    tried.push(root);
    try {
      return await loadDesignQualityExemplars(root);
    } catch (error) {
      lastError = error;
      // Continue only when this candidate has no first approved image. A
      // present-but-drifted file must fail closed rather than be hidden by a
      // later copy of the originals.
      if (
        error instanceof Error &&
        !error.message.startsWith("Approved design-quality exemplar missing at")
      ) {
        throw error;
      }
    }
  }
  const expectedNames = DESIGN_QUALITY_EXEMPLARS.map((item) => item.path).join(", ");
  throw new Error(
    `Approved design-quality exemplars unavailable; expected ${expectedNames}. Searched project roots: ${tried.join(", ")}`,
    { cause: lastError },
  );
}

export interface DesignQualityExemplarReadiness {
  ready: boolean;
  approvedImageCount: number;
  manifest: ExperimentReferenceManifestEntry[];
  error?: string;
}

/**
 * Provider-free readiness probe for API health/startup reporting. It reads and
 * validates the local approved media and never contacts an image provider.
 */
export async function inspectRuntimeDesignQualityExemplarReadiness(
  options: { cwd?: string; moduleUrl?: string } = {},
): Promise<DesignQualityExemplarReadiness> {
  try {
    const loaded = await loadRuntimeDesignQualityExemplars(options);
    return {
      ready: true,
      approvedImageCount: loaded.images.length,
      manifest: loaded.manifest,
    };
  } catch (error) {
    return {
      ready: false,
      approvedImageCount: 0,
      manifest: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Only byte-validated loader results may arm the production provider guard. */
export function isApprovedDesignQualityExemplarLoad(
  value: LoadedDesignQualityExemplars,
): boolean {
  return approvedLoads.has(value);
}