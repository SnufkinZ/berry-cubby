import { ManualClock } from '../../foundation/clock';
import { testConnection } from '../connectionTest';
import { ModelError } from '../errors';
import { ReplayAdapter, type ModelRecord } from '../replay';
import type { ModelEvent, ModelRequest } from '../types';

const rec = (events: ModelEvent[], error?: ModelRecord['error']): ModelRecord => ({
  v: 1, adapter: 'openai-responses', request: {} as ModelRequest, events, ...(error ? { error } : {}),
});
const toolTurn = rec([
  { kind: 'reasoning', opaque: { type: 'reasoning', summary: [], encrypted_content: 'e' } },
  { kind: 'tool-call', call: 'c1', name: 'time.now', args: '{}' },
  { kind: 'done', stop: 'tool-calls' },
]);
const replyTurn = rec([
  { kind: 'text-delta', text: 'It is 09:41.' },
  { kind: 'message', text: 'It is 09:41.' },
  { kind: 'usage', input: 100, cachedInput: 0, output: 8, reasoning: 0 },
  { kind: 'done', stop: 'end' },
]);

describe('connection test', () => {
  it('passes on a tool call followed by a streamed reply, replaying reasoning and the tool output', async () => {
    const replay = new ReplayAdapter([toolTurn, replyTurn]);
    const result = await testConnection(replay, 'gpt-6.2-sol', new ManualClock());
    expect(result).toMatchObject({ ok: true, reply: 'It is 09:41.', input: 100 });
    const second = replay.requests[1].history.map((item) => item.type);
    expect(second).toEqual(['message', 'reasoning', 'tool-call', 'tool-output']);
  });

  it('fails when the model skips the tool', async () => {
    const result = await testConnection(new ReplayAdapter([replyTurn]), 'm', new ManualClock());
    expect(result).toMatchObject({ ok: false, error: 'no-tool-call' });
  });

  it('reports typed model errors', async () => {
    const result = await testConnection(new ReplayAdapter([rec([], { kind: 'auth', message: 'HTTP 401' })]), 'm', new ManualClock());
    expect(result).toMatchObject({ ok: false, error: 'auth' });
  });

  it('rethrows what is not a model error', async () => {
    const broken = { kind: 'openai-responses' as const, stream: async function* () { throw new TypeError('bug'); } };
    await expect(testConnection(broken, 'm', new ManualClock())).rejects.toThrow('bug');
    expect(ModelError).toBeDefined();
  });
});
