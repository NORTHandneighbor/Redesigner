import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeSourceRoom, clearRoomAnalysisCache } from "./roomAnalysis.js";
import { offlinePhotoAnalysis } from "./roomAnalysisPhoto.fixture.js";
import {
  PHOTO_OBSERVATION_EVIDENCE_RULE, PHOTO_ROOM_OBSERVATIONS_SCHEMA, RoomAnalysisObservationEvidenceError,
  validatePhotoObservations, type Confidence, type Observation, type ObservationProvenance, type RoomPhotoObservations,
} from "./roomAnalysisPhoto.js";

const fingerprint = "a".repeat(64);
const paths = ["roomType", "visibleWalls[0]", "windows[0]", "doorsAndOpenings[0]", "permanentFeatures[0]",
  "existingFurniture[0]", "focalArea", "ceilingGeometry", "ceilingFixtures[0]", "circulationPaths[0]",
  "usableFurnitureZones[0]", "relativeScale"];
const pairs = (["visually-observed", "visually-estimated", "unknown"] as ObservationProvenance[]).flatMap(provenance =>
  (["low", "medium", "high", "unknown"] as Confidence[]).map(confidence => ({
    provenance, confidence,
    valid: provenance === "unknown" ? confidence === "unknown"
      : provenance === "visually-observed" ? confidence !== "unknown" : true,
  })));
function observationAt(value: RoomPhotoObservations, path: string): Observation {
  return path.replace(/\[(\d+)\]/g, ".$1").split(".").reduce((o: any, k) => o[k], value);
}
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

describe.each(paths)("observation evidence pairs at %s — no coercion", path => {
  it.each(pairs)("$provenance / $confidence (valid=$valid)", ({ provenance, confidence, valid }) => {
    const value = offlinePhotoAnalysis(fingerprint).observations;
    Object.assign(observationAt(value, path), { provenance, confidence });
    const before = structuredClone(value);
    for (const allowLegacy of [false, true]) {
      if (valid) expect(validatePhotoObservations(value, { allowLegacy })).toBe(value);
      else {
        let error: unknown;
        try { validatePhotoObservations(value, { allowLegacy }); } catch (e) { error = e; }
        expect(error).toBeInstanceOf(RoomAnalysisObservationEvidenceError);
        expect(error).toMatchObject({ observationPath: path, provenance, confidence });
        expect((error as Error).message).toContain(`at ${path}: provenance="${provenance}", confidence="${confidence}"`);
      }
      expect(value).toEqual(before);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("mocked HTTP 200 evidence rejection retains exact diagnostics", () => {
  it.each(paths.flatMap(path => pairs.filter(p => !p.valid).map(pair => ({ path, ...pair }))))(
    "$path / $provenance / $confidence", async ({ path, provenance, confidence }) => {
      const value = offlinePhotoAnalysis(fingerprint).observations;
      Object.assign(observationAt(value, path), { provenance, confidence });
      const raw = JSON.stringify(value), log = { info: vi.fn() };
      const transport = vi.fn(async () => new Response(JSON.stringify({
        choices: [{ message: { content: raw } }],
      }), { status: 200 }));
      vi.stubGlobal("fetch", transport);
      const run = () => analyzeSourceRoom("https://source.test/saved-original.png", "source", "living-room", log,
        undefined, { schemaVersion: 2, sourceSha256: fingerprint });
      expect(await run()).toBeNull();
      expect(log.info).toHaveBeenCalledWith(expect.objectContaining({
        err: expect.objectContaining({
          provider: "openai/gpt-5.4-mini", httpStatus: 200, providerErrorType: "RoomAnalysisObservationEvidenceError",
          offendingObservationPath: path, offendingProvenance: provenance, offendingConfidence: confidence,
          providerMessage: expect.stringContaining(`at ${path}: provenance="${provenance}", confidence="${confidence}"`),
        }),
      }), "Customer room photo analysis failed; no placement fallback or rendering permitted");
      expect(await run()).toBeNull(); // Cached rejection cannot trigger an automatic new provider call.
      expect(transport).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(value)).toBe(raw);
    },
  );

  it("sends the same provider/model with the dependency in the prompt and every observation field schema", async () => {
    const value = offlinePhotoAnalysis(fingerprint).observations;
    const transport = vi.fn(async (_url: unknown, _request: RequestInit) => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(value) } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", transport);
    const result = await analyzeSourceRoom("https://source.test/saved-original.png", "source", "living-room",
      { info: vi.fn() }, undefined, { schemaVersion: 2, sourceSha256: fingerprint });
    expect(result?.observations).toEqual(value);
    const body = JSON.parse(transport.mock.calls[0][1].body as string);
    expect(body.model).toBe("gpt-5.4-mini");
    expect(body.messages[0].content).toContain(PHOTO_OBSERVATION_EVIDENCE_RULE);
    expect(body.response_format.json_schema.schema).toEqual(PHOTO_ROOM_OBSERVATIONS_SCHEMA);
    let observations = 0;
    function visit(schema: any) {
      if (schema.properties?.provenance && schema.properties?.confidence) {
        expect(schema.properties.provenance.description).toBe(PHOTO_OBSERVATION_EVIDENCE_RULE);
        expect(schema.properties.confidence.description).toBe(PHOTO_OBSERVATION_EVIDENCE_RULE);
        expect(schema.required).toContain("provenance");
        expect(schema.required).toContain("confidence");
        observations++;
      }
      for (const child of Object.values(schema.properties ?? {})) visit(child);
      if (schema.items) visit(schema.items);
    }
    visit(body.response_format.json_schema.schema);
    expect(observations).toBe(paths.length);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});