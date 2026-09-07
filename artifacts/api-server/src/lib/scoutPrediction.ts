import { createHash } from "node:crypto";
import type { PipelineLogger } from "./interiorRestyle.js";

export const SCOUT_MODEL = "meta/llama-4-scout-instruct";
const REPLICATE_BASE = "https://api.replicate.com/v1";
const DEFAULT_DEADLINE_MS = 180_000;
const POLL_INTERVAL_MS = 2_000;
const MAX_TRANSIENT_POLL_FAILURES = 5;

export type ScoutPlannerStage =
  | "room-analysis"
  | "room-program"
  | "room-layout"
  | "composition-plan";

export type ScoutPredictionStatus =
  | "starting"
  | "processing"
  | "succeeded"
  | "failed"
  | "canceled";

export interface ScoutPredictionRecord {
  provider: "replicate";
  model: typeof SCOUT_MODEL;
  stage: ScoutPlannerStage;
  inputHash: string;
  predictionId: string;
  status: ScoutPredictionStatus;
  attempt: number;
  startedAt: string;
  completedAt?: string;
  elapsedMs?: number;
  retryReason?: string;
  fallbackReason?: string;
  getUrl?: string;
  cancelUrl?: string;
}

export interface ScoutPredictionStore {
  jobId: string;
  load(): Promise<ScoutPredictionRecord[]>;
  save(records: ScoutPredictionRecord[]): Promise<void>;
}

export interface ScoutPredictionContext {
  store?: ScoutPredictionStore;
  log: PipelineLogger;
  deadlineMs?: number;
  pollIntervalMs?: number;
}

export class ScoutPredictionError extends Error {
  readonly retryable: boolean;
  readonly reason: string;

  constructor(message: string, reason: string, retryable: boolean) {
    super(message);
    this.name = "ScoutPredictionError";
    this.reason = reason;
    this.retryable = retryable;
  }
}

interface ReplicatePrediction {
  id?: string;
  model?: string;
  status?: string;
  output?: unknown;
  error?: unknown;
  urls?: { get?: string; cancel?: string };
}

function inputHash(input: unknown): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function statusOf(value: unknown): ScoutPredictionStatus {
  if (
    value === "starting" ||
    value === "processing" ||
    value === "succeeded" ||
    value === "failed" ||
    value === "canceled"
  ) {
    return value;
  }
  return "starting";
}

function elapsedMs(record: ScoutPredictionRecord, now = Date.now()): number {
  return Math.max(0, now - new Date(record.startedAt).getTime());
}

async function recordsFor(context: ScoutPredictionContext): Promise<ScoutPredictionRecord[]> {
  return context.store ? context.store.load() : [];
}

async function saveRecord(
  context: ScoutPredictionContext,
  records: ScoutPredictionRecord[],
  record: ScoutPredictionRecord,
): Promise<void> {
  const index = records.findIndex((candidate) =>
    candidate.predictionId === record.predictionId,
  );
  if (index >= 0) records[index] = record;
  else records.push(record);
  await context.store?.save(records);
}

function logFields(
  context: ScoutPredictionContext,
  record: ScoutPredictionRecord,
): Record<string, unknown> {
  return {
    redesignJobId: context.store?.jobId ?? null,
    plannerStage: record.stage,
    attempt: record.attempt,
    predictionId: record.predictionId,
    model: record.model,
    callStartTimestamp: record.startedAt,
    callCompletionTimestamp: record.completedAt ?? null,
    elapsedMs: record.elapsedMs ?? elapsedMs(record),
    terminalStatus: record.status,
    retryReason: record.retryReason ?? null,
    fallbackReason: record.fallbackReason ?? null,
  };
}

async function cancelPrediction(
  record: ScoutPredictionRecord,
  token: string,
): Promise<boolean> {
  const cancelUrl =
    record.cancelUrl ??
    `${REPLICATE_BASE}/predictions/${record.predictionId}/cancel`;
  try {
    const response = await fetch(cancelUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function pollExistingPrediction(
  initial: ScoutPredictionRecord,
  records: ScoutPredictionRecord[],
  token: string,
  context: ScoutPredictionContext,
): Promise<{ record: ScoutPredictionRecord; output: unknown }> {
  let record = initial;
  let transientFailures = 0;
  const deadlineMs = context.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const pollIntervalMs = context.pollIntervalMs ?? POLL_INTERVAL_MS;

  if (record.status === "succeeded") {
    const response = await fetch(
      record.getUrl ?? `${REPLICATE_BASE}/predictions/${record.predictionId}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!response.ok) {
      throw new ScoutPredictionError(
        `Succeeded Scout prediction retrieval failed (${response.status})`,
        `retrieve_http_${response.status}`,
        false,
      );
    }
    const prediction = await response.json() as ReplicatePrediction;
    return { record, output: prediction.output };
  }

  while (record.status === "starting" || record.status === "processing") {
    if (elapsedMs(record) >= deadlineMs) {
      const cancellationConfirmed = await cancelPrediction(record, token);
      if (!cancellationConfirmed) {
        record = {
          ...record,
          retryReason: "prediction_cancellation_unconfirmed",
        };
        await saveRecord(context, records, record);
        throw new ScoutPredictionError(
          `Scout ${record.stage} prediction exceeded its deadline and cancellation was not confirmed`,
          "prediction_cancellation_unconfirmed",
          false,
        );
      }
      record = {
        ...record,
        status: "canceled",
        completedAt: new Date().toISOString(),
        elapsedMs: elapsedMs(record),
        retryReason: "prediction_deadline_exceeded",
      };
      await saveRecord(context, records, record);
      context.log.info(logFields(context, record), "Scout planner prediction reached deadline and was canceled");
      throw new ScoutPredictionError(
        `Scout ${record.stage} prediction exceeded its deadline`,
        "prediction_deadline_exceeded",
        true,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    try {
      const response = await fetch(
        record.getUrl ?? `${REPLICATE_BASE}/predictions/${record.predictionId}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(30_000),
        },
      );
      if (!response.ok) {
        if ((response.status === 429 || response.status >= 500) &&
            transientFailures < MAX_TRANSIENT_POLL_FAILURES) {
          transientFailures += 1;
          continue;
        }
        const cancellationConfirmed = await cancelPrediction(record, token);
        if (!cancellationConfirmed) {
          record = { ...record, retryReason: "prediction_cancellation_unconfirmed" };
          await saveRecord(context, records, record);
          throw new ScoutPredictionError(
            `Scout prediction polling failed and cancellation was not confirmed`,
            "prediction_cancellation_unconfirmed",
            false,
          );
        }
        record = {
          ...record,
          status: "canceled",
          completedAt: new Date().toISOString(),
          elapsedMs: elapsedMs(record),
          retryReason: `poll_http_${response.status}`,
        };
        await saveRecord(context, records, record);
        throw new ScoutPredictionError(
          `Scout prediction polling failed (${response.status})`,
          `poll_http_${response.status}`,
          true,
        );
      }
      const prediction = await response.json() as ReplicatePrediction;
      const status = statusOf(prediction.status);
      record = {
        ...record,
        status,
        getUrl: prediction.urls?.get ?? record.getUrl,
        cancelUrl: prediction.urls?.cancel ?? record.cancelUrl,
        ...(status === "succeeded" || status === "failed" || status === "canceled"
          ? {
              completedAt: new Date().toISOString(),
              elapsedMs: elapsedMs(record),
            }
          : {}),
      };
      await saveRecord(context, records, record);
      if (status === "succeeded") {
        context.log.info(logFields(context, record), "Scout planner prediction completed");
        return { record, output: prediction.output };
      }
      if (status === "failed" || status === "canceled") {
        context.log.info(
          { ...logFields(context, record), providerError: String(prediction.error ?? "") },
          "Scout planner prediction ended without output",
        );
        throw new ScoutPredictionError(
          `Scout ${record.stage} prediction ${status}: ${String(prediction.error ?? "")}`,
          `prediction_${status}`,
          status === "failed",
        );
      }
    } catch (error) {
      if (error instanceof ScoutPredictionError) throw error;
      if (transientFailures < MAX_TRANSIENT_POLL_FAILURES) {
        transientFailures += 1;
        continue;
      }
      const cancellationConfirmed = await cancelPrediction(record, token);
      if (!cancellationConfirmed) {
        record = { ...record, retryReason: "prediction_cancellation_unconfirmed" };
        await saveRecord(context, records, record);
        throw new ScoutPredictionError(
          `Scout prediction polling failed and cancellation was not confirmed`,
          "prediction_cancellation_unconfirmed",
          false,
        );
      }
      record = {
        ...record,
        status: "canceled",
        completedAt: new Date().toISOString(),
        elapsedMs: elapsedMs(record),
        retryReason: "poll_network_failure",
      };
      await saveRecord(context, records, record);
      throw new ScoutPredictionError(
        `Scout prediction polling failed: ${String(error)}`,
        "poll_network_failure",
        true,
      );
    }
  }
  throw new ScoutPredictionError("Scout prediction has an invalid state", "invalid_status", false);
}

export async function runScoutPrediction(options: {
  stage: ScoutPlannerStage;
  attempt: number;
  input: unknown;
  token: string;
  context: ScoutPredictionContext;
}): Promise<{ output: unknown; record: ScoutPredictionRecord }> {
  const { stage, attempt, input, token, context } = options;
  const hash = inputHash(input);
  const records = await recordsFor(context);
  const existing = records.find((record) =>
    record.stage === stage &&
    record.attempt === attempt &&
    record.inputHash === hash,
  );

  if (existing) {
    context.log.info(
      { ...logFields(context, existing), resumed: true },
      "Resuming persisted Scout planner prediction",
    );
    if (existing.status === "failed" || existing.status === "canceled") {
      throw new ScoutPredictionError(
        `Persisted Scout ${stage} prediction is ${existing.status}`,
        `prediction_${existing.status}`,
        existing.status === "failed",
      );
    }
    return pollExistingPrediction(existing, records, token, context);
  }

  let response: Response;
  try {
    response = await fetch(`${REPLICATE_BASE}/models/${SCOUT_MODEL}/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ input }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new ScoutPredictionError(
      `Scout prediction creation response was not received: ${String(error)}`,
      "create_response_unknown",
      false,
    );
  }
  if (!response.ok) {
    throw new ScoutPredictionError(
      `Scout prediction creation failed (${response.status})`,
      `create_http_${response.status}`,
      response.status === 429 || response.status >= 500,
    );
  }
  const prediction = await response.json() as ReplicatePrediction;
  if (!prediction.id) {
    throw new ScoutPredictionError(
      "Scout prediction creation returned no prediction ID",
      "missing_prediction_id",
      false,
    );
  }
  const now = new Date().toISOString();
  const status = statusOf(prediction.status);
  const record: ScoutPredictionRecord = {
    provider: "replicate",
    model: SCOUT_MODEL,
    stage,
    inputHash: hash,
    predictionId: prediction.id,
    status,
    attempt,
    startedAt: now,
    getUrl: prediction.urls?.get,
    cancelUrl: prediction.urls?.cancel,
    ...(status === "succeeded" || status === "failed" || status === "canceled"
      ? { completedAt: now, elapsedMs: 0 }
      : {}),
  };
  await saveRecord(context, records, record);
  context.log.info(logFields(context, record), "Created Scout planner prediction");

  if (status === "succeeded") {
    context.log.info(logFields(context, record), "Scout planner prediction completed");
    return { record, output: prediction.output };
  }
  if (status === "failed" || status === "canceled") {
    throw new ScoutPredictionError(
      `Scout ${stage} prediction ${status}: ${String(prediction.error ?? "")}`,
      `prediction_${status}`,
      status === "failed",
    );
  }
  return pollExistingPrediction(record, records, token, context);
}

export async function annotateScoutPrediction(
  context: ScoutPredictionContext | undefined,
  stage: ScoutPlannerStage,
  attempt: number,
  input: unknown,
  annotation: { retryReason?: string; fallbackReason?: string },
): Promise<void> {
  if (!context?.store) return;
  const records = await context.store.load();
  const hash = inputHash(input);
  const record = records.find((candidate) =>
    candidate.stage === stage &&
    candidate.attempt === attempt &&
    candidate.inputHash === hash,
  );
  if (!record) return;
  Object.assign(record, annotation);
  await context.store.save(records);
}

export function plannerPredictionSummary(records: ScoutPredictionRecord[]): Array<Record<string, unknown>> {
  return records.map((record) => ({
    stage: record.stage,
    attempt: record.attempt,
    predictionId: record.predictionId,
    model: record.model,
    status: record.status,
    elapsedMs: record.elapsedMs ?? elapsedMs(record),
    retryReason: record.retryReason ?? null,
    fallbackReason: record.fallbackReason ?? null,
  }));
}