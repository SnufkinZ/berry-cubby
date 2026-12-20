import { ManualClock } from '../../foundation/clock';
import { capabilityFor } from '../capabilities';
import { ModelError } from '../errors';
import { buildChatBody, OpenAIChatAdapter, parseChatStream } from '../openaiChat';
import { ToolNames } from '../shared';
import type { Capability } from '../types';
import { tools } from './fixtures/canonical';
import { chat as request } from './fixtures/requests';
import { chunked, collect, collectUntilError, errorBody, fakeTransport, fixture, type FakeResponse } from './helpers';

/** The fixture's model record: a reasoning model that takes several system messages and the parallel flag. */
const caps: Capability = { ...capabilityFor('openai-chat', 'deepseek-reasoner'), reasoningReplay: true, singleSystem: false, parallelFlag: true, effort: ['low', 'medium', 'high'] };
const KEY = 'sk-test-0123456789abcdefghijklmnop';
const BASE = 'https://api.deepseek.com/v1/';
const signal = () => new AbortController().signal;
const sse = (...chunks: (object | string)[]) => chunks.map((c) => `data: ${typeof c === 'string' ? c : JSON.stringify(c)}\n\n`).join('');

function adapter(responses: FakeResponse[], key: string | null = KEY, baseUrl = BASE) {
  const transport = fakeTransport(responses);
  return { transport, adapter: new OpenAIChatAdapter({ baseUrl, getKey: async () => key, transport, clock: new ManualClock() }) };
}

describe('openai-chat request conformance', () => {
  it('maps the canonical conversation to the expected request JSON', () => {
    expect(buildChatBody(request, caps)).toEqual(JSON.parse(fixture('openai-chat', 'canonical.request.json')));
  });

  it('by default merges the layers into one system message and sends no reasoning or effort', () => {
    const body = buildChatBody(request, capabilityFor('openai-chat', 'some-local-model'));
    const messages = body.messages as { role: string; content: string }[];
    expect(messages.filter((m) => m.role === 'system')).toEqual([
      { role: 'system', content: 'You are her. The constitution.\n\nYou are Juni.\n\nManual index.\n\nWhat I know about you.' },
    ]);
    expect(JSON.stringify(body)).not.toContain('reasoning');
    expect(body.parallel_tool_calls).toBeUndefined();
  });

  it('keeps text and calls from one response in one assistant message', () => {
    const meta = request.history[1].meta;
    const history = [
      request.history[1],
      { type: 'message' as const, role: 'assistant' as const, text: 'Let me look.', meta },
      { type: 'tool-call' as const, call: 'c1', name: 'room.view', args: '{}', meta },
      { type: 'tool-output' as const, call: 'c1', ok: true, output: 'ok', picture: { url: 'data:image/png;base64,AAAA', w: 8, h: 8 }, meta },
    ];
    const messages = buildChatBody({ ...request, history }, { ...caps, imageInput: true }).messages as Record<string, unknown>[];
    expect(messages.slice(-3)).toEqual([
      { role: 'assistant', content: 'Let me look.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'room_view', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'ok' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
    ]);
  });

  it('posts to the profile base URL with the key only in the authorization header', async () => {
    const { transport, adapter: a } = adapter([{ status: 200, chunks: [fixture('openai-chat', 'text.sse')] }]);
    await collect(a.stream(request, signal()));
    expect(transport.calls[0].url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(transport.calls[0].headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(transport.calls[0].body)).not.toContain(KEY);
  });
});

describe('openai-chat stream conformance', () => {
  const names = new ToolNames(tools);
  const parse = (text: string, size = 7) =>
    collect(parseChatStream((async function* () { yield* chunked(text, size); })(), names, () => 'call_local'));

  it('parses a text reply with reasoning content and usage, across arbitrary chunk splits', async () => {
    for (const size of [1, 7, 64, 100_000]) {
      expect(await parse(fixture('openai-chat', 'text.sse'), size)).toEqual([
        { kind: 'text-delta', text: 'Morning! ' },
        { kind: 'text-delta', text: 'Tea first?' },
        { kind: 'reasoning', opaque: { reasoning_content: 'A warm hello.' } },
        { kind: 'message', text: 'Morning! Tea first?' },
        { kind: 'usage', input: 1200, cachedInput: 1024, output: 40, reasoning: 12 },
        { kind: 'done', stop: 'end' },
      ]);
    }
  });

  it('assembles a streamed tool call, and ends on a finish reason without [DONE]', async () => {
    expect(await parse(fixture('openai-chat', 'tool-call.sse'))).toEqual([
      { kind: 'tool-call', call: 'call_9', name: 'room.view', args: '{"room":"planner","parts":["units"]}' },
      { kind: 'usage', input: 900, cachedInput: 512, output: 30, reasoning: 0 },
      { kind: 'done', stop: 'tool-calls' },
    ]);
  });

  it('reads `reasoning` as well as `reasoning_content`, and gives an id-less call a local one', async () => {
    const text = sse(
      { choices: [{ delta: { reasoning: 'Hm.' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'room_view', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] },
      '[DONE]',
    );
    const events = await parse(text);
    expect(events.slice(0, 2)).toEqual([
      { kind: 'reasoning', opaque: { reasoning_content: 'Hm.' } },
      { kind: 'tool-call', call: 'call_local', name: 'room.view', args: '{}' },
    ]);
  });

  it('reports max-tokens and content-filter stops', async () => {
    const finish = (reason: string) => sse({ choices: [{ delta: { content: 'x' }, finish_reason: reason }] }, '[DONE]');
    expect((await parse(finish('length'))).at(-1)).toEqual({ kind: 'done', stop: 'max-tokens' });
    expect((await parse(finish('content_filter'))).at(-1)).toEqual({ kind: 'done', stop: 'refused' });
  });

  it('maps a stream error, and treats a stream that ends early as a network error', async () => {
    const failed = await collectUntilError(parseChatStream((async function* () { yield sse({ error: { code: 'context_length_exceeded', message: 'Too long' } }); })(), names, () => 'x'));
    expect((failed.error as ModelError).kind).toBe('context-too-long');
    const early = await collectUntilError(parseChatStream((async function* () { yield sse({ choices: [{ delta: { content: 'Hel' } }] }); })(), names, () => 'x'));
    expect(early.events).toEqual([{ kind: 'text-delta', text: 'Hel' }]);
    expect((early.error as ModelError).kind).toBe('network');
  });
});

describe('openai-chat errors', () => {
  it('reports a missing key or base URL without calling the network', async () => {
    const noKey = adapter([], null);
    expect((await collectUntilError(noKey.adapter.stream(request, signal()))).error).toMatchObject({ kind: 'auth', noKey: true });
    const noUrl = adapter([], KEY, '');
    expect((await collectUntilError(noUrl.adapter.stream(request, signal()))).error).toMatchObject({ kind: 'bad-request' });
    expect(noKey.transport.calls.length + noUrl.transport.calls.length).toBe(0);
  });

  it('maps HTTP statuses', async () => {
    const cases: [FakeResponse, string, boolean][] = [
      [errorBody(401, 'invalid_api_key', 'Incorrect API key provided: sk-test-****mnop.'), 'auth', false],
      [errorBody(429, 'rate_limit_exceeded', 'Slow down'), 'rate-limit', true],
      [errorBody(400, 'context_length_exceeded', 'Too long'), 'context-too-long', false],
      [{ status: 503, chunks: ['<html>busy</html>'] }, 'overloaded', true],
    ];
    for (const [response, kind, retryable] of cases) {
      const { adapter: a } = adapter([response]);
      const { error } = await collectUntilError(a.stream(request, signal()));
      expect([(error as ModelError).kind, (error as ModelError).retryable]).toEqual([kind, retryable]);
      expect((error as ModelError).message).not.toMatch(/sk-test/);
    }
  });
});
