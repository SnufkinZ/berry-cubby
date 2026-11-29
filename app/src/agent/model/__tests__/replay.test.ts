import { ManualClock } from '../../foundation/clock';
import { createModelClient, modelFor, OPENAI_PROFILE } from '../client';
import { ModelError } from '../errors';
import { fromJsonl, ReplayAdapter, ReplayExhausted, toJsonl, type ModelRecord } from '../replay';
import { request } from './fixtures/canonical';
import { collect, collectUntilError, errorBody, fakeTransport, fixture } from './helpers';

const signal = () => new AbortController().signal;

describe('record and replay', () => {
  it('records live calls and replays them identically, with no network', async () => {
    const records: ModelRecord[] = [];
    const transport = fakeTransport([
      { status: 200, chunks: [fixture('openai-responses', 'tool-call.sse')] },
      { status: 200, chunks: [fixture('openai-responses', 'text.sse')] },
    ]);
    const live = createModelClient(OPENAI_PROFILE, {
      getKey: async () => 'sk-test-abcdefgh12345678',
      transport,
      clock: new ManualClock(),
      record: (r) => records.push(r),
    });
    const first = await collect(live.stream(request, signal()));
    const second = await collect(live.stream({ ...request, effort: 'medium' }, signal()));

    const replay = new ReplayAdapter(fromJsonl(toJsonl(records)));
    expect(await collect(replay.stream(request, signal()))).toEqual(first);
    expect(await collect(replay.stream(request, signal()))).toEqual(second);
    expect(replay.remaining).toBe(0);
    expect(records[1].request.effort).toBe('medium');
  });

  it('records and replays a failure', async () => {
    const records: ModelRecord[] = [];
    const live = createModelClient(OPENAI_PROFILE, {
      getKey: async () => 'sk-test-abcdefgh12345678',
      transport: fakeTransport([errorBody(400, 'invalid_value', 'Bad')]),
      clock: new ManualClock(),
      record: (r) => records.push(r),
    });
    await collectUntilError(live.stream(request, signal()));
    expect(records[0].error).toMatchObject({ kind: 'bad-request', status: 400 });

    const { error } = await collectUntilError(new ReplayAdapter(records).stream(request, signal()));
    expect(error).toBeInstanceOf(ModelError);
    expect((error as ModelError).kind).toBe('bad-request');
  });

  it('records one record per call, after retries', async () => {
    const records: ModelRecord[] = [];
    const clock = new ManualClock();
    const live = createModelClient(OPENAI_PROFILE, {
      getKey: async () => 'sk-test-abcdefgh12345678',
      transport: fakeTransport([{ status: 503, chunks: ['busy'] }, { status: 200, chunks: [fixture('openai-responses', 'text.sse')] }]),
      clock,
      record: (r) => records.push(r),
    });
    await collect(live.stream(request, signal()));
    expect(records).toHaveLength(1);
    expect(records[0].error).toBeUndefined();
    expect(clock.sleeps).toEqual([1000]);
  });

  it('fails when the recording runs out', async () => {
    const { error } = await collectUntilError(new ReplayAdapter([]).stream(request, signal()));
    expect(error).toBeInstanceOf(ReplayExhausted);
  });

  it('lets a test fail on request drift', async () => {
    const recorded: ModelRecord = { v: 1, adapter: 'openai-responses', request, events: [{ kind: 'done', stop: 'end' }] };
    const replay = new ReplayAdapter([recorded], {
      check: (live, rec) => {
        if (live.model !== rec.model) throw new Error('model drift');
      },
    });
    const { error } = await collectUntilError(replay.stream({ ...request, model: 'other' }, signal()));
    expect((error as Error).message).toBe('model drift');
  });

  it('rejects an unknown record version', () => {
    expect(() => fromJsonl('{"v":99}\n')).toThrow(/unsupported version/);
  });
});

describe('profiles', () => {
  it('routes purposes to main and aux', () => {
    expect(modelFor(OPENAI_PROFILE, 'chat')).toBe('gpt-6.2-sol');
    expect(modelFor(OPENAI_PROFILE, 'memory-phase-2')).toBe('gpt-6.2-sol');
    expect(modelFor(OPENAI_PROFILE, 'greeting')).toBe('gpt-6.1-terra');
    expect(modelFor(OPENAI_PROFILE, 'compaction')).toBe('gpt-6.1-terra');
    expect(modelFor(OPENAI_PROFILE, 'memory-phase-1')).toBe('gpt-6.1-terra');
  });
});
