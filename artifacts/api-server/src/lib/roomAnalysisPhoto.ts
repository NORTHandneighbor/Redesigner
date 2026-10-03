/** Versioned photo-observation contract used by roomAnalysis.ts.
 * Numeric physical dimensions are never inferred by the customer vision mode.
 */
export type ObservationProvenance = "visually-observed" | "visually-estimated" | "unknown";
export type Confidence = "low" | "medium" | "high" | "unknown";
export interface Observation { description: string | null; confidence: Confidence; provenance: ObservationProvenance }
export interface LocatedObservation extends Observation { id: string; wallId: string | null; position: string | null }
export interface PhotoWall extends Observation {
  id: string; label: string; position: "left" | "right" | "back" | "foreground" | "unknown";
  oppositeWallId: string | null; usableForFurniture: boolean | null; widthIn: null; heightIn: null;
}
export const FUNCTIONAL_ROLES = ["seating", "rug", "window-treatment", "ceiling", "media-storage", "table",
  "storage", "work", "sleep", "dining", "wall", "console", "supporting", "unknown"] as const;
export type FunctionalRole = typeof FUNCTIONAL_ROLES[number];
export const CUSTOMER_PHOTO_POLICY = "replacement-aware-v1";
export interface RoomPhotoObservations {
  roomType: Observation;
  visibleWalls: PhotoWall[];
  windows: Array<LocatedObservation & { widthIn: null; heightIn: null }>;
  doorsAndOpenings: Array<LocatedObservation & { kind: "door" | "passage" | "archway" | "unknown"; widthIn: null; swingsIntoRoom: boolean | null }>;
  permanentFeatures: LocatedObservation[];
  existingFurniture: Array<LocatedObservation & { productType: string | null; functionalRole?: FunctionalRole; zoneId?: string | null }>;
  focalArea: Observation & { wallId: string | null; kind?: "media-wall" | "architectural-wall" | "seating-zone" | "unknown" };
  ceilingGeometry?: Observation & { shape: "flat" | "sloped" | "vaulted" | "unknown" };
  ceilingFixtures: LocatedObservation[];
  circulationPaths: LocatedObservation[];
  usableFurnitureZones: Array<LocatedObservation & { suitableFor: string[]; blockedBy: string[] }>;
  relativeScale: Observation;
  dimensions: { roomWidthFt: null; roomLengthFt: null; ceilingHeightFt: null };
  unknowns: string[];
}
export interface PhotoRoomAnalysis {
  version: 2; sourceSha256: string; analyzedAt: string; provider: string;
  policy?: typeof CUSTOMER_PHOTO_POLICY;
  observations: RoomPhotoObservations;
}
export interface CustomerMeasurements {
  roomWidthFt?: number; roomLengthFt?: number; ceilingHeightFt?: number;
  wallWidthsIn?: Record<string, number>; doorWidthsIn?: Record<string, number>; windowWidthsIn?: Record<string, number>;
  zoneDimensionsIn?: Record<string, { widthIn: number; depthIn: number }>;
  productDimensionsIn?: Record<string, { widthIn?: number; depthIn?: number; heightIn?: number }>;
}
export interface MeasuredValue { value: number | null; provenance: "user-measured" | "unknown" }
export interface EffectiveMeasurements {
  roomWidthFt: MeasuredValue; roomLengthFt: MeasuredValue; ceilingHeightFt: MeasuredValue;
  wallWidthsIn: Record<string, MeasuredValue>; doorWidthsIn: Record<string, MeasuredValue>; windowWidthsIn: Record<string, MeasuredValue>;
  zoneDimensionsIn: Record<string, { widthIn: MeasuredValue; depthIn: MeasuredValue }>;
}
const string = { type: "string", minLength: 1, maxLength: 350 };
const nullableText = { anyOf: [string, { type: "null" }] };
export const PHOTO_WALL_REFERENCE_RULE =
  "Determine visibleWalls first, including only walls visibly represented in the photograph. " +
  "Every cross-object wall reference (wallId, oppositeWallId, focalArea.wallId, and any other wall-reference field) MUST be null " +
  "or exactly match an existing visibleWalls[].id already declared in that inventory. " +
  "If an opposite wall is not visibly represented and declared in visibleWalls, use null for oppositeWallId, even if its existence is implied. " +
  "For every other wall-reference field, use null if the wall is undeclared or its association is uncertain. " +
  "Never create an ID only inside a reference field. Never invent or append a missing wall object to satisfy a reference, " +
  "and never substitute a different wall ID. Before responding, check every non-null wall reference against the declared visibleWalls IDs; " +
  "missing references will be rejected, never repaired or coerced.";
export const PHOTO_OBSERVATION_EVIDENCE_RULE =
  'For every observation, provenance and confidence must agree. If provenance is "unknown", confidence MUST be exactly "unknown": ' +
  'never pair unknown provenance with "high", "medium", or "low" confidence. If confidence is "unknown", do NOT use "visually-observed" ' +
  'provenance or claim visual confirmation. "visually-observed" requires "low", "medium", or "high" confidence. ' +
  '"visually-estimated" may use any confidence value, but estimates with "unknown" confidence remain unconfirmed. ' +
  'For unsupported or unknown observations, return provenance "unknown" AND confidence "unknown" together. ' +
  'Check these pairs before responding; contradictory responses will be rejected, never repaired or coerced.';
const nullableId = { description: PHOTO_WALL_REFERENCE_RULE,
  anyOf: [{ type: "string", minLength: 1, maxLength: 80 }, { type: "null" }] };
const id = { type: "string", minLength: 1, maxLength: 80, pattern: "^[a-zA-Z0-9_-]+$" };
const bool = { anyOf: [{ type: "boolean" }, { type: "null" }] };
const object = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, properties, required: Object.keys(properties) });
const array = (items: unknown, maxItems = 24) => ({ type: "array", items, maxItems });
const observation = {
  description: nullableText, confidence: { type: "string", enum: ["low", "medium", "high", "unknown"],
    description: PHOTO_OBSERVATION_EVIDENCE_RULE },
  provenance: { type: "string", enum: ["visually-observed", "visually-estimated", "unknown"],
    description: PHOTO_OBSERVATION_EVIDENCE_RULE },
};
const located = { ...observation, id, wallId: nullableId, position: nullableText };
export const PHOTO_ROOM_OBSERVATIONS_SCHEMA = object({
  roomType: object(observation),
  visibleWalls: array(object({ ...observation, id, label: string,
    position: { type: "string", enum: ["left", "right", "back", "foreground", "unknown"] },
    oppositeWallId: nullableId, usableForFurniture: bool, widthIn: { type: "null" }, heightIn: { type: "null" } }), 12),
  windows: array(object({ ...located, widthIn: { type: "null" }, heightIn: { type: "null" } }), 16),
  doorsAndOpenings: array(object({ ...located, kind: { type: "string", enum: ["door", "passage", "archway", "unknown"] },
    widthIn: { type: "null" }, swingsIntoRoom: bool }), 16),
  permanentFeatures: array(object(located)),
  existingFurniture: array(object({ ...located, productType: nullableText,
    functionalRole: { type: "string", enum: FUNCTIONAL_ROLES,
      description: "Identify visible functional furnishings: sofas/seating, rugs, curtains/window treatments, media/TV furniture, tables and storage. Built-ins remain permanentFeatures, not replaceable furniture." },
    zoneId: { anyOf: [{ type: "string", minLength: 1, maxLength: 80 }, { type: "null" }],
      description: "An id already present in usableFurnitureZones, including an occupied replacement footprint, or null. Never invent a zone ID." } })),
  focalArea: object({ ...observation, wallId: nullableId,
    kind: { type: "string", enum: ["media-wall", "architectural-wall", "seating-zone", "unknown"],
      description: "A TV/media wall can be a focal wall; a sofa footprint is a seating zone, not automatically a focal wall." } }),
  ceilingGeometry: object({ ...observation,
    shape: { type: "string", enum: ["flat", "sloped", "vaulted", "unknown"],
      description: "Sloped/vaulted requires clear visible structural evidence, visually-observed provenance and medium/high confidence. Perspective alone is not evidence. If uncertain use unknown." } }),
  ceilingFixtures: array(object(located), 12),
  circulationPaths: array(object(located), 16),
  usableFurnitureZones: array(object({ ...located, suitableFor: array(string, 12), blockedBy: array(id, 16) }), 16),
  relativeScale: object(observation),
  dimensions: object({ roomWidthFt: { type: "null" }, roomLengthFt: { type: "null" }, ceilingHeightFt: { type: "null" } }),
  unknowns: array(string),
});

export class RoomAnalysisWallReferenceError extends Error {
  constructor(readonly field: string, readonly wallId: string) {
    super(`Room Analysis references an unobserved wall at ${field}: ${wallId}`);
    this.name = "RoomAnalysisWallReferenceError";
  }
}
export class RoomAnalysisObservationEvidenceError extends Error {
  constructor(readonly observationPath: string, readonly provenance: ObservationProvenance, readonly confidence: Confidence) {
    const rule = provenance === "unknown"
      ? "Unknown observations must have unknown confidence"
      : "Unknown confidence must not be treated as visually confirmed";
    super(`${rule} at ${observationPath}: provenance=${JSON.stringify(provenance)}, confidence=${JSON.stringify(confidence)}`);
    this.name = "RoomAnalysisObservationEvidenceError";
  }
}

/** Inspect every wall-reference field without repairing or mutating provider observations. */
function validateWallReferences(value: unknown, walls: Set<string>, path = ""): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => validateWallReferences(item, walls, `${path}[${i}]`));
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      const field = path ? `${path}.${key}` : key;
      if (/wallId$/i.test(key) && child !== null && !walls.has(child as string))
        throw new RoomAnalysisWallReferenceError(field, child as string);
      validateWallReferences(child, walls, field);
    }
  }
}

/** Keep local validation and strict provider schema identical, including nullability. */
function validate(value: unknown, schema: any, at: string, allowLegacy = false): void {
  if (schema.anyOf) {
    if (!schema.anyOf.some((s: unknown) => { try { validate(value, s, at, allowLegacy); return true; } catch { return false; } }))
      throw new Error(`${at}: invalid nullable observation`);
    return;
  }
  if (schema.type === "null") { if (value !== null) throw new Error(`${at}: physical dimensions must be unknown, not estimated`); return; }
  if (schema.type === "string") {
    if (typeof value !== "string" || (schema.minLength && value.length < schema.minLength) ||
      (schema.maxLength && value.length > schema.maxLength) || (schema.enum && !schema.enum.includes(value)) ||
      (schema.pattern && !new RegExp(schema.pattern).test(value)))
      throw new Error(`${at}: invalid observation text`);
    return;
  }
  if (schema.type === "boolean") { if (typeof value !== "boolean") throw new Error(`${at}: invalid observation flag`); return; }
  if (schema.type === "array") {
    if (!Array.isArray(value) || value.length > schema.maxItems) throw new Error(`${at}: invalid observation list`);
    value.forEach((v, i) => validate(v, schema.items, `${at}[${i}]`, allowLegacy)); return;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${at}: missing observation object`);
  const record = value as Record<string, unknown>;
  // Older persisted evidence remains readable, without adding or rewriting observations.
  // New provider responses are always validated with allowLegacy=false.
  const optional = allowLegacy ? at === "Room Analysis" ? ["ceilingGeometry"]
    : at === "Room Analysis.focalArea" ? ["kind"]
    : /^Room Analysis.existingFurniture\[\d+\]$/.test(at) ? ["functionalRole", "zoneId"] : [] : [];
  if (Object.keys(record).some(k => !Object.hasOwn(schema.properties, k)) || schema.required.some((k: string) => !Object.hasOwn(record, k) && !optional.includes(k)))
    throw new Error(`${at}: observation fields do not match schema`);
  for (const [k, s] of Object.entries(schema.properties)) {
    if (!Object.hasOwn(record, k) && optional.includes(k)) continue;
    validate(record[k], s, `${at}.${k}`, allowLegacy);
  }
  // Cross-field semantics are intentional post-schema checks. The strict
  // provider schema describes them on both fields; do not repair invalid pairs.
  if (Object.hasOwn(schema.properties, "provenance") && Object.hasOwn(schema.properties, "confidence") &&
    (record.provenance === "unknown" && record.confidence !== "unknown" ||
      record.confidence === "unknown" && record.provenance === "visually-observed")) {
    throw new RoomAnalysisObservationEvidenceError(at.replace(/^Room Analysis\./, ""),
      record.provenance as ObservationProvenance, record.confidence as Confidence);
  }
}
export function validatePhotoObservations(value: unknown, options: { allowLegacy?: boolean } = {}): RoomPhotoObservations {
  validate(value, PHOTO_ROOM_OBSERVATIONS_SCHEMA, "Room Analysis", options.allowLegacy);
  const v = value as RoomPhotoObservations;
  // Intentional post-schema graph checks: uniqueness and cross-object references
  // cannot be expressed by the provider's supported strict JSON-schema subset.
  const walls = new Set(v.visibleWalls.map(w => w.id));
  const all = [...v.visibleWalls, ...v.windows, ...v.doorsAndOpenings, ...v.permanentFeatures,
    ...v.existingFurniture, ...v.ceilingFixtures, ...v.circulationPaths, ...v.usableFurnitureZones];
  if (new Set(all.map(o => o.id)).size !== all.length) throw new Error("Room Analysis contains duplicate observation IDs");
  validateWallReferences(v, walls);
  if (v.existingFurniture.some(f => f.zoneId != null && !v.usableFurnitureZones.some(z => z.id === f.zoneId)))
    throw new Error("Room Analysis furniture references an unobserved zone");
  if (v.ceilingGeometry && ["sloped", "vaulted"].includes(v.ceilingGeometry.shape) &&
    (v.ceilingGeometry.provenance !== "visually-observed" || !["medium", "high"].includes(v.ceilingGeometry.confidence)))
    throw new Error("Sloped/vaulted ceiling geometry requires clear observed structural evidence; uncertain geometry must be unknown");
  if (v.usableFurnitureZones.some(z => z.blockedBy.some(id => !all.some(o => o.id === id))))
    throw new Error("Room Analysis zone references an unknown obstruction");
  return v;
}
export function validateCustomerMeasurements(m: CustomerMeasurements, selectedProductIds?: string[]): void {
  const numbers = [m.roomWidthFt, m.roomLengthFt, m.ceilingHeightFt,
    ...Object.values(m.wallWidthsIn ?? {}), ...Object.values(m.doorWidthsIn ?? {}), ...Object.values(m.windowWidthsIn ?? {}),
    ...Object.values(m.zoneDimensionsIn ?? {}).flatMap(z => [z.widthIn, z.depthIn]),
    ...Object.values(m.productDimensionsIn ?? {}).flatMap(p => [p.widthIn, p.depthIn, p.heightIn])].filter(x => x !== undefined);
  if (numbers.some(x => !Number.isFinite(x) || x! <= 0 || x! > 100_000)) throw new Error("Measurements must be positive finite numbers.");
  for (const group of [m.wallWidthsIn, m.doorWidthsIn, m.windowWidthsIn, m.zoneDimensionsIn])
    if (group && (Object.keys(group).length > 24 || Object.keys(group).some(k => !/^[a-zA-Z0-9_-]{1,80}$/.test(k))))
      throw new Error("Measurement labels must match Room Analysis IDs.");
  if (m.productDimensionsIn && (Object.keys(m.productDimensionsIn).length > 12 ||
    Object.entries(m.productDimensionsIn).some(([id, dims]) => !/^[a-zA-Z0-9_-]{1,80}$/.test(id) ||
      ![dims.widthIn, dims.depthIn, dims.heightIn].some(v => v !== undefined) ||
      (selectedProductIds && !selectedProductIds.includes(id)))))
    throw new Error("Product measurements must belong to a selected product.");
}
export function applyCustomerMeasurements(analysis: PhotoRoomAnalysis, m: CustomerMeasurements): EffectiveMeasurements {
  validateCustomerMeasurements(m);
  const measured = (value?: number): MeasuredValue => value === undefined
    ? { value: null, provenance: "unknown" } : { value, provenance: "user-measured" };
  const map = (ids: string[], values?: Record<string, number>) =>
    Object.fromEntries([...new Set([...ids, ...Object.keys(values ?? {})])].map(id => [id, measured(values?.[id])]));
  return {
    roomWidthFt: measured(m.roomWidthFt), roomLengthFt: measured(m.roomLengthFt), ceilingHeightFt: measured(m.ceilingHeightFt),
    wallWidthsIn: map(analysis.observations.visibleWalls.map(w => w.id), m.wallWidthsIn),
    doorWidthsIn: map(analysis.observations.doorsAndOpenings.map(w => w.id), m.doorWidthsIn),
    windowWidthsIn: map(analysis.observations.windows.map(w => w.id), m.windowWidthsIn),
    zoneDimensionsIn: Object.fromEntries([...new Set([...analysis.observations.usableFurnitureZones.map(z => z.id),
      ...Object.keys(m.zoneDimensionsIn ?? {})])].map(id => [id, {
        widthIn: measured(m.zoneDimensionsIn?.[id]?.widthIn), depthIn: measured(m.zoneDimensionsIn?.[id]?.depthIn),
      }])),
  };
}