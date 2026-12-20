/**
 * What every adapter does around its own wire format (design_agent §4.3.4):
 * read the key at call time, post through the transport, and turn a failed
 * response into a typed, redacted `ModelError`.
 */
import type { Clock } from '../foundation/clock';
import { kindForStatus, ModelError, retryAfterMs, type ModelErrorKind } from './errors';
import { redact } from './redact';
import { readAll, type Transport } from './transport';

export type Wire = Record<string, unknown>;

export function isObject(value: unknown): value is Wire {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** A provider's reading of its own error body. */
export interface ErrorInfo {
  /** The provider's error code or type, when it gave one. */
  code?: string;
  message?: string;
  /** Overrides the kind the status alone would give. */
  kind?: ModelErrorKind;
  /** False for an exhausted quota, which is not worth retrying. */
  retryable?: boolean;
}

export async function requireKey(getKey: () => Promise<string | null>): Promise<string> {
  const key = await getKey();
  if (!key) throw new ModelError('auth', 'No key is configured', { noKey: true });
  return key;
}

/** Posts a request and returns its streamed body, or throws a typed error. */
export async function post(
  o: { transport: Transport; clock: Clock },
  url: string,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
  key: string,
  readError: (status: number, body: unknown) => ErrorInfo,
): Promise<AsyncIterable<string>> {
  let res;
  try {
    res = await o.transport.post(url, headers, body, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ModelError('network', redact(error instanceof Error ? error.message : 'Network error', key));
  }
  if (res.status >= 200 && res.status < 300) return res.body;
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readAll(res.body));
  } catch {
    // Not JSON; the status says enough.
  }
  const info = readError(res.status, parsed);
  const kind = info.kind ?? kindForStatus(res.status, info.code);
  const message = info.message ? `HTTP ${res.status}: ${info.message}` : `HTTP ${res.status}`;
  return Promise.reject(
    new ModelError(kind, kind === 'auth' ? `HTTP ${res.status}: the provider refused the key` : redact(message, key), {
      status: res.status,
      retryAfterMs: retryAfterMs(res.headers, o.clock.now()),
      retryable: info.retryable,
    }),
  );
}

/** Wraps a stream parser so stray failures become redacted network errors. */
export async function* guarded<T>(events: AsyncIterable<T>, signal: AbortSignal, key: string): AsyncIterable<T> {
  try {
    yield* events;
  } catch (error) {
    if (error instanceof ModelError || signal.aborted) throw error;
    throw new ModelError('network', redact(error instanceof Error ? error.message : 'Stream error', key));
  }
}

/** Splits a `data:` URL into its media type and base64 payload. */
export function dataUrl(url: string): { mediaType: string; data: string } | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  return match ? { mediaType: match[1], data: match[2] } : null;
}

/** Parses one JSON stream event, or fails the stream. */
export function parseEvent(data: string): Wire {
  try {
    const value = JSON.parse(data);
    if (isObject(value)) return value;
  } catch {
    // Fall through.
  }
  throw new ModelError('network', 'Malformed stream event');
}
