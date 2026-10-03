import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeSourceRoom, clearRoomAnalysisCache } from "./roomAnalysis.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import {
  PHOTO_ROOM_OBSERVATIONS_SCHEMA, PHOTO_WALL_REFERENCE_RULE,
  RoomAnalysisWallReferenceError, validatePhotoObservations, type RoomPhotoObservations,
} from "./roomAnalysisPhoto.js";

const fingerprint = "a".repeat(64);
const observations = () => offlinePhotoAnalysis(fingerprint).observations;
const wallFields = [
  "visibleWalls[0].oppositeWallId", "windows[0].wallId",
  "doorsAndOpenings[0].wallId", "permanentFeatures[0].wallId",
  "existingFurniture[0].wallId", "focalArea.wallId", "ceilingFixtures[0].wallId",
  "circulationPaths[0].wallId", "usableFurnitureZones[0].wallId",
];
const missingReferences = wallFields.flatMap(field =>
  ["unseen-wall", "wall_foreground"].map(wallId => ({ field, wallId })));
function setReference(value: RoomPhotoObservations, field: string, wallId: string | null) {
  const parts = field.replace(/\[(\d+)\]/g, ".$1").split(".");
  let parent: any = value;
  for (const part of parts.slice(0, -1)) parent = parent[part];
  parent[parts.at(-1)!] = wallId;
}
const sourceUrl = "https://source.test/saved-original-room.png";
const options = { schemaVersion: 2 as const, sourceSha256: fingerprint };

beforeEach(() => {
  clearRoomAnalysisCache();
  vi.stubEnv("REPLICATE_API_TOKEN", "");
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "offline-test");
  vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://managed.test");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Live network is forbidden"); }));
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); clearRoomAnalysisCache();
});

describe("all photo-analysis wall references — fail closed without coercion", () => {
  it.each(wallFields)("accepts an observed wall at %s", field => {
    const value = observations();
    setReference(value, field, "back-wall");
    const before = structuredClone(value);
    expect(validatePhotoObservations(value)).toBe(value);
    expect(value).toEqual(before);
  });
  it.each(wallFields)("accepts null at %s without inventing a wall", field => {
    const value = observations();
    setReference(value, field, null);
    const before = structuredClone(value);
    expect(validatePhotoObservations(value)).toBe(value);
    expect(value).toEqual(before);
  });
  it.each(missingReferences)("rejects undeclared $wallId at $field without changing evidence", ({ field, wallId }) => {
    const value = observations();
    setReference(value, field, wallId);
    const before = structuredClone(value);
    for (const allowLegacy of [false, true]) {
      expect(() => validatePhotoObservations(value, { allowLegacy })).toThrow(RoomAnalysisWallReferenceError);
      expect(() => validatePhotoObservations(value, { allowLegacy })).toThrow(`at ${field}: ${wallId}`);
      expect(value).toEqual(before); // No deletion, null coercion, remapping, or invented wall.
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("mocked provider diagnostics and pre-response reference instructions", () => {
  it.each([
    ...missingReferences,
    { field: "visibleWalls[1].oppositeWallId", wallId: "wall_foreground" },
  ])("keeps HTTP 200 and exact rejection of $wallId at $field", async ({ field, wallId }) => {
    const value = observations();
    setReference(value, field, wallId);
    const before = structuredClone(value);
    const transport = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(value) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", transport);
    const log = { info: vi.fn() };
    expect(await analyzeSourceRoom(sourceUrl, "source", "living-room", log, undefined, options)).toBeNull();
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({
      err: expect.objectContaining({
        provider: "openai/gpt-5.4-mini", httpStatus: 200,
        providerErrorType: "RoomAnalysisWallReferenceError",
        offendingField: field, offendingWallId: wallId,
        providerMessage: `Room Analysis references an unobserved wall at ${field}: ${wallId}`,
      }),
    }), "Customer room photo analysis failed; no placement fallback or rendering permitted");
    // Rejection cannot automatically spend another provider request.
    expect(await analyzeSourceRoom(sourceUrl, "source", "living-room", log, undefined, options)).toBeNull();
    expect(transport).toHaveBeenCalledTimes(1);
    expect(value).toEqual(before);
  });

  it("includes the universal wall-reference rule in the prompt and every reference schema", async () => {
    const value = observations();
    const transport = vi.fn(async (_url: unknown, _request: RequestInit) => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(value) } }],
    })));
    vi.stubGlobal("fetch", transport);
    const result = await analyzeSourceRoom(sourceUrl, "source", "living-room", { info: vi.fn() }, undefined, options);
    expect(result?.observations).toEqual(value);
    const body = JSON.parse(transport.mock.calls[0][1].body as string);
    expect(body.model).toBe("gpt-5.4-mini");
    expect(body.messages[0].content).toContain(PHOTO_WALL_REFERENCE_RULE);
    const requiredInstructions = [
      "Determine visibleWalls first, including only walls visibly represented in the photograph.",
      "exactly match an existing visibleWalls[].id already declared in that inventory",
      "If an opposite wall is not visibly represented and declared in visibleWalls, use null for oppositeWallId",
      "For every other wall-reference field, use null if the wall is undeclared or its association is uncertain.",
      "Never create an ID only inside a reference field.",
      "Never invent or append a missing wall object to satisfy a reference",
      "never substitute a different wall ID",
      "check every non-null wall reference against the declared visibleWalls IDs",
    ];
    for (const instruction of requiredInstructions) expect(body.messages[0].content).toContain(instruction);
    expect(body.messages[0].content).toContain("OCCUPIED replacement footprints");
    expect(body.messages[0].content).toContain("seating alone does not establish one");
    expect(body.messages[0].content).toContain("otherwise report shape unknown");
    expect(body.messages[1].content[1].image_url.url).toBe(sourceUrl);
    expect(body.response_format.json_schema.schema).toEqual(PHOTO_ROOM_OBSERVATIONS_SCHEMA);
    let references = 0;
    function check(schema: any) {
      for (const [key, child] of Object.entries(schema.properties ?? {})) {
        if (/wallId$/i.test(key)) {
          expect((child as any).description).toBe(PHOTO_WALL_REFERENCE_RULE);
          for (const instruction of requiredInstructions) expect((child as any).description).toContain(instruction);
          expect((child as any).anyOf).toContainEqual({ type: "null" });
          references++;
        }
        check(child);
      }
      if (schema.items) check(schema.items);
    }
    check(body.response_format.json_schema.schema);
    expect(references).toBe(wallFields.length);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([401, 503])("preserves original provider HTTP %s, code, type and message", async status => {
    const transport = vi.fn(async () => new Response(JSON.stringify({
      error: { code: "original-code", type: "original-type", message: "Original provider failure" },
    }), { status }));
    vi.stubGlobal("fetch", transport);
    const log = { info: vi.fn() };
    expect(await analyzeSourceRoom(sourceUrl, "source", "living-room", log, undefined, options)).toBeNull();
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({
      err: expect.objectContaining({
        httpStatus: status, providerErrorCode: "original-code",
        providerErrorType: "original-type", providerMessage: "Original provider failure",
      }),
    }), "Customer room photo analysis failed; no placement fallback or rendering permitted");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("preserves the original HTTP success status when answer JSON parsing fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "not JSON" } }],
    }), { status: 200 })));
    const log = { info: vi.fn() };
    expect(await analyzeSourceRoom(sourceUrl, "source", "living-room", log, undefined, options)).toBeNull();
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({
      err: expect.objectContaining({ httpStatus: 200, providerErrorType: "SyntaxError" }),
    }), "Customer room photo analysis failed; no placement fallback or rendering permitted");
  });
});