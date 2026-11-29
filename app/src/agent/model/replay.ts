/**
 * Model record and replay (plan_agent §3; design_agent §4.10, §7). Every
 * adapter call can be recorded at the interface level: the request and
 * the events, or the error. A replay adapter returns recorded streams in
 * order, so tests, the demo and scenarios run with no network and no key.
 *
 * Records hold `ModelRequest`s, never headers, so a key cannot enter one;
 * error messages are redacted when they are made (redact.ts).
 */
import { abortError } from '../foundation/clock';
import { ModelError, type ModelErrorKind } from './errors';
import type { AdapterKind, ModelAdapter, ModelEvent, ModelRequest } from './types';

export const RECORD_VERSION = 1;

export interface ModelRecord {
  v: typeof RECORD_VERSION;
  adapter: AdapterKind;
  request: ModelRequest;
  events: ModelEvent[];
  error?: { kind: ModelErrorKind; message: string; status?: number };
}

export interface RecordSink {
  (record: ModelRecord): void;
}

/** Wraps an adapter so every call is written to `sink` when it ends, however it ends. */
export function recording(adapter: ModelAdapter, sink: RecordSink): ModelAdapter {
  return {
    kind: adapter.kind,
    async *stream(req, signal) {
      const events: ModelEvent[] = [];
      const record: ModelRecord = { v: RECORD_VERSION, adapter: adapter.kind, request: clone(req), events };
      try {
        for await (const event of adapter.stream(req, signal)) {
          events.push(event);
          yield event;
        }
      } catch (error) {
        if (error instanceof ModelError) {
          record.error = { kind: error.kind, message: error.message, ...(error.status ? { status: error.status } : {}) };
        } else {
          record.error = { kind: 'network', message: error instanceof Error ? error.message : String(error) };
        }
        throw error;
      } finally {
        sink(record);
      }
    },
  };
}

export class ReplayExhausted extends Error {
  constructor(index: number) {
    super(`Replay has no recorded call #${index + 1}`);
    this.name = 'ReplayExhausted';
  }
}

export interface ReplayOptions {
  /** Called with each live request and the recorded one; throw to fail on drift. */
  check?: (live: ModelRequest, recorded: ModelRequest, index: number) => void;
}

/** A replay model client: returns the recorded streams in order. */
export class ReplayAdapter implements ModelAdapter {
  readonly kind: AdapterKind;
  private index = 0;
  readonly requests: ModelRequest[] = [];

  constructor(private readonly records: ModelRecord[], private readonly options: ReplayOptions = {}) {
    this.kind = records[0]?.adapter ?? 'openai-responses';
  }

  get remaining() {
    return this.records.length - this.index;
  }

  async *stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const index = this.index++;
    const record = this.records[index];
    if (!record) throw new ReplayExhausted(index);
    this.requests.push(clone(req));
    this.options.check?.(req, record.request, index);
    for (const event of record.events) {
      if (signal.aborted) throw abortError();
      yield clone(event);
    }
    if (record.error) {
      throw new ModelError(record.error.kind, record.error.message, { status: record.error.status });
    }
  }
}

/** Records as JSONL, one call per line. */
export function toJsonl(records: ModelRecord[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n') + (records.length ? '\n' : '');
}

export function fromJsonl(text: string): ModelRecord[] {
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line, i) => {
      const record = JSON.parse(line) as ModelRecord;
      if (record.v !== RECORD_VERSION) throw new Error(`Record line ${i + 1}: unsupported version ${String(record.v)}`);
      return record;
    });
}

/** Records and events are plain JSON; a JSON round trip copies them on every runtime. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
