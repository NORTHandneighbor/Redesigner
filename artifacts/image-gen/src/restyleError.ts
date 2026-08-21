export type RestyleErrorState = {
  message: string;
  isRateLimited: boolean;
  retryAfterSec?: number;
};

type ApiErrorPayload = {
  status?: unknown;
  data?: unknown;
  headers?: { get?: (name: string) => string | null };
};

const RATE_LIMIT_MESSAGE =
  'The AI image service is busy right now. Please wait a minute, then retry.';
const GENERIC_ERROR_MESSAGE =
  'We couldn’t transform your room right now. Please try again.';

function safeErrorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const error = (payload as Record<string, unknown>).error;
  if (typeof error !== 'string') return null;

  const message = error.trim();
  return message || null;
}

function positiveRetrySeconds(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.ceil(value);
  }
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value);
    return parsed > 0 ? Math.ceil(parsed) : undefined;
  }
  return undefined;
}

function retryAfterSeconds(candidate: ApiErrorPayload | null): number | undefined {
  const payload = candidate?.data;
  const payloadValue = payload && typeof payload === 'object'
    ? (payload as Record<string, unknown>).retryAfterSec
    : undefined;
  return positiveRetrySeconds(payloadValue)
    ?? positiveRetrySeconds(candidate?.headers?.get?.('Retry-After'));
}

/**
 * Server routes already map provider failures to safe `{ error }` messages.
 * This client-side guard also handles empty bodies and browser-level failures
 * without exposing raw provider or network details.
 */
export function getRestyleErrorState(error: unknown): RestyleErrorState {
  const candidate = error as ApiErrorPayload | null;
  const status = typeof candidate?.status === 'number' ? candidate.status : null;
  const serverMessage = safeErrorMessage(candidate?.data);

  if (status === 429) {
    const retryAfterSec = retryAfterSeconds(candidate);
    return {
      message: serverMessage ?? RATE_LIMIT_MESSAGE,
      isRateLimited: true,
      ...(retryAfterSec ? { retryAfterSec } : {}),
    };
  }

  if (serverMessage) {
    return {
      message: serverMessage,
      isRateLimited: /(?:rate.limit|throttl|busy right now)/i.test(serverMessage),
    };
  }

  return { message: GENERIC_ERROR_MESSAGE, isRateLimited: false };
}