/**
 * The `openai-responses` adapter (design_agent §4.3.3), following Codex's
 * Responses client: stateless requests (`store: false`), encrypted
 * reasoning replayed through `include`, `prompt_cache_key`, one tool call
 * at a time.
 */
import type { Clock } from '../foundation/clock';
import { capabilityFor } from './capabilities';
import { ModelError } from './errors';
import { guarded, isObject, num, parseEvent, post, requireKey, type ErrorInfo, type Wire } from './http';
import { redact } from './redact';
import { closed, effortFor, replayable, strictSchema, ToolNames, messageParts, toolOutputText } from './shared';
import { parseSse, type Transport } from './transport';
import type { Capability, Item, ModelAdapter, ModelEvent, ModelRequest, StopReason } from './types';

export const OPENAI_BASE_URL = 'https://api.openai.com/v1';

export interface OpenAIResponsesOptions {
  baseUrl?: string;
  /** Resolves the key at call time; `null` means no key is configured. */
  getKey: () => Promise<string | null>;
  transport: Transport;
  clock: Clock;
  capabilities?: (model: string) => Capability;
}

/** Builds the request body. Exported for the conformance fixtures. */
export function buildResponsesBody(req: ModelRequest, caps: Capability, names = new ToolNames(req.tools)): Wire {
  const input: Wire[] = [];
  for (const text of [req.layers.persona, req.layers.manual, req.layers.known]) {
    if (text) input.push({ type: 'message', role: 'developer', content: [{ type: 'input_text', text }] });
  }
  for (const item of replayable(req.history, 'openai-responses', req.model, caps)) {
    const wire = itemToWire(item, names, caps.imageInput);
    if (wire) input.push(wire);
  }
  const effort = effortFor(req.effort, caps);
  const body: Wire = {
    model: req.model,
    instructions: req.layers.constitution,
    input,
    tools: req.tools.map((tool) => ({ tool, strict: caps.strictTools && closed(tool.parameters) })).map(({ tool, strict }) => ({
      type: 'function',
      name: names.wire(tool.name),
      description: tool.description,
      parameters: strict ? strictSchema(tool.parameters) : tool.parameters,
      strict,
    })),
    tool_choice: req.toolChoice,
    store: false,
    stream: true,
    prompt_cache_key: req.cacheKey,
    max_output_tokens: req.maxOutputTokens,
  };
  if (caps.parallelFlag) body.parallel_tool_calls = false;
  if (effort) body.reasoning = { effort, summary: 'auto' };
  if (caps.reasoningReplay) body.include = ['reasoning.encrypted_content'];
  return body;
}

function itemToWire(item: Item, names: ToolNames, images: boolean): Wire | null {
  switch (item.type) {
    case 'message':
      return {
        type: 'message',
        role: item.role,
        content: item.role === 'assistant' ? [{ type: 'output_text', text: item.text }]
          : messageParts(item, images).map((p) => ('url' in p ? { type: 'input_image', image_url: p.url, detail: 'high' } : { type: 'input_text', text: p.text })),
      };
    case 'summary':
      return { type: 'message', role: 'user', content: [{ type: 'input_text', text: item.text }] };
    case 'tool-call':
      return { type: 'function_call', call_id: item.call, name: names.wire(item.name), arguments: item.args };
    case 'tool-output': {
      const text = toolOutputText(item, images);
      const url = images ? item.picture?.url : undefined;
      return { type: 'function_call_output', call_id: item.call,
        output: url ? [{ type: 'input_text', text }, { type: 'input_image', image_url: url, detail: 'high' }] : text };
    }
    case 'reasoning':
      return isObject(item.opaque) ? item.opaque : null;
  }
}

/** Parses a Responses event stream into `ModelEvent`s. Exported for the conformance fixtures. */
export async function* parseResponsesStream(chunks: AsyncIterable<string>, names: ToolNames): AsyncIterable<ModelEvent> {
  let sawCall = false;
  let refused = false;
  for await (const sse of parseSse(chunks)) {
    if (sse.data === '[DONE]') continue;
    const event = parseEvent(sse.data);
    switch (event.type) {
      case 'response.output_text.delta':
        if (typeof event.delta === 'string' && event.delta) yield { kind: 'text-delta', text: event.delta };
        break;
      case 'response.output_item.done': {
        const item = isObject(event.item) ? event.item : {};
        if (item.type === 'message') {
          const parts = Array.isArray(item.content) ? item.content.filter(isObject) : [];
          if (parts.some((part) => part.type === 'refusal')) refused = true;
          const text = parts
            .filter((part) => part.type === 'output_text' && typeof part.text === 'string')
            .map((part) => part.text as string)
            .join('');
          if (text) yield { kind: 'message', text };
        } else if (item.type === 'function_call') {
          sawCall = true;
          yield {
            kind: 'tool-call',
            call: String(item.call_id ?? ''),
            name: names.name(String(item.name ?? '')),
            args: typeof item.arguments === 'string' ? item.arguments : '{}',
          };
        } else if (item.type === 'reasoning') {
          const summary = Array.isArray(item.summary) ? item.summary.filter(isObject) : [];
          const text = summary.map((part) => (typeof part.text === 'string' ? part.text : '')).filter(Boolean).join('\n\n');
          const opaque: Wire = { type: 'reasoning', summary };
          if (typeof item.encrypted_content === 'string') opaque.encrypted_content = item.encrypted_content;
          yield text ? { kind: 'reasoning', opaque, summary: text } : { kind: 'reasoning', opaque };
        }
        break;
      }
      case 'response.completed':
      case 'response.incomplete': {
        const response = isObject(event.response) ? event.response : {};
        const usage = usageOf(response.usage);
        if (usage) yield usage;
        let stop: StopReason = refused ? 'refused' : sawCall ? 'tool-calls' : 'end';
        if (event.type === 'response.incomplete') {
          const reason = isObject(response.incomplete_details) ? response.incomplete_details.reason : undefined;
          if (reason === 'max_output_tokens') stop = 'max-tokens';
          else if (reason === 'content_filter') stop = 'refused';
          else throw new ModelError('network', `Response incomplete: ${String(reason ?? 'unknown')}`);
        }
        yield { kind: 'done', stop };
        return;
      }
      case 'response.failed':
      case 'error': {
        const response = isObject(event.response) ? event.response : event;
        const error = isObject(response.error) ? response.error : response;
        throw streamError(error);
      }
    }
  }
  throw new ModelError('network', 'Stream closed before response.completed');
}

function streamError(error: Wire): ModelError {
  const code = typeof error.code === 'string' ? error.code : undefined;
  const message = redact(typeof error.message === 'string' ? error.message : 'Response failed');
  switch (code) {
    case 'context_length_exceeded':
      return new ModelError('context-too-long', message);
    case 'insufficient_quota':
      return new ModelError('rate-limit', message, { retryable: false });
    case 'rate_limit_exceeded':
      return new ModelError('rate-limit', message);
    case 'invalid_prompt':
      return new ModelError('bad-request', message);
    default:
      return new ModelError('overloaded', message);
  }
}

function usageOf(value: unknown): ModelEvent | null {
  if (!isObject(value)) return null;
  const inputDetails = isObject(value.input_tokens_details) ? value.input_tokens_details : {};
  const outputDetails = isObject(value.output_tokens_details) ? value.output_tokens_details : {};
  return {
    kind: 'usage',
    input: num(value.input_tokens),
    cachedInput: num(inputDetails.cached_tokens),
    output: num(value.output_tokens),
    reasoning: num(outputDetails.reasoning_tokens),
  };
}

export class OpenAIResponsesAdapter implements ModelAdapter {
  readonly kind = 'openai-responses' as const;
  constructor(private readonly options: OpenAIResponsesOptions) {}

  async *stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const key = await requireKey(this.options.getKey);
    const caps = (this.options.capabilities ?? ((model) => capabilityFor(this.kind, model)))(req.model);
    const names = new ToolNames(req.tools);
    const body = JSON.stringify(buildResponsesBody(req, caps, names));
    const url = `${(this.options.baseUrl ?? OPENAI_BASE_URL).replace(/\/+$/, '')}/responses`;
    const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'text/event-stream' };
    const stream = await post(this.options, url, headers, body, signal, key, readOpenAIError);
    yield* guarded(parseResponsesStream(stream, names), signal, key);
  }
}

/** Reads an OpenAI-style error body: `{ error: { code, type, message } }`. Shared with `openai-chat`. */
export function readOpenAIError(_status: number, body: unknown): ErrorInfo {
  const error = isObject(body) && isObject(body.error) ? body.error : {};
  const code = typeof error.code === 'string' ? error.code : typeof error.type === 'string' ? error.type : undefined;
  return {
    code,
    message: typeof error.message === 'string' ? error.message : undefined,
    retryable: code === 'insufficient_quota' ? false : undefined,
  };
}
