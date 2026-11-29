/**
 * Retries (design_agent §4.3.4): network errors, rate limits and overload
 * are retried up to 4 times, waiting 1, 2, 4 and 8 s, or what
 * `retry-after` asks for. `auth`, `bad-request` and `context-too-long` are
 * not retried here (the runner compacts on `context-too-long`).
 *
 * A stream is retried only before its first event: once text has reached
 * her bubble, a restart would repeat it, so a later failure is thrown.
 */
import { isAbortError, type Clock } from '../foundation/clock';
import { ModelError } from './errors';
import type { ModelAdapter, ModelEvent, ModelRequest } from './types';

export const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];
/** The longest `retry-after` we honour; beyond it, give up and let the user retry. */
export const MAX_RETRY_AFTER_MS = 60_000;

export interface RetryObserver {
  (attempt: number, delayMs: number, error: ModelError): void;
}

export function withRetries(adapter: ModelAdapter, clock: Clock, onRetry?: RetryObserver): ModelAdapter {
  return {
    kind: adapter.kind,
    async *stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
      for (let attempt = 0; ; attempt++) {
        let started = false;
        try {
          for await (const event of adapter.stream(req, signal)) {
            started = true;
            yield event;
          }
          return;
        } catch (error) {
          if (signal.aborted || isAbortError(error)) throw error;
          if (!(error instanceof ModelError) || !error.retryable || started || attempt >= RETRY_DELAYS_MS.length) {
            throw error;
          }
          const delay = error.retryAfterMs ?? RETRY_DELAYS_MS[attempt];
          if (delay > MAX_RETRY_AFTER_MS) throw error;
          onRetry?.(attempt + 1, delay, error);
          await clock.sleep(delay, signal);
        }
      }
    },
  };
}
