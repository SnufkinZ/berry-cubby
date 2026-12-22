/**
 * The provider-neutral model interface (design_agent §4.2, §4.3.1). The
 * runner, context, tools, compaction and memory use only these types; no
 * provider field leaks past an adapter.
 */

export type AdapterKind = 'openai-responses' | 'anthropic-messages' | 'gemini' | 'openai-chat';

export type Effort = 'low' | 'medium' | 'high';

/** Tool names are dotted (`room.view`); adapters map them to wire-safe names. */
export type ToolName = string;

export interface Meta {
  turn: string;
  /** ISO 8601 instant. */
  at: string;
  source: 'user' | 'her' | 'tool' | 'system';
  /** Id of the perception a user item came from. */
  perception?: string;
  /** Her `say` id, on her message items (design_agent §4.7). */
  message?: string;
  /** Ids of the bubbles in the text, where they are not simply the message's first, second and so on. */
  bubbles?: string[];
}

/** A picture in a tool output or from the user. `url` (a data URL) lives only in memory; the log keeps the rest (design_agent §4.3.4). */
export interface Picture {
  /** Of one the user sent. */
  id?: string;
  /** What she wrote down about it. */
  note?: string;
  url?: string;
  w: number;
  h: number;
}

export type Item =
  | { type: 'message'; role: 'user' | 'assistant'; text: string; /** What the user sent with it. */ pictures?: Picture[]; meta: Meta }
  | { type: 'tool-call'; call: string; name: ToolName; args: string; meta: Meta }
  | { type: 'tool-output'; call: string; ok: boolean; output: string; picture?: Picture; meta: Meta }
  | {
      type: 'reasoning';
      adapter: AdapterKind;
      model: string;
      /** The provider's reasoning payload, replayed unchanged. */
      opaque: unknown;
      summary?: string;
      meta: Meta;
    }
  | { type: 'summary'; text: string; meta: Meta };

/** A JSON Schema object, in the subset `validate` understands (schema.ts). */
export type JsonSchema = Record<string, unknown>;

export interface ToolSpec {
  name: ToolName;
  description: string;
  parameters: JsonSchema;
}

export interface ModelRequest {
  model: string;
  /** design_agent §4.4, slowest first. */
  layers: { constitution: string; persona: string; manual: string; known: string };
  /** Ends with the new user item. */
  history: Item[];
  tools: ToolSpec[];
  toolChoice: 'auto' | 'none';
  effort: Effort;
  /** Stable per profile. */
  cacheKey: string;
  maxOutputTokens: number;
}

export type StopReason = 'end' | 'tool-calls' | 'max-tokens' | 'refused';

export type ModelEvent =
  | { kind: 'text-delta'; text: string }
  | { kind: 'message'; text: string }
  | { kind: 'tool-call'; call: string; name: ToolName; args: string }
  | { kind: 'reasoning'; opaque: unknown; summary?: string }
  | { kind: 'usage'; input: number; cachedInput: number; output: number; reasoning: number }
  | { kind: 'done'; stop: StopReason };

export interface ModelAdapter {
  readonly kind: AdapterKind;
  /** Throws `ModelError` (errors.ts) on failure. */
  stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
}

/** Per-model capabilities (design_agent §4.3.3). */
export interface Capability {
  /** Effort levels the model accepts, lowest first; `null` means none are sent. */
  effort: Effort[] | null;
  reasoningReplay: boolean;
  strictTools: boolean;
  parallelFlag: boolean;
  imageInput: boolean;
  contextWindow: number;
  /** `openai-chat` only: the model takes one system message, so the layers are merged into it. */
  singleSystem?: boolean;
}
