/** Typed model errors (design_agent §4.3.1, §7). */
export type ModelErrorKind =
  | 'auth'
  | 'rate-limit'
  | 'overloaded'
  | 'context-too-long'
  | 'bad-request'
  | 'network';

export class ModelError extends Error {
  readonly kind: ModelErrorKind;
  /** HTTP status, when the error came from a response. */
  readonly status?: number;
  /** Milliseconds the provider asked us to wait, when it said. */
  readonly retryAfterMs?: number;
  /** False for errors that look retryable by kind but are not (e.g. quota exhausted). */
  readonly retryable: boolean;
  /** True when no key was configured, as opposed to a key the provider refused. */
  readonly noKey: boolean;

  constructor(
    kind: ModelErrorKind,
    message: string,
    options: { status?: number; retryAfterMs?: number; retryable?: boolean; noKey?: boolean } = {},
  ) {
    super(message);
    this.name = 'ModelError';
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
    this.noKey = options.noKey ?? false;
    this.retryable =
      options.retryable ?? (kind === 'network' || kind === 'rate-limit' || kind === 'overloaded');
  }
}

/** Maps an HTTP status to an error kind; `code` is the provider's error code, when known. */
export function kindForStatus(status: number, code?: string): ModelErrorKind {
  if (code === 'context_length_exceeded') return 'context-too-long';
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate-limit';
  if (status === 408) return 'network';
  if (status >= 500) return 'overloaded';
  return 'bad-request';
}

/** Parses `retry-after-ms` or `retry-after` (seconds or an HTTP date). */
export function retryAfterMs(headers: Headers | undefined, nowMs: number): number | undefined {
  if (!headers) return undefined;
  const ms = Number(headers.get('retry-after-ms'));
  if (headers.get('retry-after-ms') && Number.isFinite(ms) && ms >= 0) return ms;
  const value = headers.get('retry-after');
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - nowMs) : undefined;
}
