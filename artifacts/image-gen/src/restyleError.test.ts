import { describe, expect, it } from 'vitest';
import { getRestyleErrorState } from './restyleError.js';

describe('getRestyleErrorState', () => {
  it('preserves the generation quota message and retry time from a real rate-limit payload', () => {
    expect(getRestyleErrorState({
      status: 429,
      data: {
        error: 'Generation limit reached — you can create up to 5 AI designs every 10 minutes. Please try again shortly.',
        retryAfterSec: 481,
      },
    })).toEqual({
      message: 'Generation limit reached — you can create up to 5 AI designs every 10 minutes. Please try again shortly.',
      isRateLimited: true,
      retryAfterSec: 481,
    });
  });

  it('uses Retry-After when a rate-limit response has no retry value in its body', () => {
    expect(getRestyleErrorState({
      status: 429,
      data: { error: 'The AI image service is busy right now. Please try again shortly.' },
      headers: new Headers({ 'Retry-After': '90' }),
    })).toEqual({
      message: 'The AI image service is busy right now. Please try again shortly.',
      isRateLimited: true,
      retryAfterSec: 90,
    });
  });

  it('keeps the API server’s safe error message', () => {
    expect(getRestyleErrorState({
      status: 502,
      data: { error: 'The AI image service is busy right now. Please try again in a minute.' },
    })).toEqual({
      message: 'The AI image service is busy right now. Please try again in a minute.',
      isRateLimited: true,
    });
  });

  it('uses a safe fallback when the server response has no body', () => {
    expect(getRestyleErrorState({ status: 500, data: null })).toEqual({
      message: 'We couldn’t transform your room right now. Please try again.',
      isRateLimited: false,
    });
  });
});