import { ManualClock } from '../../foundation/clock';
import { AnthropicMessagesAdapter, buildMessagesBody, parseMessagesStream } from '../anthropicMessages';
import { capabilityFor } from '../capabilities';
import { ModelError } from '../errors';
import { ToolNames } from '../shared';
import type { ModelRequest } from '../types';
import { tools } from './fixtures/canonical';
import { anthropic as request } from './fixtures/requests';
import { chunked, collect, collectUntilError, fakeTransport, fixture, type FakeResponse } from './helpers';

const caps = capabilityFor('anthropic-messages', 'claude-opus-5-5');
const KEY = 'sk-ant-test-0123456789abcdefghijklmnop';
const signal = () => new AbortController().signal;
const sse = (...events: object[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
const errorBody = (status: number, type: string, message: string): FakeResponse => ({
  status,
  chunks: [JSON.stringify({ type: 'error', error: { type, message } })],
});

function adapter(responses: FakeResponse[], key: string | null = KEY) {
  const transport = fakeTransport(responses);
  return { transport, adapter: new AnthropicMessagesAdapter({ getKey: async () => key, transport, clock: new ManualClock() }) };
}

describe('anthropic-messages request conformance', () => {
  it('maps the canonical conversation to the expected request JSON', () => {
    expect(buildMessagesBody(request, caps)).toEqual(JSON.parse(fixture('anthropic-messages', 'canonical.request.json')));
  });

  it('starts with a user turn and alternates roles', () => {
    const roles = (buildMessagesBody(request, caps).messages as { role: string }[]).map((m) => m.role);
    expect(roles[0]).toBe('user');
    roles.slice(1).forEach((role, i) => expect(role).not.toBe(roles[i]));
  });

  it('puts one cache breakpoint after layer 4 and one on the last history item', () => {
    expect(JSON.stringify(buildMessagesBody(request, caps)).match(/cache_control/g)).toHaveLength(2);
  });

  it('sends no thinking or effort to an unknown model, and no reasoning', () => {
    const unknown = capabilityFor('anthropic-messages', 'claude-3-haiku');
    const body = buildMessagesBody({ ...request, model: 'claude-3-haiku' }, unknown);
    expect(body.thinking).toBeUndefined();
    expect(body.output_config).toBeUndefined();
    expect(JSON.stringify(body.messages)).not.toContain('thinking');
    expect((body.tools as { strict?: boolean }[]).every((t) => !t.strict)).toBe(true);
  });

  it('sends tool_choice none, and leaves tools out when there are none', () => {
    expect(buildMessagesBody({ ...request, toolChoice: 'none' }, caps).tool_choice).toEqual({ type: 'none' });
    const greeting = buildMessagesBody({ ...request, tools: [] }, caps);
    expect(greeting.tools).toBeUndefined();
    expect(greeting.tool_choice).toBeUndefined();
  });

  it('sends a picture as an image block inside the tool result', () => {
    const history = request.history.map((item) =>
      item.type === 'tool-output' && item.call === 'call_1' ? { ...item, picture: { url: 'data:image/png;base64,AAAA', w: 64, h: 64 } } : item,
    );
    const body = buildMessagesBody({ ...request, history }, caps);
    expect(JSON.stringify(body)).toContain('{"type":"image","source":{"type":"base64","media_type":"image/png","data":"AAAA"}}');
  });

  it('posts to /messages with the key only in x-api-key', async () => {
    const { transport, adapter: a } = adapter([{ status: 200, chunks: [fixture('anthropic-messages', 'text.sse')] }]);
    await collect(a.stream(request, signal()));
    const [call] = transport.calls;
    expect(call.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call.headers['x-api-key']).toBe(KEY);
    expect(call.headers['anthropic-version']).toBe('2023-06-01');
    expect(call.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(JSON.stringify(call.body)).not.toContain(KEY);
  });
});

describe('anthropic-messages stream conformance', () => {
  const names = new ToolNames(tools);
  const parse = (text: string, size = 7) => collect(parseMessagesStream((async function* () { yield* chunked(text, size); })(), names));

  it('parses a text reply with thinking and usage, across arbitrary chunk splits', async () => {
    for (const size of [1, 7, 64, 100_000]) {
      expect(await parse(fixture('anthropic-messages', 'text.sse'), size)).toEqual([
        { kind: 'reasoning', opaque: { type: 'thinking', thinking: 'A warm hello.', signature: 'sig-abc' }, summary: 'A warm hello.' },
        { kind: 'text-delta', text: 'Morning! ' },
        { kind: 'text-delta', text: 'Tea first?' },
        { kind: 'message', text: 'Morning! Tea first?' },
        { kind: 'usage', input: 1200, cachedInput: 1024, output: 40, reasoning: 0 },
        { kind: 'done', stop: 'end' },
      ]);
    }
  });

  it('parses a tool call, keeps redacted thinking whole and maps the wire name back', async () => {
    expect(await parse(fixture('anthropic-messages', 'tool-call.sse'))).toEqual([
      { kind: 'reasoning', opaque: { type: 'redacted_thinking', data: 'redacted-xyz' } },
      { kind: 'tool-call', call: 'toolu_9', name: 'room.view', args: '{"room":"planner","parts":["units"]}' },
      { kind: 'usage', input: 900, cachedInput: 0, output: 30, reasoning: 0 },
      { kind: 'done', stop: 'tool-calls' },
    ]);
  });

  it('replays the thinking it parsed exactly', async () => {
    const [event] = await parse(fixture('anthropic-messages', 'text.sse'));
    const history: ModelRequest['history'] = [
      request.history[1],
      { type: 'reasoning', adapter: 'anthropic-messages', model: request.model, opaque: (event as { opaque: unknown }).opaque, meta: request.history[1].meta },
      { type: 'message', role: 'assistant', text: 'Morning! Tea first?', meta: request.history[1].meta },
    ];
    const messages = buildMessagesBody({ ...request, history }, caps).messages as { content: unknown[] }[];
    expect(messages[1].content[0]).toEqual({ type: 'thinking', thinking: 'A warm hello.', signature: 'sig-abc' });
  });

  it('reports refusal and max-tokens stops', async () => {
    const stop = (reason: string) =>
      sse({ type: 'message_start', message: { usage: { input_tokens: 5 } } }, { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 1 } }, { type: 'message_stop' });
    expect((await parse(stop('refusal'))).at(-1)).toEqual({ kind: 'done', stop: 'refused' });
    expect((await parse(stop('max_tokens'))).at(-1)).toEqual({ kind: 'done', stop: 'max-tokens' });
  });

  it('maps stream errors to typed errors', async () => {
    const cases: Record<string, [string, string, boolean]> = {
      overloaded_error: ['Overloaded', 'overloaded', true],
      rate_limit_error: ['Slow down', 'rate-limit', true],
      invalid_request_error: ['prompt is too long: 210000 tokens > 200000 maximum', 'context-too-long', false],
    };
    for (const [type, [message, kind, retryable]] of Object.entries(cases)) {
      const { error } = await collectUntilError(parseMessagesStream((async function* () { yield sse({ type: 'error', error: { type, message } }); })(), names));
      expect([(error as ModelError).kind, (error as ModelError).retryable]).toEqual([kind, retryable]);
    }
  });

  it('treats a stream that ends early as a network error', async () => {
    const text = sse(
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } },
    );
    const { events, error } = await collectUntilError(parseMessagesStream((async function* () { yield text; })(), names));
    expect(events).toEqual([{ kind: 'text-delta', text: 'Hel' }]);
    expect((error as ModelError).kind).toBe('network');
  });
});

describe('anthropic-messages errors', () => {
  it('reports a missing key without calling the network', async () => {
    const { transport, adapter: a } = adapter([], null);
    const { error } = await collectUntilError(a.stream(request, signal()));
    expect(error).toMatchObject({ kind: 'auth', noKey: true });
    expect(transport.calls).toHaveLength(0);
  });

  it('maps HTTP statuses', async () => {
    const cases: [FakeResponse, string, boolean][] = [
      [errorBody(401, 'authentication_error', 'invalid x-api-key'), 'auth', false],
      [errorBody(429, 'rate_limit_error', 'Slow down'), 'rate-limit', true],
      [errorBody(529, 'overloaded_error', 'Overloaded'), 'overloaded', true],
      [errorBody(400, 'invalid_request_error', 'prompt is too long: 1200000 tokens > 1000000 maximum'), 'context-too-long', false],
      [errorBody(413, 'request_too_large', 'Request exceeds the maximum size'), 'context-too-long', false],
      [errorBody(400, 'invalid_request_error', `bad field near ${KEY}`), 'bad-request', false],
    ];
    for (const [response, kind, retryable] of cases) {
      const { adapter: a } = adapter([response]);
      const { error } = await collectUntilError(a.stream(request, signal()));
      expect([(error as ModelError).kind, (error as ModelError).retryable]).toEqual([kind, retryable]);
      expect((error as ModelError).message).not.toMatch(/sk-ant/);
    }
  });
});
