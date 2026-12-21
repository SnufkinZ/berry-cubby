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

/** How long a provider may take to accept a request. */
export const ACCEPT_MS = 60_000;
/** How long it may say nothing, before the first word (accepting it included) or between two. A phone that changes network can leave one open and dead. */
export const SILENT_MS = 120_000;
/** Both, for the user's own computer, which may have to load the model first. */
export const LOCAL_MS = 180_000;

/** A transport over any `fetch` whose response body is a readable byte stream. */
export function fetchTransport(fetchImpl: FetchLike, silentMs = SILENT_MS, acceptMs = Math.min(ACCEPT_MS, silentMs)): Transport {
  return {
    async post(url, headers, body, signal) {
      const watch = watchdog(signal, silentMs);
      const from = Date.now();
      try {
        const res = await watch.within(fetchImpl(url, { method: 'POST', headers, body, signal: watch.signal }), acceptMs);
        const stream = res.body;
        // At least half: the app may have been away meanwhile.
        const firstMs = Math.max(silentMs / 2, silentMs - (Date.now() - from));
        return {
          status: res.status,
          headers: res.headers,
          body: stream ? decode(stream, watch, firstMs) : once(watch.within(res.text(), firstMs).finally(watch.end)),
        };
      } catch (error) {
        watch.end();
        throw error;
      }
    },
  };
}

interface Watchdog {
  signal: AbortSignal;
  /** Rejects when nothing comes in time, even if the connection ignores the abort. */
  within<T>(work: Promise<T>, ms?: number): Promise<T>;
  end(): void;
}

function watchdog(outer: AbortSignal, ms: number): Watchdog {
  const inner = new AbortController();
  const stop = () => inner.abort();
  if (outer.aborted) stop();
  else outer.addEventListener('abort', stop, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    signal: inner.signal,
    within: (work, limit = ms) => new Promise((resolve, reject) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        reject(new Error(`The connection was silent for ${Math.round(limit / 1000)} s`));
        stop();
      }, limit);
      work.then(resolve, reject).finally(() => clearTimeout(timer));
    }),
    end: () => {
      clearTimeout(timer);
      outer.removeEventListener('abort', stop);
    },
  };
}

async function* decode(stream: ReadableStream<Uint8Array>, watch: Watchdog, firstMs: number): AsyncIterable<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let limit: number | undefined = firstMs;
  try {
    for (;;) {
      const { done, value } = await watch.within(reader.read(), limit);
      limit = undefined;
      if (done) break;
      if (value) yield decoder.decode(value, { stream: true });
    }
    const rest = decoder.decode();
    if (rest) yield rest;
  } finally {
    watch.end();
    // A read that timed out may still be pending; releasing then throws.
    try { reader.releaseLock(); } catch { /* the aborted request ends it */ }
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
