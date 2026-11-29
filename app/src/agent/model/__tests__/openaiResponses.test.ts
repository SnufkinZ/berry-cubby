import { ManualClock } from '../../foundation/clock';
import { capabilityFor } from '../capabilities';
import { ModelError } from '../errors';
import { buildResponsesBody, OpenAIResponsesAdapter, parseResponsesStream } from '../openaiResponses';
import { ToolNames } from '../shared';
import type { ModelEvent, ModelRequest } from '../types';
import { request, tools } from './fixtures/canonical';
import { chunked, collect, collectUntilError, errorBody, fakeTransport, fixture, type FakeResponse } from './helpers';

const caps = capabilityFor('openai-responses', 'gpt-6.2-sol');
const KEY = 'sk-test-0123456789abcdefghijklmnop';
const sse = (...lines: object[]) => [lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).join('')];
const completed = { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } };

function adapter(responses: FakeResponse[], key: string | null = KEY) {
  const transport = fakeTransport(responses);
  const clock = new ManualClock();
  return { transport, adapter: new OpenAIResponsesAdapter({ getKey: async () => key, transport, clock }) };
}
const signal = () => new AbortController().signal;

describe('openai-responses request conformance', () => {
  it('maps the canonical conversation to the expected request JSON', () => {
    expect(buildResponsesBody(request, caps)).toEqual(JSON.parse(fixture('openai-responses', 'canonical.request.json')));
  });

  it('leaves out reasoning from another model, but keeps it for its own', () => {
    const terra = buildResponsesBody({ ...request, model: 'gpt-6.1-terra' }, caps);
    const reasoning = (terra.input as { type: string; encrypted_content?: string }[]).filter((i) => i.type === 'reasoning');
    expect(reasoning.map((r) => r.encrypted_content)).toEqual(['enc-from-terra']);
  });

  it('leaves out all reasoning when the adapter differs', () => {
    const foreign: ModelRequest = {
      ...request,
      history: request.history.map((item) => (item.type === 'reasoning' ? { ...item, adapter: 'anthropic-messages' } : item)),
    };
    const body = buildResponsesBody(foreign, caps);
    expect((body.input as { type: string }[]).some((i) => i.type === 'reasoning')).toBe(false);
  });

  it('raises effort with the work level', () => {
    expect(buildResponsesBody({ ...request, effort: 'high' }, caps).reasoning).toEqual({ effort: 'high', summary: 'auto' });
  });

  it('sends no reasoning parameters to an unknown model', () => {
    const unknown = capabilityFor('openai-responses', 'some-local-model');
    const body = buildResponsesBody({ ...request, model: 'some-local-model' }, unknown);
    expect(body.reasoning).toBeUndefined();
    expect(body.include).toBeUndefined();
    expect((body.input as { type: string }[]).some((i) => i.type === 'reasoning')).toBe(false);
  });

  it('skips empty prefix layers', () => {
    const body = buildResponsesBody({ ...request, layers: { ...request.layers, manual: '', known: '' } }, caps);
    const developer = (body.input as { role?: string }[]).filter((i) => i.role === 'developer');
    expect(developer).toHaveLength(1);
  });

  it('posts to /responses with the key only in the authorization header', async () => {
    const { transport, adapter: a } = adapter([{ status: 200, chunks: [fixture('openai-responses', 'text.sse')] }]);
    await collect(a.stream(request, signal()));
    expect(transport.calls[0].url).toBe('https://api.openai.com/v1/responses');
    expect(transport.calls[0].headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(transport.calls[0].body)).not.toContain(KEY);
  });
});

describe('openai-responses stream conformance', () => {
  const names = new ToolNames(tools);
  const parse = (text: string, size = 7) => collect(parseResponsesStream((async function* () { yield* chunked(text, size); })(), names));

  it('parses a text reply with reasoning and usage, across arbitrary chunk splits', async () => {
    const expected: ModelEvent[] = [
      { kind: 'reasoning', opaque: { type: 'reasoning', summary: [], encrypted_content: 'enc-abc' } },
      { kind: 'text-delta', text: 'Morning! ' },
      { kind: 'text-delta', text: 'Tea first?' },
      { kind: 'message', text: 'Morning! Tea first?' },
      { kind: 'usage', input: 1200, cachedInput: 1024, output: 40, reasoning: 12 },
      { kind: 'done', stop: 'end' },
    ];
    for (const size of [1, 7, 64, 100_000]) {
      expect(await parse(fixture('openai-responses', 'text.sse'), size)).toEqual(expected);
    }
  });

  it('parses a tool call and maps the wire name back', async () => {
    expect(await parse(fixture('openai-responses', 'tool-call.sse'))).toEqual([
      {
        kind: 'reasoning',
        opaque: { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Check the room first.' }], encrypted_content: 'enc-def' },
        summary: 'Check the room first.',
      },
      { kind: 'tool-call', call: 'call_9', name: 'room.view', args: '{"room":"planner","parts":["units"]}' },
      { kind: 'usage', input: 900, cachedInput: 0, output: 30, reasoning: 20 },
      { kind: 'done', stop: 'tool-calls' },
    ]);
  });

  it('handles CRLF line endings', async () => {
    const events = await parse(fixture('openai-responses', 'text.sse').replace(/\n/g, '\r\n'), 5);
    expect(events.at(-1)).toEqual({ kind: 'done', stop: 'end' });
  });

  it('reports a refusal', async () => {
    const [text] = sse(
      { type: 'response.output_item.done', item: { type: 'message', content: [{ type: 'refusal', refusal: 'No.' }] } },
      completed,
    );
    expect((await parse(text)).at(-1)).toEqual({ kind: 'done', stop: 'refused' });
  });

  it('reports max-tokens and content-filter stops', async () => {
    const incomplete = (reason: string) =>
      sse({ type: 'response.incomplete', response: { incomplete_details: { reason }, usage: { input_tokens: 5, output_tokens: 9 } } })[0];
    expect((await parse(incomplete('max_output_tokens'))).at(-1)).toEqual({ kind: 'done', stop: 'max-tokens' });
    expect((await parse(incomplete('content_filter'))).at(-1)).toEqual({ kind: 'done', stop: 'refused' });
  });

  it('maps failure codes to typed errors', async () => {
    const failed = (code: string) =>
      collectUntilError(
        parseResponsesStream(
          (async function* () {
            yield* sse({ type: 'response.failed', response: { error: { code, message: `failed: ${code}` } } });
          })(),
          names,
        ),
      );
    const kinds: Record<string, [string, boolean]> = {
      context_length_exceeded: ['context-too-long', false],
      insufficient_quota: ['rate-limit', false],
      rate_limit_exceeded: ['rate-limit', true],
      server_is_overloaded: ['overloaded', true],
      invalid_prompt: ['bad-request', false],
    };
    for (const [code, [kind, retryable]] of Object.entries(kinds)) {
      const { error } = await failed(code);
      expect(error).toBeInstanceOf(ModelError);
      expect([(error as ModelError).kind, (error as ModelError).retryable]).toEqual([kind, retryable]);
    }
  });

  it('treats a stream that ends early as a network error', async () => {
    const [text] = sse({ type: 'response.output_text.delta', delta: 'Hel' });
    const { events, error } = await collectUntilError(parseResponsesStream((async function* () { yield text; })(), names));
    expect(events).toEqual([{ kind: 'text-delta', text: 'Hel' }]);
    expect((error as ModelError).kind).toBe('network');
  });
});

describe('openai-responses errors', () => {
  it('reports a missing key without calling the network', async () => {
    const { transport, adapter: a } = adapter([], null);
    const { error } = await collectUntilError(a.stream(request, signal()));
    expect(error).toMatchObject({ kind: 'auth', noKey: true });
    expect(transport.calls).toHaveLength(0);
  });

  it('maps HTTP statuses', async () => {
    const cases: [FakeResponse, string, boolean][] = [
      [errorBody(401, 'invalid_api_key', 'Incorrect API key provided: sk-test-****mnop.'), 'auth', false],
      [errorBody(429, 'rate_limit_exceeded', 'Slow down'), 'rate-limit', true],
      [errorBody(429, 'insufficient_quota', 'You exceeded your current quota'), 'rate-limit', false],
      [errorBody(400, 'context_length_exceeded', 'Too long'), 'context-too-long', false],
      [errorBody(400, 'invalid_value', 'Bad'), 'bad-request', false],
      [{ status: 503, chunks: ['<html>busy</html>'] }, 'overloaded', true],
    ];
    for (const [response, kind, retryable] of cases) {
      const { adapter: a } = adapter([response]);
      const { error } = await collectUntilError(a.stream(request, signal()));
      expect([(error as ModelError).kind, (error as ModelError).retryable]).toEqual([kind, retryable]);
      expect((error as ModelError).message).not.toMatch(/sk-test/);
    }
  });

  it('reads retry-after', async () => {
    const { adapter: a } = adapter([{ ...errorBody(429, 'rate_limit_exceeded', 'Slow down'), headers: { 'retry-after': '3' } }]);
    const { error } = await collectUntilError(a.stream(request, signal()));
    expect((error as ModelError).retryAfterMs).toBe(3000);
  });

  it('maps a thrown fetch to a network error, with the key redacted', async () => {
    const { adapter: a } = adapter([new TypeError(`connect failed for Bearer ${KEY}`)]);
    const { error } = await collectUntilError(a.stream(request, signal()));
    expect((error as ModelError).kind).toBe('network');
    expect((error as ModelError).message).not.toContain(KEY);
  });
});
