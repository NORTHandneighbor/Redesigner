import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  runScoutPrediction,
  SCOUT_MODEL,
  type ScoutPredictionRecord,
  type ScoutPredictionStore,
} from "./scoutPrediction.js";

function memoryStore(
  initial: ScoutPredictionRecord[] = [],
): ScoutPredictionStore & { records: ScoutPredictionRecord[] } {
  const state = {
    jobId: "11111111-1111-4111-8111-111111111111",
    records: initial,
    async load() {
      return state.records.map((record) => ({ ...record }));
    },
    async save(records: ScoutPredictionRecord[]) {
      state.records = records.map((record) => ({ ...record }));
    },
  };
  return state;
}

const log = { info: vi.fn() };
const input = { prompt: "Return JSON", max_tokens: 100 };
const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("runScoutPrediction", () => {
  it("creates once and retrieves the same nonterminal prediction until success", async () => {
    const store = memoryStore();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "prediction-1",
        status: "starting",
        urls: {
          get: "https://api.replicate.com/v1/predictions/prediction-1",
          cancel: "https://api.replicate.com/v1/predictions/prediction-1/cancel",
        },
      }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "prediction-1",
        status: "processing",
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "prediction-1",
        status: "succeeded",
        output: ["{\"ok\":true}"],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await runScoutPrediction({
      stage: "room-layout",
      attempt: 1,
      input,
      token: "test-token",
      context: { store, log, pollIntervalMs: 0 },
    });

    expect(result.output).toEqual(["{\"ok\":true}"]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(fetchMock.mock.calls.slice(1).every(([url]) =>
      String(url).includes("/predictions/prediction-1"))).toBe(true);
    expect(store.records).toEqual([
      expect.objectContaining({
        predictionId: "prediction-1",
        status: "succeeded",
        attempt: 1,
      }),
    ]);
  });

  it("resumes a persisted processing prediction without creating another one", async () => {
    const store = memoryStore([{
      provider: "replicate",
      model: SCOUT_MODEL,
      stage: "room-program",
      inputHash: hash,
      predictionId: "prediction-2",
      status: "processing",
      attempt: 1,
      startedAt: new Date().toISOString(),
      getUrl: "https://api.replicate.com/v1/predictions/prediction-2",
    }]);
    const resumeFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "prediction-2",
      status: "succeeded",
      output: "done",
    }), { status: 200 }));
    vi.stubGlobal("fetch", resumeFetch);
    const result = await runScoutPrediction({
      stage: "room-program",
      attempt: 1,
      input,
      token: "test-token",
      context: { store, log, pollIntervalMs: 0 },
    });

    expect(result.output).toBe("done");
    expect(resumeFetch).toHaveBeenCalledTimes(1);
    expect(resumeFetch.mock.calls[0][1]?.method).toBeUndefined();
  });

  it("retrieves output for a persisted succeeded prediction instead of recreating it", async () => {
    const seedStore = memoryStore();
    const initialFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "prediction-3",
      status: "succeeded",
      output: "first",
      urls: { get: "https://api.replicate.com/v1/predictions/prediction-3" },
    }), { status: 201 }));
    vi.stubGlobal("fetch", initialFetch);
    await runScoutPrediction({
      stage: "composition-plan",
      attempt: 1,
      input,
      token: "test-token",
      context: { store: seedStore, log },
    });

    const retrieveFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "prediction-3",
      status: "succeeded",
      output: "recovered",
    }), { status: 200 }));
    vi.stubGlobal("fetch", retrieveFetch);
    const result = await runScoutPrediction({
      stage: "composition-plan",
      attempt: 1,
      input,
      token: "test-token",
      context: { store: seedStore, log },
    });

    expect(result.output).toBe("recovered");
    expect(retrieveFetch).toHaveBeenCalledTimes(1);
    expect(retrieveFetch.mock.calls[0][1]?.method).toBeUndefined();
  });

  it("cancels an overdue persisted prediction before allowing a retry", async () => {
    const seedStore = memoryStore([{
      provider: "replicate",
      model: SCOUT_MODEL,
      stage: "room-layout",
      inputHash: hash,
      predictionId: "prediction-4",
      status: "processing",
      attempt: 1,
      startedAt: new Date(Date.now() - 181_000).toISOString(),
      getUrl: "https://api.replicate.com/v1/predictions/prediction-4",
      cancelUrl: "https://api.replicate.com/v1/predictions/prediction-4/cancel",
    }]);
    const cancelFetch = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", cancelFetch);
    await runScoutPrediction({
      stage: "room-layout",
      attempt: 1,
      input,
      token: "test-token",
      context: { store: seedStore, log },
    }).catch(() => undefined);

    expect(cancelFetch).toHaveBeenCalledTimes(1);
    expect(cancelFetch.mock.calls[0][0]).toContain("/cancel");
    expect(seedStore.records[0]).toMatchObject({
      status: "canceled",
      retryReason: "prediction_deadline_exceeded",
    });
  });
});