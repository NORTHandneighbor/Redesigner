import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pool } from "@workspace/db";
import { matchCatalogItems } from "../lib/catalogMatch.js";
import {
  inferProductVisualAttributes,
  catalogCandidateRejectionReasons,
  rankCatalogCandidatesForRole,
  scoreCatalogCandidateBreakdown,
  targetFootprintFitOrientation,
  CATALOG_ROLE_MATCH_POLICY,
} from "../lib/catalogCasting.js";
import {
  buildFurnishingCandidateSnapshot,
  type CatalogRequirementSpec,
  type CatalogPromptItem,
} from "../lib/interiorRestyle.js";
import {
  defaultCatalogReferenceVerificationDependencies,
  hydrateAndVerifyCatalogReferences,
  type CatalogReferenceIdentity,
} from "../lib/catalogReferenceVerification.js";
import { verifyUploadedCatalogImage } from "../lib/catalogImageWorkflow.js";
import { loadRuntimeDesignQualityExemplars } from "../lib/designQualityExemplars.js";
import type { RoomProgram, RoomProgramRole } from "../lib/roomProgram.js";

const MAX_CANDIDATES = 500;
const requestedJobId = process.argv[2]?.trim() || undefined;
const root = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..") : process.cwd();
const resolvePath = (file: string) => path.resolve(root, file);
const timestamp = new Date().toISOString();
const reportPath = `report/catalog-role-preflight-${timestamp.replace(/[:.]/g, "-")}-${randomUUID()}.json`;

function stableValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, stableValue(entry)]),
    );
  }
  return value;
}

function fingerprint(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(stableValue(value)))
    .digest("hex");
}

async function readDatabaseSnapshot() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const catalog = await client.query("SELECT * FROM catalog_items ORDER BY id");
    const jobs = await client.query("SELECT * FROM restyle_jobs ORDER BY id");
    const active = await client.query(
      "SELECT count(*)::int AS count FROM restyle_jobs WHERE status = 'running'",
    );
    await client.query("COMMIT");
    return {
      catalogRows: catalog.rows as Array<Record<string, unknown>>,
      jobs: jobs.rows as Array<Record<string, unknown>>,
      activeJobCount: Number(active.rows[0]?.count ?? 0),
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function parseRoomTypes(value: unknown): string[] | null {
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed as string[] : null;
  } catch {
    return null;
  }
}

function candidateSummary(candidate: CatalogPromptItem) {
  const visualAttributes = candidate.visualAttributes ?? inferProductVisualAttributes(candidate);
  return {
    productId: candidate.id ?? null,
    productName: candidate.name,
    category: candidate.category,
    productSubcategory: candidate.productSubcategory ?? null,
    widthIn: candidate.widthIn ?? null,
    depthIn: candidate.depthIn ?? null,
    heightIn: candidate.heightIn ?? null,
    visualAttributes,
    visualAttributesSource: candidate.visualAttributes ? "stored_catalog" : "local_text_inference",
  };
}

function getRoleTargetFootprint(role: RoomProgramRole) {
  return role.targetFootprintIn ?? null;
}

try {
  const before = await readDatabaseSnapshot();
  if (before.activeJobCount !== 0) {
    throw new Error(`Preflight requires zero active jobs; found ${before.activeJobCount}.`);
  }
  const job = before.jobs
    .filter((row) =>
      row.status === "failed" &&
      row.pipeline_version === "v2-fresh" &&
      row.room_type === "living-room" &&
      (!requestedJobId || row.id === requestedJobId),
    )
    .sort((left, right) =>
      new Date(String(right.created_at)).getTime() - new Date(String(left.created_at)).getTime(),
    )[0];
  if (!job || typeof job.id !== "string") {
    throw new Error(requestedJobId
      ? `Requested job ${requestedJobId} is not a failed living-room v2-fresh job.`
      : "No failed living-room v2-fresh job is available.");
  }
  if (!job.room_program || typeof job.room_program !== "object" || Array.isArray(job.room_program)) {
    throw new Error("The selected job has no stored room_program object to replay unchanged.");
  }

  const roomProgram = job.room_program as RoomProgram;
  const roomDimensions = job.room_dimensions as Parameters<
    typeof buildFurnishingCandidateSnapshot
  >[2];
  const roomType = String(job.room_type);
  const styleId = typeof job.style_id === "string" ? job.style_id : undefined;
  const catalogRows = before.catalogRows;
  const roomCompatibleRows = catalogRows.filter((row) => {
    const rooms = parseRoomTypes(row.room_types);
    return rooms !== null && (rooms.length === 0 || rooms.includes(roomType));
  });
  const catalogCandidates = await matchCatalogItems(
    roomType,
    styleId,
    MAX_CANDIDATES,
    undefined,
    { includeMissingReferenceMetadata: true },
  );
  if (catalogCandidates.length !== roomCompatibleRows.length) {
    throw new Error(
      `Catalog match/query disagreement: matcher returned ${catalogCandidates.length}, ` +
      `but the frozen DB snapshot has ${roomCompatibleRows.length} room-compatible rows.`,
    );
  }

  const identities: CatalogReferenceIdentity[] = catalogRows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    category: String(row.category),
    imageStorageKey: row.image_storage_key as string | null,
    extraImageKeys: row.extra_image_keys as string | null,
    externalImageUrl: row.external_image_url as string | null,
    externalImageUrls: row.external_image_urls as string | null,
    referenceImagePreference: row.reference_image_preference as string | null,
  }));
  const referenceDependencies = {
    ...defaultCatalogReferenceVerificationDependencies(),
    decodeImage: verifyUploadedCatalogImage,
  };
  const hydrated = await hydrateAndVerifyCatalogReferences(
    catalogCandidates,
    identities,
    referenceDependencies,
    "planning",
  );
  const snapshot = buildFurnishingCandidateSnapshot(
    roomType,
    hydrated.candidates,
    roomDimensions,
    roomProgram,
    { preserveProgramRoles: true },
  );
  const frozenRoles = roomProgram.roles
    .filter((role) => role.roleIntent !== "preserve_existing_function");
  const frozenRoleIds = frozenRoles.map((role) => role.id);
  const persistedSnapshotRequirements = Array.isArray(
    (job.candidate_snapshot as { requirements?: unknown } | null)?.requirements,
  )
    ? (job.candidate_snapshot as {
        requirements: Array<{ requiredCategory?: unknown }>;
      }).requirements.map((requirement) => String(requirement.requiredCategory ?? ""))
    : [];
  const currentSnapshotRequirementIds = snapshot.requirements.map(
    (requirement) => requirement.requiredCategory,
  );
  const sameRoleIds = (left: string[], right: string[]) =>
    left.length === right.length && left.every((id, index) => id === right[index]);
  if (
    !sameRoleIds(frozenRoleIds, persistedSnapshotRequirements) ||
    !sameRoleIds(frozenRoleIds, currentSnapshotRequirementIds)
  ) {
    throw new Error(
      `Fresh preserveProgramRoles snapshot mismatch. Frozen roles: ${frozenRoleIds.join(", ")}; ` +
      `persisted snapshot: ${persistedSnapshotRequirements.join(", ")}; ` +
      `current snapshot: ${currentSnapshotRequirementIds.join(", ")}.`,
    );
  }

  const originalById = new Map(catalogCandidates.map((candidate) => [candidate.id, candidate]));
  const verificationFailureById = new Map(
    hydrated.warnings.map((warning) => [warning.productId, warning.reason]),
  );
  const usedProductIds = new Set<string>();
  const castForCoherence: CatalogPromptItem[] = [];
  const productsPassedToDesignDirector: CatalogPromptItem[] = [];
  const passedIds = new Set<string>();
  const castingRoles = frozenRoles.map((storedRole) => {
    const coherenceCast = [...castForCoherence];
    const requirement: CatalogRequirementSpec = {
      id: storedRole.id,
      label: storedRole.label,
      matchTerms: storedRole.matchTerms,
      priority: storedRole.priority,
      rationale: storedRole.rationale,
      materialBrief: storedRole.materialBrief,
      placementIntent: storedRole.placementIntent,
      roleIntent: storedRole.roleIntent,
      ...(storedRole.targetFootprintIn
        ? { targetFootprintIn: storedRole.targetFootprintIn }
        : {}),
    };
    const ranked = rankCatalogCandidatesForRole(
      requirement,
      hydrated.candidates,
      coherenceCast,
      roomProgram,
    );
    const selected = ranked.find((candidate) =>
      candidate.id && !usedProductIds.has(candidate.id));
    if (selected?.id) usedProductIds.add(selected.id);
    const rankById = new Map(ranked.flatMap((candidate, index) =>
      candidate.id ? [[candidate.id, { candidate, index }] as const] : []));
    const candidates = catalogCandidates.map((original) => {
      const current = original.id
        ? hydrated.candidates.find((candidate) => candidate.id === original.id)
        : undefined;
      const rejectionReasons = current
        ? catalogCandidateRejectionReasons(current, requirement)
        : [
            "no_current_verified_original_reference",
            ...(original.id ? [verificationFailureById.get(original.id)] : []),
          ].filter((reason): reason is string => Boolean(reason));
      const rank = original.id ? rankById.get(original.id) : undefined;
      const score = current && rejectionReasons.length === 0
        ? scoreCatalogCandidateBreakdown(
            current,
            requirement,
            coherenceCast,
            roomProgram,
          )
        : undefined;
      return {
        productId: original.id ?? null,
        productName: original.name,
        accepted: rejectionReasons.length === 0,
        rejectionReasons,
        totalScore: score?.totalScore ?? null,
        coherenceScore: score?.coherenceScore ?? null,
        rank: rank?.index ?? null,
      };
    });
    return {
      roleId: storedRole.id,
      label: storedRole.label,
      roleOrigin: "frozen_room_program",
      roleIntent: storedRole.roleIntent ?? null,
      targetFootprintIn: getRoleTargetFootprint(storedRole),
      matchTerms: storedRole.matchTerms,
      alternatives: ranked.map((candidate) => ({
        ...candidateSummary(candidate),
        footprintFitOrientation: targetFootprintFitOrientation(candidate, requirement) ?? null,
        totalScore: scoreCatalogCandidateBreakdown(
          candidate,
          requirement,
          coherenceCast,
          roomProgram,
        ).totalScore,
        coherenceScore: scoreCatalogCandidateBreakdown(
          candidate,
          requirement,
          coherenceCast,
          roomProgram,
        ).coherenceScore,
      })),
      castingDiagnostics: {
        selectedProductId: selected?.id ?? null,
        selectedProductName: selected?.name ?? null,
        totalScore: selected
          ? scoreCatalogCandidateBreakdown(
              selected, requirement, coherenceCast, roomProgram,
            ).totalScore
          : null,
        coherenceScore: selected
          ? scoreCatalogCandidateBreakdown(
              selected, requirement, coherenceCast, roomProgram,
            ).coherenceScore
          : null,
        runnersUp: ranked.filter((candidate) => candidate.id !== selected?.id).slice(0, 3)
          .map((candidate) => ({
            productId: candidate.id ?? null,
            productName: candidate.name,
            totalScore: scoreCatalogCandidateBreakdown(
              candidate, requirement, coherenceCast, roomProgram,
            ).totalScore,
            coherenceScore: scoreCatalogCandidateBreakdown(
              candidate, requirement, coherenceCast, roomProgram,
            ).coherenceScore,
          })),
        candidates,
      },
      photoVerifiedCurrentCandidateCount: ranked.length,
    };
  });
  const actualSnapshotDiagnostics = snapshot.castingDiagnostics ?? [];
  for (const role of castingRoles) {
    const actual = actualSnapshotDiagnostics.find((entry) => entry.roleId === role.roleId);
    const actualCandidates = actual?.candidates ?? [];
    const reportCandidates = role.castingDiagnostics.candidates as Array<{
      productId: string | null;
      accepted: boolean;
      rejectionReasons: string[];
    }>;
    if (
      !actual ||
      actual.selectedProductId !== role.castingDiagnostics.selectedProductId ||
      actualCandidates.length !== reportCandidates.length ||
      actualCandidates.some((candidate, index) =>
        candidate.productId !== reportCandidates[index]?.productId ||
        candidate.accepted !== reportCandidates[index]?.accepted ||
        JSON.stringify(candidate.rejectionReasons) !==
          JSON.stringify(reportCandidates[index]?.rejectionReasons))
    ) {
      throw new Error(
        `Direct frozen-role diagnostics differ from the production snapshot for ${role.roleId}.`,
      );
    }
  }
  for (const role of castingRoles) {
    const alternatives = role.alternatives as Array<{ productId: string | null }>;
    for (const alternative of alternatives) {
      const id = alternative.productId;
      if (!id || passedIds.has(id)) continue;
      const candidate = hydrated.candidates.find((entry) => entry.id === id);
      if (!candidate) continue;
      passedIds.add(id);
      productsPassedToDesignDirector.push(candidate);
    }
    const selectedId = role.castingDiagnostics.selectedProductId;
    if (typeof selectedId === "string") {
      const selected = hydrated.candidates.find((entry) => entry.id === selectedId);
      if (selected) castForCoherence.push(selected);
    }
  }
  const storedRoomProgramRoles = roomProgram.roles.map((role) => ({
    roleId: role.id,
    label: role.label,
    roleIntent: role.roleIntent ?? null,
    targetFootprintIn: getRoleTargetFootprint(role),
    matchTerms: role.matchTerms,
    snapshotRequirementMatched: snapshot.requirements.some(
      (requirement) => requirement.requiredCategory === role.id,
    ),
  }));

  const exemplars = await loadRuntimeDesignQualityExemplars({ cwd: root });
  const after = await readDatabaseSnapshot();
  const beforeCatalogFingerprint = fingerprint(before.catalogRows);
  const afterCatalogFingerprint = fingerprint(after.catalogRows);
  const beforeJobsFingerprint = fingerprint(before.jobs);
  const afterJobsFingerprint = fingerprint(after.jobs);
  const databaseUnchanged =
    beforeCatalogFingerprint === afterCatalogFingerprint &&
    beforeJobsFingerprint === afterJobsFingerprint;
  const activeJobCountRemainedZero =
    before.activeJobCount === 0 && after.activeJobCount === 0;

  const report = {
    generatedAt: timestamp,
    readOnly: true,
    providersCalled: false,
    plannerCalled: false,
    roomProgramGenerated: false,
    catalogEnrichmentCalled: false,
    catalogRoleMatchPolicy: CATALOG_ROLE_MATCH_POLICY,
    databaseWrites: 0,
    storageWrites: 0,
    job: {
      id: job.id,
      createdAt: job.created_at,
      roomType,
      pipelineVersion: job.pipeline_version,
      storedRoomProgramUsedUnchanged: true,
      storedRoomDimensionsUsedUnchanged: true,
    },
    databaseIntegrity: {
      catalogRecordCount: before.catalogRows.length,
      jobRecordCount: before.jobs.length,
      beforeCatalogFingerprint,
      afterCatalogFingerprint,
      beforeJobsFingerprint,
      afterJobsFingerprint,
      unchanged: databaseUnchanged,
      activeJobsBefore: before.activeJobCount,
      activeJobsAfter: after.activeJobCount,
      activeJobCountRemainedZero,
    },
    candidatePool: {
      roomCompatibleCatalogRows: roomCompatibleRows.length,
      matcherCandidateCount: catalogCandidates.length,
      currentOriginalsVerifiedCandidateCount: hydrated.candidates.length,
      currentOriginalsVerifiedCandidates: hydrated.candidates.map((candidate) => ({
        ...candidateSummary(candidate),
        verifiedCurrentImageCount: candidate.imageUrls?.length ?? 0,
      })),
      productsPassedToDesignDirectorCount: productsPassedToDesignDirector.length,
      productsPassedToDesignDirector: productsPassedToDesignDirector.map(candidateSummary),
      currentOriginalsVerifiedImageCount: hydrated.candidates.reduce(
        (total, candidate) => total + (candidate.imageUrls?.length ?? 0),
        0,
      ),
      referenceVerificationWarnings: hydrated.warnings.map((warning) => ({
        productId: warning.productId,
        productName: warning.productName,
        reason: warning.reason,
      })),
      visualAttributeInferenceCount: hydrated.candidates.filter(
        (candidate) => !originalById.get(candidate.id)?.visualAttributes,
      ).length,
      visualAttributeMethod:
        "stored catalog visual attributes where present; deterministic local text inference otherwise; no vision or enrichment",
    },
    approvedLocalDesignExemplars: {
      validatedCount: exemplars.images.length,
      manifest: exemplars.manifest.map((entry) => ({
        filename: entry.exactPath,
        sha256: entry.sha256,
        headers: entry.dimensions,
      })),
      modelInstanceCreated: false,
      providerCalled: false,
    },
    snapshotRoleResolution: {
      storedProgramRoleIds: frozenRoleIds,
      persistedSnapshotRequirementIds: persistedSnapshotRequirements,
      currentPureSnapshotRequirementIds: currentSnapshotRequirementIds,
      currentPureSnapshotMatchesStoredProgramRoles: sameRoleIds(
        frozenRoleIds,
        currentSnapshotRequirementIds,
      ),
      currentSnapshotUsedFallbackRoles: false,
      preserveProgramRoles: true,
      directRankMatchesActualSnapshotDiagnostics: true,
      diagnosticsSource: "actual_buildFurnishingCandidateSnapshot",
    },
    priorPreflightAttempts: [
      {
        reportPath:
          "report/catalog-role-preflight-2026-10-02T01-50-33-757Z-09aeb08e-b94f-40f6-af5f-612e33d447b8.json",
        validity: "invalid",
        reason:
          "Role diagnostics were joined against frozen role IDs after the snapshot silently switched to fallback role IDs.",
        artifactPreserved: false,
      },
      {
        reportPath:
          "report/catalog-role-preflight-2026-10-02T01-51-47-343Z-cc29362a-5e69-461e-bb3b-08095cf665eb.json",
        validity: "invalid",
        reason:
          "The report disclosed generic fallback roles instead of asserting the exact frozen role IDs.",
        artifactPreserved: false,
      },
      {
        reportPath:
          "report/catalog-role-preflight-2026-10-02T02-01-30-182Z-5c08e7c0-0ae7-4403-a09e-b69988ee2cda.json",
        validity: "direct-diagnostic-only",
        reason:
          "Direct frozen-role rank diagnostics were captured while the actual pure snapshot still used fallback roles; not a production-shaped snapshot report.",
        artifactPreserved: true,
      },
    ],
    storedRoomProgramRoles,
    roles: castingRoles,
  };

  await mkdir(resolvePath("report"), { recursive: true });
  await writeFile(resolvePath(reportPath), `${JSON.stringify(report, null, 2)}\n`, {
    flag: "wx",
  });
  const compactSummary = {
    reportPath,
    jobId: job.id,
    roleCount: castingRoles.length,
    roomCompatibleCandidates: catalogCandidates.length,
    verifiedCandidates: hydrated.candidates.length,
    verifiedImages: report.candidatePool.currentOriginalsVerifiedImageCount,
    blockers: hydrated.warnings.length,
    catalogAndJobsUnchanged: databaseUnchanged,
    activeJobs: after.activeJobCount,
  };
  console.log(JSON.stringify(compactSummary));
  if (!databaseUnchanged || !activeJobCountRemainedZero) {
    throw new Error("Read-only preflight integrity assertion failed.");
  }
} finally {
  await pool.end();
}