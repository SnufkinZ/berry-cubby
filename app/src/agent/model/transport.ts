/**
 * The one place adapters touch the network. Adapters build a body and
 * headers; a `Transport` sends them and hands back the streamed text.
 * Tests use a fake transport; the app binds a streaming `fetch`
 * (`expo/fetch` on native, the global one on web) when it is wired (W2).
 */
export interface TransportResponse {
  status: number;
  headers: Headers;
  /** The body as decoded text chunks. */
  body: AsyncIterable<string>;
}

export interface Transport {
  post(url: string, headers: Record<string, string>, body: string, signal: AbortSignal): Promise<TransportResponse>;
}

type FetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ status: number; headers: Headers; body: ReadableStream<Uint8Array> | null; text(): Promise<string> }>;

/** A transport over any `fetch` whose response body is a readable byte stream. */
export function fetchTransport(fetchImpl: FetchLike): Transport {
  return {
    async post(url, headers, body, signal) {
      const res = await fetchImpl(url, { method: 'POST', headers, body, signal });
      const stream = res.body;
      return {
        status: res.status,
        headers: res.headers,
        body: stream ? decode(stream) : once(res.text()),
      };
    },
  };
}

async function* decode(stream: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) yield decoder.decode(value, { stream: true });
    }
    const rest = decoder.decode();
    if (rest) yield rest;
  } finally {
    reader.releaseLock();
  }
}

async function* once(text: Promise<string>): AsyncIterable<string> {
  yield await text;
}

/** Reads a whole body; used for error responses. */
export async function readAll(body: AsyncIterable<string>, limit = 16_384): Promise<string> {
  let out = '';
  for await (const chunk of body) {
    out += chunk;
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

export interface SseEvent {
  event?: string;
  data: string;
}

/** Parses a server-sent event stream (WHATWG rules: `event:`, `data:`, blank-line dispatch). */
export async function* parseSse(chunks: AsyncIterable<string>): AsyncIterable<SseEvent> {
  let buffer = '';
  let event: string | undefined;
  let data: string[] = [];
  const line = (text: string): SseEvent | undefined => {
    if (text === '') {
      const out = data.length ? { event, data: data.join('\n') } : undefined;
      event = undefined;
      data = [];
      return out;
    }
    if (text.startsWith(':')) return undefined;
    const colon = text.indexOf(':');
    const field = colon < 0 ? text : text.slice(0, colon);
    let value = colon < 0 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
    return undefined;
  };
  for await (const chunk of chunks) {
    buffer += chunk;
    let match: RegExpExecArray | null;
    // A lone trailing \r may be the first half of \r\n: wait for the next chunk.
    while ((match = /\r\n|\r(?!$)|\n/.exec(buffer))) {
      const out = line(buffer.slice(0, match.index));
      buffer = buffer.slice(match.index + match[0].length);
      if (out) yield out;
    }
  }
  if (buffer) line(buffer.replace(/\r$/, ''));
  const last = line('');
  if (last) yield last;
}
