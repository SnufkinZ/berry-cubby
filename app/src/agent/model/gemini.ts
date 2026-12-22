/**
 * The `gemini` adapter (design_agent §4.3.3), over `streamGenerateContent`:
 * all four layers in `systemInstruction`, tool calls as `functionCall` /
 * `functionResponse` parts, thought signatures passed back on the parts
 * they came with, implicit caching only. Checked against fixtures only
 * (§4.3.2).
 *
 * A thought signature reaches the history as a reasoning item placed just
 * before the call or message it belongs to; building a request puts it
 * back on that part.
 */
import type { Clock } from '../foundation/clock';
import { capabilityFor } from './capabilities';
import { ModelError, type ModelErrorKind } from './errors';
import { dataUrl, guarded, isObject, num, parseEvent, post, requireKey, type ErrorInfo, type Wire } from './http';
import { redact } from './redact';
import { effortFor, replayable, ToolNames, messageParts, toolOutputText } from './shared';
import { parseSse, type Transport } from './transport';
import type { Capability, Effort, ModelAdapter, ModelEvent, ModelRequest, StopReason } from './types';

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/** Call ids this adapter made up, for calls Gemini gave none; they are not sent back. */
const LOCAL_ID = 'gc_';

export interface GeminiOptions {
  baseUrl?: string;
  getKey: () => Promise<string | null>;
  transport: Transport;
  clock: Clock;
  capabilities?: (model: string) => Capability;
}

/** Gemini 2.5 takes a token budget instead of a level. */
const BUDGET: Record<Effort, number> = { low: 1024, medium: 8192, high: 24576 };

/** Builds the request body. Exported for the conformance fixtures. */
export function buildGeminiBody(req: ModelRequest, caps: Capability, names = new ToolNames(req.tools)): Wire {
  const { constitution, persona, manual, known } = req.layers;
  const contents: { role: 'user' | 'model'; parts: Wire[] }[] = [];
  const callNames = new Map<string, string>();
  let signature: string | undefined;
  const push = (role: 'user' | 'model', part: Wire) => {
    if (role === 'model' && signature) {
      part.thoughtSignature = signature;
      signature = undefined;
    }
    const last = contents.at(-1);
    if (last?.role === role) last.parts.push(part);
    else contents.push({ role, parts: [part] });
  };
  for (const item of replayable(req.history, 'gemini', req.model, caps)) {
    switch (item.type) {
      case 'message':
        for (const p of messageParts(item, caps.imageInput)) {
          const image = 'url' in p ? dataUrl(p.url) : null;
          if (image) push('user', { inlineData: { mimeType: image.mediaType, data: image.data } });
          else if ('text' in p) push(item.role === 'user' ? 'user' : 'model', { text: p.text });
        }
        break;
      case 'summary':
        if (item.text) push('user', { text: item.text });
        break;
      case 'reasoning':
        if (isObject(item.opaque) && typeof item.opaque.thoughtSignature === 'string') signature = item.opaque.thoughtSignature;
        break;
      case 'tool-call': {
        const name = names.wire(item.name);
        callNames.set(item.call, name);
        push('model', { functionCall: { name, args: parseArgs(item.args), ...idOf(item.call) } });
        break;
      }
      case 'tool-output': {
        const text = toolOutputText(item, caps.imageInput);
        const name = callNames.get(item.call) ?? '';
        push('user', { functionResponse: { name, response: item.ok ? { output: text } : { error: text.replace(/^Error: /, '') }, ...idOf(item.call) } });
        const image = caps.imageInput && item.picture?.url ? dataUrl(item.picture.url) : null;
        if (image) push('user', { inlineData: { mimeType: image.mediaType, data: image.data } });
        break;
      }
    }
    // A signature belongs to the model part right after it; any other item ends that chance.
    if (item.type !== 'reasoning') signature = undefined;
  }

  const generationConfig: Wire = { maxOutputTokens: req.maxOutputTokens };
  const effort = effortFor(req.effort, caps);
  if (effort) {
    generationConfig.thinkingConfig = /^(models\/)?gemini-2\.5/.test(req.model)
      ? { thinkingBudget: BUDGET[effort], includeThoughts: true }
      : { thinkingLevel: effort, includeThoughts: true };
  }
  const body: Wire = {
    systemInstruction: { parts: [constitution, persona, manual, known].filter(Boolean).map((text) => ({ text })) },
    contents,
    generationConfig,
  };
  if (req.tools.length) {
    body.tools = [
      {
        functionDeclarations: req.tools.map((tool) => ({
          name: names.wire(tool.name),
          description: tool.description,
          parametersJsonSchema: tool.parameters,
        })),
      },
    ];
    body.toolConfig = { functionCallingConfig: { mode: req.toolChoice === 'none' ? 'NONE' : 'AUTO' } };
  }
  return body;
}

const idOf = (call: string) => (call.startsWith(LOCAL_ID) ? {} : { id: call });

function parseArgs(args: string): unknown {
  try {
    const value = JSON.parse(args);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

const REFUSED = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY', 'LANGUAGE']);

/** Parses a `streamGenerateContent?alt=sse` stream into `ModelEvent`s. Exported for the conformance fixtures. */
export async function* parseGeminiStream(chunks: AsyncIterable<string>, names: ToolNames, newId: () => string): AsyncIterable<ModelEvent> {
  let text = '';
  let textSignature: string | undefined;
  let thoughts = '';
  let finish: string | undefined;
  let blocked = false;
  let sawCall = false;
  let usage: Wire = {};
  const reasoning = (signature?: string): ModelEvent | null => {
    const summary = thoughts;
    thoughts = '';
    if (!signature && !summary) return null;
    const opaque = signature ? { thoughtSignature: signature } : {};
    return summary ? { kind: 'reasoning', opaque, summary } : { kind: 'reasoning', opaque };
  };
  function* flushText(): Iterable<ModelEvent> {
    // Thoughts with nothing to say yet stay for the call that follows.
    if (!text && !textSignature) return;
    const before = reasoning(textSignature);
    if (before) yield before;
    if (text) yield { kind: 'message', text };
    text = '';
    textSignature = undefined;
  }

  for await (const sse of parseSse(chunks)) {
    const chunk = parseEvent(sse.data);
    if (isObject(chunk.error)) throw streamError(chunk.error);
    if (isObject(chunk.usageMetadata)) usage = chunk.usageMetadata;
    const feedback = isObject(chunk.promptFeedback) ? chunk.promptFeedback : {};
    if (typeof feedback.blockReason === 'string') blocked = true;
    const candidate = Array.isArray(chunk.candidates) && isObject(chunk.candidates[0]) ? chunk.candidates[0] : {};
    const content = isObject(candidate.content) ? candidate.content : {};
    const parts = Array.isArray(content.parts) ? content.parts.filter(isObject) : [];
    for (const part of parts) {
      const signature = typeof part.thoughtSignature === 'string' ? part.thoughtSignature : undefined;
      if (part.thought === true) {
        if (typeof part.text === 'string') thoughts += part.text;
        if (signature) textSignature = signature;
      } else if (isObject(part.functionCall)) {
        yield* flushText();
        const before = reasoning(signature);
        if (before) yield before;
        const call = part.functionCall;
        sawCall = true;
        yield {
          kind: 'tool-call',
          call: typeof call.id === 'string' && call.id ? call.id : newId(),
          name: names.name(String(call.name ?? '')),
          args: JSON.stringify(isObject(call.args) ? call.args : {}),
        };
      } else if (typeof part.text === 'string') {
        if (part.text) {
          text += part.text;
          yield { kind: 'text-delta', text: part.text };
        }
        if (signature) textSignature = signature;
      }
    }
    if (typeof candidate.finishReason === 'string') finish = candidate.finishReason;
  }
  if (!finish && !blocked) throw new ModelError('network', 'Stream closed before a finish reason');
  if (finish === 'MALFORMED_FUNCTION_CALL') throw new ModelError('overloaded', 'The model wrote a malformed function call');
  yield* flushText();
  const thoughtTokens = num(usage.thoughtsTokenCount);
  yield {
    kind: 'usage',
    input: num(usage.promptTokenCount),
    cachedInput: num(usage.cachedContentTokenCount),
    output: num(usage.candidatesTokenCount) + thoughtTokens,
    reasoning: thoughtTokens,
  };
  let stop: StopReason = sawCall ? 'tool-calls' : 'end';
  if (blocked || (finish && REFUSED.has(finish))) stop = 'refused';
  else if (finish === 'MAX_TOKENS') stop = 'max-tokens';
  yield { kind: 'done', stop };
}

const TOO_LONG = /exceeds the maximum number of tokens|input token count|context length/i;

function kindOf(status: string | undefined, message: string): ModelErrorKind | undefined {
  if (/api key not valid|API_KEY_INVALID|api key expired/i.test(message)) return 'auth';
  if (TOO_LONG.test(message)) return 'context-too-long';
  switch (status) {
    case 'UNAUTHENTICATED':
    case 'PERMISSION_DENIED':
      return 'auth';
    case 'RESOURCE_EXHAUSTED':
      return 'rate-limit';
    case 'UNAVAILABLE':
    case 'INTERNAL':
    case 'DEADLINE_EXCEEDED':
      return 'overloaded';
    case 'INVALID_ARGUMENT':
    case 'FAILED_PRECONDITION':
    case 'NOT_FOUND':
      return 'bad-request';
    default:
      return undefined;
  }
}

function streamError(error: Wire): ModelError {
  const message = redact(typeof error.message === 'string' ? error.message : 'Response failed');
  return new ModelError(kindOf(typeof error.status === 'string' ? error.status : undefined, message) ?? 'overloaded', message);
}

/** Reads `{ error: { code, message, status } }`. */
export function readGeminiError(_status: number, body: unknown): ErrorInfo {
  const parsed = Array.isArray(body) ? body[0] : body;
  const error = isObject(parsed) && isObject(parsed.error) ? parsed.error : {};
  const status = typeof error.status === 'string' ? error.status : undefined;
  const message = typeof error.message === 'string' ? error.message : undefined;
  return { code: status, message, kind: kindOf(status, message ?? '') };
}

export class GeminiAdapter implements ModelAdapter {
  readonly kind = 'gemini' as const;
  private calls = 0;
  constructor(private readonly options: GeminiOptions) {}

  async *stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const key = await requireKey(this.options.getKey);
    const caps = (this.options.capabilities ?? ((model) => capabilityFor(this.kind, model)))(req.model);
    const names = new ToolNames(req.tools);
    const body = JSON.stringify(buildGeminiBody(req, caps, names));
    const model = encodeURIComponent(req.model.replace(/^models\//, ''));
    const url = `${(this.options.baseUrl ?? GEMINI_BASE_URL).replace(/\/+$/, '')}/models/${model}:streamGenerateContent?alt=sse`;
    const headers = { 'x-goog-api-key': key, 'content-type': 'application/json', accept: 'text/event-stream' };
    const stream = await post(this.options, url, headers, body, signal, key, readGeminiError);
    const stamp = this.options.clock.now().toString(36);
    yield* guarded(parseGeminiStream(stream, names, () => `${LOCAL_ID}${stamp}_${this.calls++}`), signal, key);
  }
}
