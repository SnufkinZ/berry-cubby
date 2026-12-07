/**
 * The injectable clock (plan_agent §3). Agent code never reads the system
 * time or schedules timers directly; it takes a `Clock`.
 */
import { appClock } from '../../time/appClock';

export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number;
  /** Resolves after `ms`, or rejects with an `AbortError` when `signal` aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export const systemClock: Clock = {
  now: () => appClock.now(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const onAbort = () => {
        clearTimeout(timer);
        reject(abortError());
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
};

/**
 * A clock that only moves when told to. `sleep` advances time at once, so
 * retries and backoff run instantly in tests; every sleep is recorded.
 */
export class ManualClock implements Clock {
  readonly sleeps: number[] = [];
  constructor(private ms = Date.UTC(2026, 10, 28, 9, 0, 0)) {}
  now() {
    return this.ms;
  }
  advance(ms: number) {
    this.ms += ms;
  }
  async sleep(ms: number, signal?: AbortSignal) {
    if (signal?.aborted) throw abortError();
    this.sleeps.push(ms);
    this.ms += ms;
  }
}
