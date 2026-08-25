import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq } from "drizzle-orm";
import {
  db,
  catalogItems,
  fitCheckOverridesTable,
  homeImagesTable,
  roomMeasurementsTable,
} from "@workspace/db";
import {
  CheckRoomProductFitBody,
  CreateFitCheckOverrideBody,
  SaveRoomMeasurementBody,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/requireAuth.js";
import { requireAdmin } from "../lib/adminAccess.js";
import {
  evaluateFit,
  FIT_DISCLAIMER,
  FIT_LABELS,
  type FitCheckPlacement,
  validateRoomMeasurement,
} from "../lib/fitCheck.js";

const router: IRouter = Router();

function paramId(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? raw[0] ?? "" : raw ?? "";
}

async function getOwnedHomeImage(id: string, userId: string, res: Response) {
  const [image] = await db
    .select()
    .from(homeImagesTable)
    .where(and(eq(homeImagesTable.id, id), eq(homeImagesTable.ownerId, userId)))
    .limit(1);
  if (!image) {
    res.status(404).json({ error: "Room project not found" });
    return null;
  }
  return image;
}

function measurementPayload(row: typeof roomMeasurementsTable.$inferSelect) {
  return {
    id: row.id,
    homeImageId: row.homeImageId,
    roomName: row.roomName,
    roomType: row.roomType,
    lengthIn: row.lengthIn,
    widthIn: row.widthIn,
    ceilingHeightIn: row.ceilingHeightIn,
    walls: row.walls,
    doors: row.doors,
    windows: row.windows,
    obstacles: row.obstacles,
    deliveryPath: row.deliveryPath,
    photoStorageKeys: JSON.parse(row.photoStorageKeys || "[]") as string[],
    walkthroughVideoStorageKey: row.walkthroughVideoStorageKey,
    confirmed: !!row.confirmedAt,
    status: row.status,
    validationErrors: row.validationErrors,
    confirmedAt: row.confirmedAt,
    submittedAt: row.submittedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function catalogPayload(row: typeof catalogItems.$inferSelect) {
  const parseArray = (value: string | null) => {
    try {
      const parsed = JSON.parse(value || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  return {
    id: row.id,
    name: row.name,
    shopUrl: row.shopUrl,
    imageStorageKey: row.imageStorageKey,
    imageUrl: row.externalImageUrl ?? null,
    extraImageStorageKeys: parseArray(row.extraImageKeys),
    extraImageUrls: [],
    category: row.category,
    designDirections: parseArray(row.designDirections),
    roomTypes: parseArray(row.roomTypes),
    styles: parseArray(row.styles),
    price: row.price,
    widthIn: row.widthIn,
    depthIn: row.depthIn,
    heightIn: row.heightIn,
    packagedWidthIn: row.packagedWidthIn,
    packagedDepthIn: row.packagedDepthIn,
    packagedHeightIn: row.packagedHeightIn,
    requiredFrontClearanceIn: row.requiredFrontClearanceIn,
    requiredSideClearanceIn: row.requiredSideClearanceIn,
    requiredBackClearanceIn: row.requiredBackClearanceIn,
    measurementSource: row.measurementSource,
    dimensionsVerifiedAt: row.dimensionsVerifiedAt,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * GET /home-images/:id/measurements
 * Retrieve a resumable measurement draft for the authenticated project owner.
 */
router.get("/home-images/:id/measurements", requireAuth, async (req: Request, res: Response) => {
  const id = paramId(req.params.id);
  const image = await getOwnedHomeImage(id, req.user!.sub, res);
  if (!image) return;
  const [measurement] = await db
    .select()
    .from(roomMeasurementsTable)
    .where(eq(roomMeasurementsTable.homeImageId, image.id))
    .limit(1);
  res.json({ measurement: measurement ? measurementPayload(measurement) : null });
});

/**
 * PUT /home-images/:id/measurements
 * Autosave a draft. Incomplete fields are retained with server-calculated
 * warnings so clients can safely resume and submit later.
 */
router.put("/home-images/:id/measurements", requireAuth, async (req: Request, res: Response) => {
  const parsed = SaveRoomMeasurementBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Measurement data is incomplete or malformed." });
    return;
  }
  const id = paramId(req.params.id);
  const image = await getOwnedHomeImage(id, req.user!.sub, res);
  if (!image) return;

  const { value, issues } = validateRoomMeasurement(parsed.data, false);
  const values = {
    homeImageId: image.id,
    roomName: value.roomName,
    roomType: value.roomType,
    lengthIn: value.lengthIn,
    widthIn: value.widthIn,
    ceilingHeightIn: value.ceilingHeightIn,
    walls: value.walls,
    doors: value.doors,
    windows: value.windows,
    obstacles: value.obstacles,
    deliveryPath: value.deliveryPath,
    photoStorageKeys: JSON.stringify(value.photoStorageKeys),
    walkthroughVideoStorageKey: value.walkthroughVideoStorageKey,
    status: "draft",
    validationErrors: issues,
    confirmedAt: value.confirmed ? new Date() : null,
    submittedAt: null,
    updatedAt: new Date(),
  };
  const [measurement] = await db
    .insert(roomMeasurementsTable)
    .values(values)
    .onConflictDoUpdate({
      target: roomMeasurementsTable.homeImageId,
      set: values,
    })
    .returning();
  req.log.info({ homeImageId: image.id, issueCount: issues.length }, "Room measurement draft saved");
  res.json(measurementPayload(measurement));
});

/** POST /home-images/:id/measurements/submit */
router.post("/home-images/:id/measurements/submit", requireAuth, async (req: Request, res: Response) => {
  const id = paramId(req.params.id);
  const image = await getOwnedHomeImage(id, req.user!.sub, res);
  if (!image) return;
  const [stored] = await db
    .select()
    .from(roomMeasurementsTable)
    .where(eq(roomMeasurementsTable.homeImageId, image.id))
    .limit(1);
  if (!stored) {
    res.status(404).json({ error: "Save your room measurement draft before submitting." });
    return;
  }

  const { value, issues } = validateRoomMeasurement(measurementPayload(stored), true);
  const hasErrors = issues.some(issue => issue.severity === "error");
  const [measurement] = await db
    .update(roomMeasurementsTable)
    .set({
      roomName: value.roomName,
      roomType: value.roomType,
      lengthIn: value.lengthIn,
      widthIn: value.widthIn,
      ceilingHeightIn: value.ceilingHeightIn,
      walls: value.walls,
      doors: value.doors,
      windows: value.windows,
      obstacles: value.obstacles,
      deliveryPath: value.deliveryPath,
      photoStorageKeys: JSON.stringify(value.photoStorageKeys),
      walkthroughVideoStorageKey: value.walkthroughVideoStorageKey,
      status: hasErrors ? "draft" : "submitted",
      validationErrors: issues,
      confirmedAt: value.confirmed ? (stored.confirmedAt ?? new Date()) : null,
      submittedAt: hasErrors ? null : new Date(),
      updatedAt: new Date(),
    })
    .where(eq(roomMeasurementsTable.id, stored.id))
    .returning();
  req.log.info({ homeImageId: image.id, submitted: !hasErrors, issueCount: issues.length }, "Room measurement submission evaluated");
  res.json({ submitted: !hasErrors, measurement: measurementPayload(measurement), issues });
});

/** POST /home-images/:id/fit-check */
router.post("/home-images/:id/fit-check", requireAuth, async (req: Request, res: Response) => {
  const parsed = CheckRoomProductFitBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A catalog product and proposed placement are required." });
    return;
  }
  const id = paramId(req.params.id);
  const image = await getOwnedHomeImage(id, req.user!.sub, res);
  if (!image) return;
  const [product] = await db
    .select()
    .from(catalogItems)
    .where(eq(catalogItems.id, parsed.data.productId))
    .limit(1);
  if (!product) {
    res.status(404).json({ error: "Catalog product not found." });
    return;
  }
  const [measurement] = await db
    .select()
    .from(roomMeasurementsTable)
    .where(eq(roomMeasurementsTable.homeImageId, image.id))
    .limit(1);
  if (!measurement) {
    res.json({
      status: "NEEDS_REVIEW",
      label: FIT_LABELS.NEEDS_REVIEW,
      reasons: ["Measure and submit this room before requesting a fit check."],
      productId: product.id,
      disclaimer: FIT_DISCLAIMER,
    });
    return;
  }
  const freshValidation = validateRoomMeasurement(measurementPayload(measurement), true);
  if (measurement.status !== "submitted" || freshValidation.issues.some(issue => issue.severity === "error")) {
    res.json({
      status: "NEEDS_REVIEW",
      label: FIT_LABELS.NEEDS_REVIEW,
      reasons: ["Submit a complete, valid room measurement packet before requesting a verified fit result."],
      productId: product.id,
      disclaimer: FIT_DISCLAIMER,
    });
    return;
  }
  const result = evaluateFit(measurement, product, parsed.data.placement as FitCheckPlacement);
  res.json(result);
});

/** GET /fit-check/designer/rooms */
router.get("/fit-check/designer/rooms", requireAdmin, async (_req: Request, res: Response) => {
  const rows = await db
    .select({
      homeImageId: roomMeasurementsTable.homeImageId,
      roomName: roomMeasurementsTable.roomName,
      roomType: roomMeasurementsTable.roomType,
      status: roomMeasurementsTable.status,
      submittedAt: roomMeasurementsTable.submittedAt,
    })
    .from(roomMeasurementsTable)
    .where(eq(roomMeasurementsTable.status, "submitted"))
    .orderBy(desc(roomMeasurementsTable.submittedAt));
  res.json(rows);
});

/** GET /fit-check/designer/rooms/:id */
router.get("/fit-check/designer/rooms/:id", requireAdmin, async (req: Request, res: Response) => {
  const id = paramId(req.params.id);
  const [image] = await db.select().from(homeImagesTable).where(eq(homeImagesTable.id, id)).limit(1);
  const [measurement] = await db.select().from(roomMeasurementsTable).where(eq(roomMeasurementsTable.homeImageId, id)).limit(1);
  if (!image || !measurement) {
    res.status(404).json({ error: "Room measurement packet not found." });
    return;
  }
  const [products, overrides] = await Promise.all([
    db.select().from(catalogItems).orderBy(desc(catalogItems.createdAt)),
    db.select().from(fitCheckOverridesTable).where(eq(fitCheckOverridesTable.homeImageId, id)).orderBy(desc(fitCheckOverridesTable.createdAt)),
  ]);
  res.json({
    homeImage: image,
    measurement: measurementPayload(measurement),
    products: products.map(catalogPayload),
    overrides,
  });
});

/** POST /fit-check/designer/rooms/:id/overrides */
router.post("/fit-check/designer/rooms/:id/overrides", requireAdmin, async (req: Request, res: Response) => {
  const parsed = CreateFitCheckOverrideBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a product, status, and an override note." });
    return;
  }
  const homeImageId = paramId(req.params.id);
  const [[image], [product]] = await Promise.all([
    db.select().from(homeImagesTable).where(eq(homeImagesTable.id, homeImageId)).limit(1),
    db.select().from(catalogItems).where(eq(catalogItems.id, parsed.data.productId)).limit(1),
  ]);
  if (!image || !product) {
    res.status(404).json({ error: "Room project or catalog product not found." });
    return;
  }
  const [override] = await db
    .insert(fitCheckOverridesTable)
    .values({
      homeImageId,
      productId: product.id,
      originalStatus: parsed.data.originalStatus,
      overrideStatus: parsed.data.overrideStatus,
      note: parsed.data.note.trim(),
      reviewerUserId: req.user!.sub,
    })
    .returning();
  req.log.info({ homeImageId, productId: product.id, overrideId: override.id }, "Designer fit-check override recorded");
  res.status(201).json(override);
});

export default router;