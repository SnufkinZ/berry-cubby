/**
 * The connection test behind the settings button, and the W1 live check
 * (plan_agent W1): one streamed request with a tool, the tool's output,
 * then a text reply. It proves the key, the model id, streaming, tool
 * calls and reasoning replay end to end.
 */
import type { Clock } from '../foundation/clock';
import { ModelError, type ModelErrorKind } from './errors';
import { parseArgs } from './schema';
import type { Item, ModelAdapter, ModelEvent, ModelRequest, ToolSpec } from './types';

export const TEST_TOOL: ToolSpec = {
  name: 'time.now',
  description: 'Returns the current local time as HH:MM.',
  parameters: { type: 'object', properties: { zone: { type: 'string', description: 'IANA time zone, optional' } }, required: [], additionalProperties: false },
};
const TOOL_TIME = '09:41';

export type ConnectionResult =
  | { ok: true; model: string; ms: number; reply: string; input: number; cachedInput: number; output: number; calls: CallTime[] }
  | { ok: false; model: string; ms: number; error: ModelErrorKind | 'no-tool-call' | 'no-reply'; message: string };

/** One request's timing: until its first event, and until it ended. */
export interface CallTime { firstMs: number; totalMs: number }

export async function testConnection(
  client: ModelAdapter,
  model: string,
  clock: Clock,
  signal: AbortSignal = new AbortController().signal,
): Promise<ConnectionResult> {
  const start = clock.now();
  const at = new Date(start).toISOString();
  const meta = { turn: 'connection-test', at, source: 'user' as const };
  const request = (history: Item[]): ModelRequest => ({
    model,
    layers: { constitution: 'This is a connection test. Be brief.', persona: '', manual: '', known: '' },
    history,
    tools: [TEST_TOOL],
    toolChoice: 'auto',
    effort: 'low',
    cacheKey: 'berrycubby-connection-test',
    maxOutputTokens: 2048,
  });
  const calls: CallTime[] = [];
  const run = async (req: ModelRequest) => {
    const events: ModelEvent[] = [];
    const from = clock.now();
    let firstMs = -1;
    for await (const event of client.stream(req, signal)) {
      if (firstMs < 0) firstMs = clock.now() - from;
      events.push(event);
    }
    calls.push({ firstMs: Math.max(0, firstMs), totalMs: clock.now() - from });
    return events;
  };
  const fail = (error: Extract<ConnectionResult, { ok: false }>['error'], message: string): ConnectionResult => ({
    ok: false, model, ms: clock.now() - start, error, message,
  });

  try {
    const history: Item[] = [
      { type: 'message', role: 'user', text: 'Call the time.now tool, then tell me the time in one short sentence.', meta },
    ];
    const first = await run(request(history));
    const call = first.find((e): e is Extract<ModelEvent, { kind: 'tool-call' }> => e.kind === 'tool-call');
    if (!call || call.name !== TEST_TOOL.name || !parseArgs(call.args, TEST_TOOL.parameters).ok) {
      return fail('no-tool-call', 'The model did not call the test tool');
    }
    for (const e of first) {
      if (e.kind === 'reasoning') history.push({ type: 'reasoning', adapter: client.kind, model, opaque: e.opaque, meta });
      if (e.kind === 'tool-call') history.push({ type: 'tool-call', call: e.call, name: e.name, args: e.args, meta });
      if (e.kind === 'tool-call') history.push({ type: 'tool-output', call: e.call, ok: true, output: TOOL_TIME, meta });
    }
    const second = await run(request(history));
    const reply = second.find((e): e is Extract<ModelEvent, { kind: 'message' }> => e.kind === 'message')?.text ?? '';
    const streamed = second.some((e) => e.kind === 'text-delta');
    if (!reply || !streamed) return fail('no-reply', 'The model did not stream a reply');
    const usage = second.find((e): e is Extract<ModelEvent, { kind: 'usage' }> => e.kind === 'usage');
    return {
      ok: true, model, ms: clock.now() - start, reply,
      input: usage?.input ?? 0, cachedInput: usage?.cachedInput ?? 0, output: usage?.output ?? 0, calls,
    };
  } catch (error) {
    if (error instanceof ModelError) return fail(error.kind, error.message);
    throw error;
  }
}

export { TOOL_TIME };
