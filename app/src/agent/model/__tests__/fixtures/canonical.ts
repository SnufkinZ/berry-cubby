/**
 * The canonical conversation every adapter's conformance test maps
 * (design_agent §4.3.4): text, tool calls, a tool failure, reasoning
 * (one replayable, one from another model) and a compaction summary.
 */
import type { AdapterKind, Item, Meta, ModelRequest, ToolSpec } from '../../types';

const meta = (turn: string, source: Meta['source']): Meta => ({ turn, at: '2026-11-28T09:00:00.000Z', source });

export const tools: ToolSpec[] = [
  {
    name: 'room.view',
    description: 'Look at a room.',
    parameters: {
      type: 'object',
      properties: {
        room: { type: 'string' },
        page: { type: 'string' },
        parts: { type: 'array', items: { type: 'string', enum: ['units', 'map', 'relations', 'data', 'blocks', 'history'] } },
      },
      required: ['room', 'parts'],
      additionalProperties: false,
    },
  },
  {
    name: 'memory.write',
    description: 'Write a note.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
        mode: { type: 'string', enum: ['replace', 'append'] },
      },
      required: ['path', 'content', 'mode'],
      additionalProperties: false,
    },
  },
];

export const history: Item[] = [
  { type: 'summary', text: 'Earlier, as I remember it: we set up the planner together.', meta: meta('t0', 'system') },
  { type: 'message', role: 'user', text: 'Can you look at my planner?', meta: meta('t1', 'user') },
  {
    type: 'reasoning',
    adapter: 'openai-responses',
    model: 'gpt-6.1-terra',
    opaque: { type: 'reasoning', summary: [], encrypted_content: 'enc-from-terra' },
    meta: meta('t1', 'her'),
  },
  {
    type: 'reasoning',
    adapter: 'openai-responses',
    model: 'gpt-6.2-sol',
    opaque: { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Look first.' }], encrypted_content: 'enc-from-sol' },
    summary: 'Look first.',
    meta: meta('t1', 'her'),
  },
  { type: 'tool-call', call: 'call_1', name: 'room.view', args: '{"room":"planner","parts":["units"]}', meta: meta('t1', 'her') },
  { type: 'tool-output', call: 'call_1', ok: true, output: 'version 7\nunits: today, week', meta: meta('t1', 'tool') },
  { type: 'tool-call', call: 'call_2', name: 'memory.write', args: '{"path":"../x","content":"hi","mode":"append"}', meta: meta('t1', 'her') },
  { type: 'tool-output', call: 'call_2', ok: false, output: 'path must stay inside notebook/', meta: meta('t1', 'tool') },
  { type: 'message', role: 'assistant', text: 'It has a today list and a week view.', meta: meta('t1', 'her') },
  { type: 'message', role: 'user', text: 'Thanks!', meta: meta('t2', 'user') },
];

export const request: ModelRequest = {
  model: 'gpt-6.2-sol',
  layers: {
    constitution: 'You are her. The constitution.',
    persona: 'You are Juni.',
    manual: 'Manual index.',
    known: 'What I know about you.',
  },
  history,
  tools,
  toolChoice: 'auto',
  effort: 'low',
  cacheKey: 'profile-openai',
  maxOutputTokens: 4096,
};

/**
 * The canonical conversation for another adapter: the two reasoning items
 * become that adapter's, one from another model (left out of requests) and
 * one from `model` (replayed).
 */
export function canonicalFor(adapter: AdapterKind, model: string, own: unknown, other: unknown): ModelRequest {
  let seen = 0;
  return {
    ...request,
    model,
    cacheKey: `profile-${adapter}`,
    history: history.map((item) => {
      if (item.type !== 'reasoning') return item;
      return seen++ === 0
        ? { ...item, adapter, model: 'some-other-model', opaque: other }
        : { ...item, adapter, model, opaque: own };
    }),
  };
}
