import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Transport } from '../transport';
import type { ModelEvent } from '../types';

export const fixture = (...parts: string[]) => readFileSync(join(__dirname, 'fixtures', ...parts), 'utf8');

export type FakeResponse = { status: number; headers?: Record<string, string>; chunks: string[] } | Error;

export interface FakeCall {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A transport that returns canned responses in order and remembers what it was sent. */
export function fakeTransport(responses: FakeResponse[]): Transport & { calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  return {
    calls,
    async post(url, headers, body) {
      calls.push({ url, headers, body: JSON.parse(body) });
      const next = responses.shift();
      if (!next) throw new Error('fakeTransport: no response left');
      if (next instanceof Error) throw next;
      return {
        status: next.status,
        headers: new Headers(next.headers ?? {}),
        body: (async function* () {
          for (const chunk of next.chunks) yield chunk;
        })(),
      };
    },
  };
}

/** Splits text into chunks of `size` characters, to exercise SSE reassembly. */
export function chunked(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

export async function collect(stream: AsyncIterable<ModelEvent>): Promise<ModelEvent[]> {
  const out: ModelEvent[] = [];
  for await (const event of stream) out.push(event);
  return out;
}

export async function collectUntilError(stream: AsyncIterable<ModelEvent>): Promise<{ events: ModelEvent[]; error: unknown }> {
  const events: ModelEvent[] = [];
  try {
    for await (const event of stream) events.push(event);
  } catch (error) {
    return { events, error };
  }
  return { events, error: undefined };
}

export const errorBody = (status: number, code: string, message: string) => ({
  status,
  chunks: [JSON.stringify({ error: { code, type: code, message } })],
});
