import { fetchTransport, readAll } from '../transport';

const headers = new Headers();
const body = (read: () => Promise<{ done: boolean; value?: Uint8Array }>) => ({ getReader: () => ({ read, releaseLock() {} }) }) as unknown as ReadableStream<Uint8Array>;
const never = new Promise<never>(() => {});

it('gives up on a connection that says nothing, before or during an answer', async () => {
  const signal = new AbortController().signal;
  await expect(fetchTransport(() => never, 20).post('u', {}, '', signal)).rejects.toThrow('silent');
  let n = 0;
  const half = fetchTransport(async () => ({ status: 200, headers, body: body(() => (n++ ? never : Promise.resolve({ done: false, value: new Uint8Array([104, 105]) }))), text: async () => '' }), 20);
  const res = await half.post('u', {}, '', signal);
  const got: string[] = [];
  await expect((async () => { for await (const chunk of res.body) got.push(chunk); })()).rejects.toThrow('silent');
  expect(got).toEqual(['hi']);
});

it('waits less for a request to be accepted than for the next words', async () => {
  const signal = new AbortController().signal;
  await expect(fetchTransport(() => never, 60_000, 20).post('u', {}, '', signal)).rejects.toThrow('silent');
  let n = 0;
  const read = () => new Promise<{ done: boolean; value?: Uint8Array }>((r) => setTimeout(() => r(n++ ? { done: true } : { done: false, value: new Uint8Array([111, 107]) }), 60));
  const res = await fetchTransport(async () => ({ status: 200, headers, body: body(read), text: async () => '' }), 60_000, 20).post('u', {}, '', signal);
  expect(await readAll(res.body)).toBe('ok');
});

it('counts the wait for the first word from the start, also when the request was accepted', async () => {
  const from = Date.now();
  const slow = fetchTransport(async () => {
    await new Promise((r) => setTimeout(r, 80));
    return { status: 200, headers, body: body(() => never), text: async () => '' };
  }, 200, 100);
  const res = await slow.post('u', {}, '', new AbortController().signal);
  await expect(readAll(res.body)).rejects.toThrow('silent');
  expect(Date.now() - from).toBeLessThan(270);
});

it('passes a whole answer on, and the caller’s abort to the request', async () => {
  const outer = new AbortController();
  let seen: AbortSignal | undefined;
  let n = 0;
  const whole = fetchTransport(async (_u, init) => {
    seen = init.signal;
    return { status: 200, headers, body: body(async () => (n++ ? { done: true } : { done: false, value: new Uint8Array([111, 107]) })), text: async () => '' };
  }, 1000);
  const res = await whole.post('u', {}, '', outer.signal);
  outer.abort();
  expect(seen!.aborted).toBe(true);
  expect(await readAll(res.body)).toBe('ok');
});
