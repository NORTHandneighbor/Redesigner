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
export interface RoomPhotoObservations {
  roomType: Observation;
  visibleWalls: PhotoWall[];
  windows: Array<LocatedObservation & { widthIn: null; heightIn: null }>;
  doorsAndOpenings: Array<LocatedObservation & { kind: "door" | "passage" | "archway" | "unknown"; widthIn: null; swingsIntoRoom: boolean | null }>;
  permanentFeatures: LocatedObservation[];
  existingFurniture: Array<LocatedObservation & { productType: string | null }>;
  focalArea: Observation & { wallId: string | null };
  ceilingFixtures: LocatedObservation[];
  circulationPaths: LocatedObservation[];
  usableFurnitureZones: Array<LocatedObservation & { suitableFor: string[]; blockedBy: string[] }>;
  relativeScale: Observation;
  dimensions: { roomWidthFt: null; roomLengthFt: null; ceilingHeightFt: null };
  unknowns: string[];
}
export interface PhotoRoomAnalysis {
  version: 2; sourceSha256: string; analyzedAt: string; provider: string;
  observations: RoomPhotoObservations;
}
export interface CustomerMeasurements {
  roomWidthFt?: number; roomLengthFt?: number; ceilingHeightFt?: number;
  wallWidthsIn?: Record<string, number>; doorWidthsIn?: Record<string, number>; windowWidthsIn?: Record<string, number>;
  zoneDimensionsIn?: Record<string, { widthIn: number; depthIn: number }>;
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
  "Every wall reference (wallId, oppositeWallId, focalArea.wallId, and any other wall-reference field) MUST be null " +
  "or exactly match an id already present in visibleWalls. Determine visibleWalls first. " +
  "If a wall is unseen or its association is uncertain, use null. Never invent or append a missing wall to satisfy a reference.";
const nullableId = { description: PHOTO_WALL_REFERENCE_RULE,
  anyOf: [{ type: "string", minLength: 1, maxLength: 80 }, { type: "null" }] };
const id = { type: "string", minLength: 1, maxLength: 80, pattern: "^[a-zA-Z0-9_-]+$" };
const bool = { anyOf: [{ type: "boolean" }, { type: "null" }] };
const object = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, properties, required: Object.keys(properties) });
const array = (items: unknown, maxItems = 24) => ({ type: "array", items, maxItems });
const observation = {
  description: nullableText, confidence: { type: "string", enum: ["low", "medium", "high", "unknown"] },
  provenance: { type: "string", enum: ["visually-observed", "visually-estimated", "unknown"] },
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
  existingFurniture: array(object({ ...located, productType: nullableText })),
  focalArea: object({ ...observation, wallId: nullableId }),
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
function validate(value: unknown, schema: any, at: string): void {
  if (schema.anyOf) {
    if (!schema.anyOf.some((s: unknown) => { try { validate(value, s, at); return true; } catch { return false; } }))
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
    value.forEach((v, i) => validate(v, schema.items, `${at}[${i}]`)); return;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${at}: missing observation object`);
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(k => !Object.hasOwn(schema.properties, k)) || schema.required.some((k: string) => !Object.hasOwn(record, k)))
    throw new Error(`${at}: observation fields do not match schema`);
  for (const [k, s] of Object.entries(schema.properties)) validate(record[k], s, `${at}.${k}`);
}
export function validatePhotoObservations(value: unknown): RoomPhotoObservations {
  validate(value, PHOTO_ROOM_OBSERVATIONS_SCHEMA, "Room Analysis");
  const v = value as RoomPhotoObservations;
  // Intentional post-schema graph checks: uniqueness and cross-object references
  // cannot be expressed by the provider's supported strict JSON-schema subset.
  const walls = new Set(v.visibleWalls.map(w => w.id));
  const all = [...v.visibleWalls, ...v.windows, ...v.doorsAndOpenings, ...v.permanentFeatures,
    ...v.existingFurniture, ...v.ceilingFixtures, ...v.circulationPaths, ...v.usableFurnitureZones];
  if (new Set(all.map(o => o.id)).size !== all.length) throw new Error("Room Analysis contains duplicate observation IDs");
  validateWallReferences(v, walls);
  if (v.usableFurnitureZones.some(z => z.blockedBy.some(id => !all.some(o => o.id === id))))
    throw new Error("Room Analysis zone references an unknown obstruction");
  for (const o of [v.roomType, v.focalArea, v.relativeScale, ...all])
    if (o.provenance === "unknown" && o.confidence !== "unknown") throw new Error("Unknown observations must have unknown confidence");
  return v;
}
export function validateCustomerMeasurements(m: CustomerMeasurements): void {
  const numbers = [m.roomWidthFt, m.roomLengthFt, m.ceilingHeightFt,
    ...Object.values(m.wallWidthsIn ?? {}), ...Object.values(m.doorWidthsIn ?? {}), ...Object.values(m.windowWidthsIn ?? {}),
    ...Object.values(m.zoneDimensionsIn ?? {}).flatMap(z => [z.widthIn, z.depthIn])].filter(x => x !== undefined);
  if (numbers.some(x => !Number.isFinite(x) || x! <= 0 || x! > 100_000)) throw new Error("Measurements must be positive finite numbers.");
  for (const group of [m.wallWidthsIn, m.doorWidthsIn, m.windowWidthsIn, m.zoneDimensionsIn])
    if (group && (Object.keys(group).length > 24 || Object.keys(group).some(k => !/^[a-zA-Z0-9_-]{1,80}$/.test(k))))
      throw new Error("Measurement labels must match Room Analysis IDs.");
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