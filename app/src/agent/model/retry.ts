/**
 * Retries (design_agent §4.3.4): network errors, rate limits and overload
 * are retried, waiting 1, 2, 4, 8, 15 and 30 s, or what `retry-after` asks
 * for. `auth`, `bad-request` and `context-too-long` are not retried here
 * (the runner compacts on `context-too-long`).
 *
 * Without a word from the provider, no try starts later than `NO_WORD_MS`.
 *
 * A long answer over a phone's connection often breaks halfway. Only text
 * deltas, which are never kept, pass through live; everything else is held
 * until the stream is whole, so a broken one can start again unseen.
 */
import { isAbortError, type Clock } from '../foundation/clock';
import { ModelError } from './errors';
import type { ModelAdapter, ModelEvent, ModelRequest } from './types';

export const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15_000, 30_000];
/** The longest `retry-after` we honour; beyond it, give up and let the user retry. */
export const MAX_RETRY_AFTER_MS = 60_000;
/** An answer that breaks halfway is paid for each time. */
export const MAX_RESTARTS = 3;

/** With each try itself bounded (transport.ts), the user hears of a failure within a few minutes at most. */
export const NO_WORD_MS = 90_000;

/** What the wait is measured from, besides the events of the answer. */
export interface Contact {
  /** The provider last sent anything, even a sign that it is still thinking. */
  heardAt?: () => number;
  /** The app last came to the front: nothing got through while it was away. */
  backAt?: () => number;
}

export interface RetryObserver {
  (attempt: number, delayMs: number, error: ModelError): void;
}

const never = () => -Infinity;

export function withRetries(adapter: ModelAdapter, clock: Clock, onRetry?: RetryObserver, { heardAt = never, backAt = never }: Contact = {}): ModelAdapter {
  return {
    kind: adapter.kind,
    async *stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
      let restarts = 0;
      let since = clock.now();
      for (let attempt = 0; ; attempt++) {
        let started = false;
        const from = clock.now();
        const held: ModelEvent[] = [];
        try {
          for await (const event of adapter.stream(req, signal)) {
            started = true;
            since = clock.now();
            if (event.kind === 'text-delta') yield event;
            else held.push(event);
          }
        } catch (error) {
          if (signal.aborted || isAbortError(error)) throw error;
          if (!(error instanceof ModelError) || !error.retryable || attempt >= RETRY_DELAYS_MS.length || ((started || (error.kind === 'network' && heardAt() >= from)) && ++restarts > MAX_RESTARTS)) {
            throw error;
          }
          const delay = error.retryAfterMs ?? RETRY_DELAYS_MS[attempt];
          if (delay > MAX_RETRY_AFTER_MS || clock.now() + delay - Math.max(since, heardAt(), backAt()) > NO_WORD_MS) throw error;
          onRetry?.(attempt + 1, delay, error);
          await clock.sleep(delay, signal);
          continue;
        }
        yield* held;
        return;
      }
    },
  };
}
