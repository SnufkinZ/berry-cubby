import { ManualClock } from '../../foundation/clock';
import { capabilityFor } from '../capabilities';
import { ModelError } from '../errors';
import { buildGeminiBody, GeminiAdapter, parseGeminiStream } from '../gemini';
import { ToolNames } from '../shared';
import type { Item, ModelEvent } from '../types';
import { tools } from './fixtures/canonical';
import { gemini as request } from './fixtures/requests';
import { chunked, collect, collectUntilError, fakeTransport, fixture, type FakeResponse } from './helpers';

const caps = capabilityFor('gemini', 'gemini-3-pro');
const KEY = 'AIzaSyTEST0123456789abcdefghijklmnopq';
const signal = () => new AbortController().signal;
const sse = (...chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('');
const errorBody = (status: number, state: string, message: string): FakeResponse => ({
  status,
  chunks: [JSON.stringify({ error: { code: status, message, status: state } })],
});

function adapter(responses: FakeResponse[], key: string | null = KEY) {
  const transport = fakeTransport(responses);
  return { transport, adapter: new GeminiAdapter({ getKey: async () => key, transport, clock: new ManualClock() }) };
}

describe('gemini request conformance', () => {
  it('maps the canonical conversation to the expected request JSON', () => {
    expect(buildGeminiBody(request, caps)).toEqual(JSON.parse(fixture('gemini', 'canonical.request.json')));
  });

  it('uses a thinking budget on Gemini 2.5 and none on an unknown model', () => {
    const flash = buildGeminiBody({ ...request, model: 'gemini-2.5-flash', effort: 'high' }, capabilityFor('gemini', 'gemini-2.5-flash'));
    expect(flash.generationConfig).toEqual({ maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: 24576, includeThoughts: true } });
    const unknown = buildGeminiBody({ ...request, model: 'gemma-4' }, capabilityFor('gemini', 'gemma-4'));
    expect(unknown.generationConfig).toEqual({ maxOutputTokens: 4096 });
    expect(JSON.stringify(unknown)).not.toContain('thoughtSignature');
  });

  it('maps medium to the nearest level a Gemini 3 Pro model takes', () => {
    const body = buildGeminiBody({ ...request, effort: 'medium' }, caps);
    expect((body.generationConfig as { thinkingConfig: { thinkingLevel: string } }).thinkingConfig.thinkingLevel).toBe('low');
  });

  it('sends back only call ids Gemini made', () => {
    const history = request.history.map((item) =>
      item.type === 'tool-call' || item.type === 'tool-output' ? { ...item, call: item.call.replace('call_', 'gc_x_') } : item,
    ) as Item[];
    expect(JSON.stringify(buildGeminiBody({ ...request, history }, caps))).not.toContain('"id"');
  });

  it('posts to streamGenerateContent with the key only in its header', async () => {
    const { transport, adapter: a } = adapter([{ status: 200, chunks: [fixture('gemini', 'text.sse')] }]);
    await collect(a.stream(request, signal()));
    const [call] = transport.calls;
    expect(call.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro:streamGenerateContent?alt=sse');
    expect(call.headers['x-goog-api-key']).toBe(KEY);
    expect(call.url + JSON.stringify(call.body)).not.toContain(KEY);
  });
});

describe('gemini stream conformance', () => {
  const names = new ToolNames(tools);
  let n = 0;
  const parse = (text: string, size = 7) =>
    collect(parseGeminiStream((async function* () { yield* chunked(text, size); })(), names, () => `gc_t_${n++}`));

  it('parses a text reply with thoughts, its signature and usage, across arbitrary chunk splits', async () => {
    for (const size of [1, 7, 64, 100_000]) {
      expect(await parse(fixture('gemini', 'text.sse'), size)).toEqual([
        { kind: 'text-delta', text: 'Morning! ' },
        { kind: 'text-delta', text: 'Tea first?' },
        { kind: 'reasoning', opaque: { thoughtSignature: 'sig-text' }, summary: 'A warm hello.' },
        { kind: 'message', text: 'Morning! Tea first?' },
        { kind: 'usage', input: 1200, cachedInput: 1024, output: 40, reasoning: 12 },
        { kind: 'done', stop: 'end' },
      ]);
    }
  });

  it('parses a tool call with its signature just before it', async () => {
    expect(await parse(fixture('gemini', 'tool-call.sse'))).toEqual([
      { kind: 'reasoning', opaque: { thoughtSignature: 'sig-call' }, summary: 'Check the room first.' },
      { kind: 'tool-call', call: 'fc_9', name: 'room.view', args: '{"room":"planner","parts":["units"]}' },
      { kind: 'usage', input: 900, cachedInput: 0, output: 30, reasoning: 20 },
      { kind: 'done', stop: 'tool-calls' },
    ]);
  });

  it('puts a parsed signature back on the same call', async () => {
    const events = await parse(fixture('gemini', 'tool-call.sse'));
    const meta = request.history[1].meta;
    const toItem = (e: ModelEvent): Item | null =>
      e.kind === 'reasoning' ? { type: 'reasoning', adapter: 'gemini', model: request.model, opaque: e.opaque, meta }
        : e.kind === 'tool-call' ? { type: 'tool-call', call: e.call, name: e.name, args: e.args, meta } : null;
    const history = [request.history[1], ...events.map(toItem).filter((i): i is Item => !!i),
      { type: 'tool-output' as const, call: 'fc_9', ok: true, output: 'ok', meta }];
    const contents = buildGeminiBody({ ...request, history }, caps).contents as { parts: object[] }[];
    expect(contents[1].parts).toEqual([
      { functionCall: { name: 'room_view', args: { room: 'planner', parts: ['units'] }, id: 'fc_9' }, thoughtSignature: 'sig-call' },
    ]);
  });

  it('gives a call without an id a local one', async () => {
    const text = sse({ candidates: [{ content: { parts: [{ functionCall: { name: 'room_view', args: {} } }] }, finishReason: 'STOP' }] });
    const events = await parse(text);
    expect(events.find((e) => e.kind === 'tool-call')).toMatchObject({ call: expect.stringMatching(/^gc_/) });
  });

  it('reports refusal, a blocked prompt and max-tokens', async () => {
    const finish = (reason: string) => sse({ candidates: [{ content: { parts: [] }, finishReason: reason }] });
    expect((await parse(finish('SAFETY'))).at(-1)).toEqual({ kind: 'done', stop: 'refused' });
    expect((await parse(finish('MAX_TOKENS'))).at(-1)).toEqual({ kind: 'done', stop: 'max-tokens' });
    expect((await parse(sse({ promptFeedback: { blockReason: 'SAFETY' } }))).at(-1)).toEqual({ kind: 'done', stop: 'refused' });
  });

  it('treats a stream without a finish reason as a network error', async () => {
    const text = sse({ candidates: [{ content: { parts: [{ text: 'Hel' }] } }] });
    const { events, error } = await collectUntilError(parseGeminiStream((async function* () { yield text; })(), names, () => 'x'));
    expect(events).toEqual([{ kind: 'text-delta', text: 'Hel' }]);
    expect((error as ModelError).kind).toBe('network');
  });
});

describe('gemini errors', () => {
  it('reports a missing key without calling the network', async () => {
    const { transport, adapter: a } = adapter([], null);
    const { error } = await collectUntilError(a.stream(request, signal()));
    expect(error).toMatchObject({ kind: 'auth', noKey: true });
    expect(transport.calls).toHaveLength(0);
  });

  it('maps HTTP statuses, including a bad key sent back as a 400', async () => {
    const cases: [FakeResponse, string, boolean][] = [
      [errorBody(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.'), 'auth', false],
      [errorBody(403, 'PERMISSION_DENIED', 'Denied'), 'auth', false],
      [errorBody(429, 'RESOURCE_EXHAUSTED', 'Slow down'), 'rate-limit', true],
      [errorBody(503, 'UNAVAILABLE', 'The model is overloaded.'), 'overloaded', true],
      [errorBody(400, 'INVALID_ARGUMENT', 'The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).'), 'context-too-long', false],
      [errorBody(400, 'INVALID_ARGUMENT', `Bad schema near ${KEY}`), 'bad-request', false],
    ];
    for (const [response, kind, retryable] of cases) {
      const { adapter: a } = adapter([response]);
      const { error } = await collectUntilError(a.stream(request, signal()));
      expect([(error as ModelError).kind, (error as ModelError).retryable]).toEqual([kind, retryable]);
      expect((error as ModelError).message).not.toContain('AIza');
    }
  });
});
