/**
 * The `anthropic-messages` adapter (design_agent §4.3.3): layers as system
 * blocks, tool calls as `tool_use` / `tool_result` blocks with same-role
 * turns merged, thinking blocks passed back unchanged, cache breakpoints
 * after layer 4 and on the last history item. Checked against fixtures
 * only (§4.3.2).
 */
import type { Clock } from '../foundation/clock';
import { capabilityFor } from './capabilities';
import { ModelError, type ModelErrorKind } from './errors';
import { dataUrl, guarded, isObject, num, parseEvent, post, requireKey, type ErrorInfo, type Wire } from './http';
import { redact } from './redact';
import { closed, effortFor, replayable, strictSchema, ToolNames, messageParts, toolOutputText } from './shared';
import { parseSse, type Transport } from './transport';
import type { Capability, Item, ModelAdapter, ModelEvent, ModelRequest, StopReason } from './types';

export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1';
const API_VERSION = '2023-06-01';

export interface AnthropicMessagesOptions {
  baseUrl?: string;
  getKey: () => Promise<string | null>;
  transport: Transport;
  clock: Clock;
  capabilities?: (model: string) => Capability;
}

const CACHE = { type: 'ephemeral' } as const;

/** Builds the request body. Exported for the conformance fixtures. */
export function buildMessagesBody(req: ModelRequest, caps: Capability, names = new ToolNames(req.tools)): Wire {
  const { constitution, persona, manual, known } = req.layers;
  const system: Wire[] = [constitution, persona, manual, known].filter(Boolean).map((text) => ({ type: 'text', text }));
  if (system.length) system[system.length - 1].cache_control = CACHE;

  const messages: { role: 'user' | 'assistant'; content: Wire[] }[] = [];
  for (const item of replayable(req.history, 'anthropic-messages', req.model, caps)) {
    const blocks = item.type === 'message' ? messageBlocks(item, caps.imageInput) : [itemToBlock(item, names, caps.imageInput)].filter((b) => b !== null);
    if (!blocks.length) continue;
    const role = roleOf(item);
    const last = messages.at(-1);
    if (last?.role === role) last.content.push(...blocks);
    else messages.push({ role, content: blocks });
  }
  const tail = messages.at(-1)?.content.at(-1);
  if (tail) tail.cache_control = CACHE;

  const body: Wire = { model: req.model, max_tokens: req.maxOutputTokens, stream: true, system, messages };
  if (req.tools.length) {
    body.tools = req.tools.map((tool) => {
      const strict = caps.strictTools && closed(tool.parameters);
      return {
        name: names.wire(tool.name),
        description: tool.description,
        input_schema: strict ? strictSchema(tool.parameters) : tool.parameters,
        ...(strict ? { strict: true } : {}),
      };
    });
    body.tool_choice =
      req.toolChoice === 'none' ? { type: 'none' } : { type: 'auto', ...(caps.parallelFlag ? { disable_parallel_tool_use: true } : {}) };
  }
  const effort = effortFor(req.effort, caps);
  if (effort) {
    body.thinking = { type: 'adaptive', display: 'summarized' };
    body.output_config = { effort };
  }
  return body;
}

function roleOf(item: Item): 'user' | 'assistant' {
  switch (item.type) {
    case 'message':
      return item.role;
    case 'tool-call':
    case 'reasoning':
      return 'assistant';
    default:
      return 'user';
  }
}

function messageBlocks(item: Extract<Item, { type: 'message' }>, images: boolean): Wire[] {
  return messageParts(item, images).flatMap((p): Wire[] => {
    if ('text' in p) return [{ type: 'text', text: p.text }];
    const image = dataUrl(p.url);
    return image ? [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }] : [];
  });
}

function itemToBlock(item: Exclude<Item, { type: 'message' }>, names: ToolNames, images: boolean): Wire | null {
  switch (item.type) {
    case 'summary':
      return item.text ? { type: 'text', text: item.text } : null;
    case 'tool-call':
      return { type: 'tool_use', id: item.call, name: names.wire(item.name), input: parseArgs(item.args) };
    case 'tool-output': {
      const text = toolOutputText(item, images);
      const image = images && item.picture?.url ? dataUrl(item.picture.url) : null;
      const content = image
        ? [{ type: 'text', text }, { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }]
        : text;
      return { type: 'tool_result', tool_use_id: item.call, content, ...(item.ok ? {} : { is_error: true }) };
    }
    case 'reasoning':
      return isObject(item.opaque) ? item.opaque : null;
  }
}

function parseArgs(args: string): unknown {
  try {
    const value = JSON.parse(args);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; json: string }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'other'; raw: Wire };

/** Parses a Messages event stream into `ModelEvent`s. Exported for the conformance fixtures. */
export async function* parseMessagesStream(chunks: AsyncIterable<string>, names: ToolNames): AsyncIterable<ModelEvent> {
  const blocks = new Map<number, Block>();
  const usage = { input: 0, cachedInput: 0, output: 0 };
  let stopReason: string | undefined;
  let sawCall = false;
  for await (const sse of parseSse(chunks)) {
    const event = parseEvent(sse.data);
    switch (event.type) {
      case 'message_start': {
        const message = isObject(event.message) ? event.message : {};
        readUsage(message.usage, usage);
        break;
      }
      case 'content_block_start': {
        const block = isObject(event.content_block) ? event.content_block : {};
        const index = num(event.index);
        if (block.type === 'text') blocks.set(index, { type: 'text', text: typeof block.text === 'string' ? block.text : '' });
        else if (block.type === 'tool_use') blocks.set(index, { type: 'tool_use', id: String(block.id ?? ''), name: String(block.name ?? ''), json: '' });
        else if (block.type === 'thinking') {
          blocks.set(index, { type: 'thinking', thinking: typeof block.thinking === 'string' ? block.thinking : '', signature: typeof block.signature === 'string' ? block.signature : '' });
        } else blocks.set(index, { type: 'other', raw: block });
        break;
      }
      case 'content_block_delta': {
        const block = blocks.get(num(event.index));
        const delta = isObject(event.delta) ? event.delta : {};
        if (!block) break;
        if (block.type === 'text' && delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
          block.text += delta.text;
          yield { kind: 'text-delta', text: delta.text };
        } else if (block.type === 'tool_use' && delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          block.json += delta.partial_json;
        } else if (block.type === 'thinking' && delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
          block.thinking += delta.thinking;
        } else if (block.type === 'thinking' && delta.type === 'signature_delta' && typeof delta.signature === 'string') {
          block.signature += delta.signature;
        }
        break;
      }
      case 'content_block_stop': {
        const index = num(event.index);
        const block = blocks.get(index);
        blocks.delete(index);
        if (!block) break;
        if (block.type === 'text') {
          if (block.text) yield { kind: 'message', text: block.text };
        } else if (block.type === 'tool_use') {
          sawCall = true;
          yield { kind: 'tool-call', call: block.id, name: names.name(block.name), args: block.json || '{}' };
        } else if (block.type === 'thinking') {
          const opaque = { type: 'thinking', thinking: block.thinking, signature: block.signature };
          yield block.thinking ? { kind: 'reasoning', opaque, summary: block.thinking } : { kind: 'reasoning', opaque };
        } else if (block.raw.type === 'redacted_thinking') {
          yield { kind: 'reasoning', opaque: block.raw };
        }
        break;
      }
      case 'message_delta': {
        const delta = isObject(event.delta) ? event.delta : {};
        if (typeof delta.stop_reason === 'string') stopReason = delta.stop_reason;
        readUsage(event.usage, usage);
        break;
      }
      case 'message_stop':
        yield { kind: 'usage', ...usage, reasoning: 0 };
        yield { kind: 'done', stop: stopOf(stopReason, sawCall) };
        return;
      case 'error':
        throw streamError(isObject(event.error) ? event.error : {});
    }
  }
  throw new ModelError('network', 'Stream closed before message_stop');
}

/** Counts are cumulative in Anthropic's events; the latest value wins. Input includes cache reads and writes. */
function readUsage(value: unknown, into: { input: number; cachedInput: number; output: number }) {
  if (!isObject(value)) return;
  if ('input_tokens' in value || 'cache_read_input_tokens' in value) {
    into.cachedInput = num(value.cache_read_input_tokens);
    into.input = num(value.input_tokens) + into.cachedInput + num(value.cache_creation_input_tokens);
  }
  if ('output_tokens' in value) into.output = num(value.output_tokens);
}

function stopOf(reason: string | undefined, sawCall: boolean): StopReason {
  switch (reason) {
    case 'tool_use':
      return 'tool-calls';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'max-tokens';
    case 'refusal':
      return 'refused';
    default:
      return sawCall ? 'tool-calls' : 'end';
  }
}

const TOO_LONG = /prompt is too long|context window|too many tokens/i;

function kindOfType(type: string | undefined, message: string): ModelErrorKind | undefined {
  switch (type) {
    case 'authentication_error':
    case 'permission_error':
      return 'auth';
    case 'rate_limit_error':
      return 'rate-limit';
    case 'overloaded_error':
    case 'api_error':
      return 'overloaded';
    case 'request_too_large':
      return 'context-too-long';
    case 'invalid_request_error':
      return TOO_LONG.test(message) ? 'context-too-long' : 'bad-request';
    default:
      return undefined;
  }
}

function streamError(error: Wire): ModelError {
  const message = redact(typeof error.message === 'string' ? error.message : 'Response failed');
  const type = typeof error.type === 'string' ? error.type : undefined;
  return new ModelError(kindOfType(type, message) ?? 'overloaded', message);
}

/** Reads `{ type: 'error', error: { type, message } }`. */
export function readAnthropicError(_status: number, body: unknown): ErrorInfo {
  const error = isObject(body) && isObject(body.error) ? body.error : {};
  const code = typeof error.type === 'string' ? error.type : undefined;
  const message = typeof error.message === 'string' ? error.message : undefined;
  return { code, message, kind: kindOfType(code, message ?? '') };
}

export class AnthropicMessagesAdapter implements ModelAdapter {
  readonly kind = 'anthropic-messages' as const;
  constructor(private readonly options: AnthropicMessagesOptions) {}

  async *stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const key = await requireKey(this.options.getKey);
    const caps = (this.options.capabilities ?? ((model) => capabilityFor(this.kind, model)))(req.model);
    const names = new ToolNames(req.tools);
    const body = JSON.stringify(buildMessagesBody(req, caps, names));
    const url = `${(this.options.baseUrl ?? ANTHROPIC_BASE_URL).replace(/\/+$/, '')}/messages`;
    const headers = {
      'x-api-key': key,
      'anthropic-version': API_VERSION,
      // The user's own key, called from their own device (design_agent §5.7); without it a browser is refused.
      'anthropic-dangerous-direct-browser-access': 'true',
      'content-type': 'application/json',
      accept: 'text/event-stream',
    };
    const stream = await post(this.options, url, headers, body, signal, key, readAnthropicError);
    yield* guarded(parseMessagesStream(stream, names), signal, key);
  }
}
