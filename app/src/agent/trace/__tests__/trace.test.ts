import type { LogLine } from '../../log/sessionLog';
import { costOf, traceOf, type TraceSample } from '../trace';

const at = '2026-12-03T09:00:00.000Z';
const meta = { turn: 't1', at, source: 'her' as const };

it('gathers a turn: calls with outputs, versions, the reasoning summary; never a key', () => {
  const lines: LogLine[] = [
    { t: 'turn-start', turn: 't1', at, cause: 'message' },
    { t: 'item', item: { type: 'reasoning', adapter: 'openai-responses', model: 'm', opaque: {}, summary: 'Thinking.', meta } },
    { t: 'item', item: { type: 'tool-call', call: 'c', name: 'room.change', args: '{"k":"sk-proj-abcdef123456"}', meta } },
    { t: 'undo', at, notice: 'n', deed: { kind: 'room', room: 'today', version: 4 }, action: {} as never },
    { t: 'item', item: { type: 'tool-output', call: 'c', ok: true, output: 'done', meta } },
    { t: 'turn-end', turn: 't1', at: '2026-12-03T09:00:02.000Z', reason: 'done' },
  ];
  const turns = traceOf(lines);
  expect(turns).toEqual([expect.objectContaining({
    ms: 2000, reason: 'done', versions: [{ room: 'today', version: 4 }], reasoning: ['Thinking.'],
    tools: [{ name: 'room.change', args: '{"k":"[key]"}', ok: true, output: 'done' }],
  })]);
  expect(JSON.stringify(turns)).not.toContain('sk-proj');
});

it('estimates the cost, or says it cannot', () => {
  const sample = { model: 'm', usage: { input: 1_000_000, cachedInput: 400_000, output: 100_000, reasoning: 0 } } as TraceSample;
  expect(costOf([sample], { m: { input: 2, cached: 0.5, output: 10 } })).toBeCloseTo(1.2 + 0.2 + 1);
  expect(costOf([sample], {})).toBeNull();
});
