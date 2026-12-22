/**
 * The `openai-chat` adapter (design_agent §4.3.3): OpenAI-compatible Chat
 * Completions, for Kimi, DeepSeek, Qwen, GLM, OpenRouter and local servers.
 * Layers as `system` messages (merged into one unless the model is known to
 * take several), `tool_calls` / `tool` messages, `reasoning_content` sent
 * back only where the model's record says so. Checked against fixtures only
 * (§4.3.2).
 */
import type { Clock } from '../foundation/clock';
import { capabilityFor } from './capabilities';
import { ModelError } from './errors';
import { guarded, isObject, num, parseEvent, post, requireKey, type Wire } from './http';
import { readOpenAIError } from './openaiResponses';
import { redact } from './redact';
import { closed, effortFor, replayable, strictSchema, ToolNames, messageParts, toolOutputText } from './shared';
import { parseSse, type Transport } from './transport';
import type { Capability, ModelAdapter, ModelEvent, ModelRequest, StopReason } from './types';

export interface OpenAIChatOptions {
  /** No default: every OpenAI-compatible provider has its own. */
  baseUrl: string;
  getKey: () => Promise<string | null>;
  transport: Transport;
  clock: Clock;
  capabilities?: (model: string) => Capability;
}

type Message = Wire & { role: 'system' | 'user' | 'assistant' | 'tool' };

/** Builds the request body. Exported for the conformance fixtures. */
export function buildChatBody(req: ModelRequest, caps: Capability, names = new ToolNames(req.tools)): Wire {
  const layers = [req.layers.constitution, req.layers.persona, req.layers.manual, req.layers.known].filter(Boolean);
  const messages: Message[] = (caps.singleSystem ? [layers.join('\n\n')] : layers).map((content) => ({ role: 'system', content }));
  let reasoning: string | undefined;
  let images: string[] = [];
  const assistant = (): Message => {
    const last = messages.at(-1);
    if (last?.role === 'assistant' && !reasoning) return last;
    const created: Message = { role: 'assistant', content: null };
    if (reasoning) created.reasoning_content = reasoning;
    reasoning = undefined;
    messages.push(created);
    return created;
  };
  const flushImages = () => {
    if (!images.length) return;
    messages.push({ role: 'user', content: images.map((url) => ({ type: 'image_url', image_url: { url } })) });
    images = [];
  };
  for (const item of replayable(req.history, 'openai-chat', req.model, caps)) {
    if (item.type !== 'tool-output') flushImages();
    switch (item.type) {
      case 'message':
        if (!item.text && !item.pictures?.length) break;
        if (item.role === 'user') {
          const parts = messageParts(item, caps.imageInput);
          messages.push({ role: 'user', content: parts.length === 1 && 'text' in parts[0] ? parts[0].text
            : parts.map((p) => ('url' in p ? { type: 'image_url', image_url: { url: p.url } } : { type: 'text', text: p.text })) });
        }
        else {
          const last = messages.at(-1);
          const target = last?.role === 'assistant' && !last.tool_calls && !reasoning ? last : assistant();
          target.content = typeof target.content === 'string' ? `${target.content}\n\n${item.text}` : item.text;
        }
        break;
      case 'summary':
        if (item.text) messages.push({ role: 'user', content: item.text });
        break;
      case 'reasoning':
        if (isObject(item.opaque) && typeof item.opaque.reasoning_content === 'string') reasoning = item.opaque.reasoning_content;
        break;
      case 'tool-call': {
        const target = assistant();
        const calls = (target.tool_calls as Wire[] | undefined) ?? [];
        calls.push({ id: item.call, type: 'function', function: { name: names.wire(item.name), arguments: item.args } });
        target.tool_calls = calls;
        break;
      }
      case 'tool-output':
        messages.push({ role: 'tool', tool_call_id: item.call, content: toolOutputText(item, caps.imageInput) });
        if (caps.imageInput && item.picture?.url) images.push(item.picture.url);
        break;
    }
  }
  flushImages();

  const body: Wire = {
    model: req.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: req.maxOutputTokens,
  };
  if (req.tools.length) {
    body.tools = req.tools.map((tool) => {
      const strict = caps.strictTools && closed(tool.parameters);
      return {
        type: 'function',
        function: {
          name: names.wire(tool.name),
          description: tool.description,
          parameters: strict ? strictSchema(tool.parameters) : tool.parameters,
          ...(strict ? { strict: true } : {}),
        },
      };
    });
    body.tool_choice = req.toolChoice;
    if (caps.parallelFlag) body.parallel_tool_calls = false;
  }
  const effort = effortFor(req.effort, caps);
  if (effort) body.reasoning_effort = effort;
  return body;
}

/** Parses a Chat Completions stream into `ModelEvent`s. Exported for the conformance fixtures. */
export async function* parseChatStream(chunks: AsyncIterable<string>, names: ToolNames, newId: () => string): AsyncIterable<ModelEvent> {
  let text = '';
  let thoughts = '';
  let finish: string | undefined;
  let usage: Wire | undefined;
  let done = false;
  const calls = new Map<number, { id: string; name: string; args: string }>();
  for await (const sse of parseSse(chunks)) {
    if (sse.data === '[DONE]') {
      done = true;
      break;
    }
    const chunk = parseEvent(sse.data);
    if (isObject(chunk.error)) throw streamError(chunk.error);
    if (isObject(chunk.usage)) usage = chunk.usage;
    const choice = Array.isArray(chunk.choices) && isObject(chunk.choices[0]) ? chunk.choices[0] : {};
    const delta = isObject(choice.delta) ? choice.delta : {};
    if (typeof delta.content === 'string' && delta.content) {
      text += delta.content;
      yield { kind: 'text-delta', text: delta.content };
    }
    // DeepSeek, Kimi and Qwen say `reasoning_content`; OpenRouter and vLLM say `reasoning`.
    const thought = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : '';
    thoughts += thought;
    for (const raw of Array.isArray(delta.tool_calls) ? delta.tool_calls.filter(isObject) : []) {
      const index = num(raw.index);
      const fn = isObject(raw.function) ? raw.function : {};
      const call = calls.get(index) ?? { id: '', name: '', args: '' };
      if (typeof raw.id === 'string' && raw.id) call.id = raw.id;
      if (typeof fn.name === 'string') call.name += fn.name;
      if (typeof fn.arguments === 'string') call.args += fn.arguments;
      calls.set(index, call);
    }
    if (typeof choice.finish_reason === 'string' && choice.finish_reason) finish = choice.finish_reason;
  }
  // Some servers end without `[DONE]`; a finish reason is enough.
  if (!done && !finish) throw new ModelError('network', 'Stream closed before the response finished');
  if (thoughts) yield { kind: 'reasoning', opaque: { reasoning_content: thoughts } };
  if (text) yield { kind: 'message', text };
  for (const index of [...calls.keys()].sort((a, b) => a - b)) {
    const call = calls.get(index)!;
    yield { kind: 'tool-call', call: call.id || newId(), name: names.name(call.name), args: call.args || '{}' };
  }
  const u = usage ?? {};
  const promptDetails = isObject(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
  const outputDetails = isObject(u.completion_tokens_details) ? u.completion_tokens_details : {};
  yield {
    kind: 'usage',
    input: num(u.prompt_tokens),
    // DeepSeek reports cache hits on its own field.
    cachedInput: num(promptDetails.cached_tokens) || num(u.prompt_cache_hit_tokens),
    output: num(u.completion_tokens),
    reasoning: num(outputDetails.reasoning_tokens),
  };
  let stop: StopReason = calls.size ? 'tool-calls' : 'end';
  if (finish === 'length') stop = 'max-tokens';
  else if (finish === 'content_filter') stop = 'refused';
  yield { kind: 'done', stop };
}

function streamError(error: Wire): ModelError {
  const info = readOpenAIError(0, { error });
  const kind = info.code === 'context_length_exceeded' ? 'context-too-long' : info.code === 'insufficient_quota' ? 'rate-limit' : 'overloaded';
  return new ModelError(kind, redact(info.message ?? 'Response failed'), { retryable: info.retryable });
}

export class OpenAIChatAdapter implements ModelAdapter {
  readonly kind = 'openai-chat' as const;
  private calls = 0;
  constructor(private readonly options: OpenAIChatOptions) {}

  async *stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const key = await requireKey(this.options.getKey);
    if (!this.options.baseUrl) throw new ModelError('bad-request', 'No base URL is set for this profile');
    const caps = (this.options.capabilities ?? ((model) => capabilityFor(this.kind, model)))(req.model);
    const names = new ToolNames(req.tools);
    const body = JSON.stringify(buildChatBody(req, caps, names));
    const url = `${this.options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'text/event-stream' };
    const stream = await post(this.options, url, headers, body, signal, key, readOpenAIError);
    const stamp = this.options.clock.now().toString(36);
    yield* guarded(parseChatStream(stream, names, () => `call_${stamp}_${this.calls++}`), signal, key);
  }
}
