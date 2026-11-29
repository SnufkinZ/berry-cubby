/**
 * The live check for the verified adapter (design_agent §4.3.2, plan_agent
 * W1). Skipped unless BERRYCUBBY_LIVE=1 and OPENAI_API_KEY are set; the key
 * is read from the environment only and never written anywhere.
 *
 *   BERRYCUBBY_LIVE=1 OPENAI_API_KEY=... npx jest src/agent/model/__tests__/live.test.ts
 *
 * Optional: BERRYCUBBY_MODEL (default gpt-6.2-sol), BERRYCUBBY_RECORD=<file.jsonl>.
 */
import { writeFileSync } from 'node:fs';
import { systemClock } from '../../foundation/clock';
import { createModelClient, OPENAI_PROFILE } from '../client';
import { toJsonl, type ModelRecord } from '../replay';
import { parseArgs } from '../schema';
import { fetchTransport } from '../transport';
import type { Item, ModelEvent, ModelRequest, ToolSpec } from '../types';

const live = process.env.BERRYCUBBY_LIVE === '1' && !!process.env.OPENAI_API_KEY;
const model = process.env.BERRYCUBBY_MODEL ?? OPENAI_PROFILE.main;

const clockTool: ToolSpec = {
  name: 'time.now',
  description: 'Returns the current local time as HH:MM.',
  parameters: { type: 'object', properties: { zone: { type: 'string', description: 'IANA zone, optional' } }, required: [], additionalProperties: false },
};

(live ? describe : describe.skip)('openai-responses live', () => {
  jest.setTimeout(120_000);
  const records: ModelRecord[] = [];
  const client = createModelClient(OPENAI_PROFILE, {
    getKey: async () => process.env.OPENAI_API_KEY ?? null,
    transport: fetchTransport(fetch as never),
    clock: systemClock,
    record: (r) => records.push(r),
  });
  afterAll(() => {
    if (process.env.BERRYCUBBY_RECORD) writeFileSync(process.env.BERRYCUBBY_RECORD, toJsonl(records));
  });

  const meta = { turn: 'live', at: new Date().toISOString(), source: 'user' as const };
  const base = (history: Item[]): ModelRequest => ({
    model,
    layers: { constitution: 'You are a friendly assistant in a test. Be brief.', persona: '', manual: '', known: '' },
    history,
    tools: [clockTool],
    toolChoice: 'auto',
    effort: 'low',
    cacheKey: 'berrycubby-live-test',
    maxOutputTokens: 2048,
  });
  const run = async (req: ModelRequest) => {
    const events: ModelEvent[] = [];
    for await (const e of client.stream(req, new AbortController().signal)) events.push(e);
    return events;
  };

  it('streams a tool call, then a text reply after the tool output', async () => {
    const history: Item[] = [{ type: 'message', role: 'user', text: 'Use the time.now tool, then tell me the time in one short sentence.', meta }];
    const first = await run(base(history));
    const call = first.find((e) => e.kind === 'tool-call');
    expect(call).toBeDefined();
    if (call?.kind !== 'tool-call') return;
    expect(call.name).toBe('time.now');
    expect(parseArgs(call.args, clockTool.parameters).ok).toBe(true);
    expect(first.at(-1)).toEqual({ kind: 'done', stop: 'tool-calls' });

    for (const e of first) {
      if (e.kind === 'reasoning') history.push({ type: 'reasoning', adapter: 'openai-responses', model, opaque: e.opaque, meta });
      if (e.kind === 'tool-call') history.push({ type: 'tool-call', call: e.call, name: e.name, args: e.args, meta });
    }
    history.push({ type: 'tool-output', call: call.call, ok: true, output: '09:41', meta });
    const second = await run(base(history));
    expect(second.some((e) => e.kind === 'text-delta')).toBe(true);
    const message = second.find((e) => e.kind === 'message');
    expect(message?.kind === 'message' && message.text).toContain('9:41');
    expect(second.find((e) => e.kind === 'usage')).toBeDefined();
    expect(second.at(-1)).toEqual({ kind: 'done', stop: 'end' });
    expect(toJsonl(records)).not.toContain(process.env.OPENAI_API_KEY!);
  });
});

if (!live) it('live check skipped (set BERRYCUBBY_LIVE=1 and OPENAI_API_KEY)', () => {});
