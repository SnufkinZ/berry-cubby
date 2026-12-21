import { ManualClock } from '../../foundation/clock';
import { ModelError } from '../errors';
import { withRetries } from '../retry';
import type { ModelAdapter, ModelEvent } from '../types';
import { request } from './fixtures/canonical';
import { collect, collectUntilError } from './helpers';

type Step = ModelEvent[] | { events?: ModelEvent[]; error: Error };

function scripted(steps: Step[]): ModelAdapter & { calls: number } {
  const a = {
    kind: 'openai-responses' as const,
    calls: 0,
    async *stream() {
      const step = steps[a.calls++];
      if (!step) throw new Error('no step left');
      const events = Array.isArray(step) ? step : step.events ?? [];
      for (const event of events) yield event;
      if (!Array.isArray(step)) throw step.error;
    },
  };
  return a;
}

const done: ModelEvent[] = [{ kind: 'message', text: 'hi' }, { kind: 'done', stop: 'end' }];
const net = () => new ModelError('network', 'down');
const signal = () => new AbortController().signal;

describe('withRetries', () => {
  it('retries retryable errors with 1, 2, 4, 8, 15, 30 s backoff, then gives up', async () => {
    const clock = new ManualClock();
    const inner = scripted(Array.from({ length: 7 }, () => ({ error: net() })));
    const { error } = await collectUntilError(withRetries(inner, clock).stream(request, signal()));
    expect((error as ModelError).kind).toBe('network');
    expect(clock.sleeps).toEqual([1000, 2000, 4000, 8000, 15_000, 30_000]);
    expect(inner.calls).toBe(7);
  });

  it('succeeds after a transient failure', async () => {
    const clock = new ManualClock();
    const inner = scripted([{ error: new ModelError('overloaded', '503') }, done]);
    expect(await collect(withRetries(inner, clock).stream(request, signal()))).toEqual(done);
    expect(clock.sleeps).toEqual([1000]);
  });

  it('follows retry-after', async () => {
    const clock = new ManualClock();
    const inner = scripted([{ error: new ModelError('rate-limit', '429', { retryAfterMs: 2500 }) }, done]);
    await collect(withRetries(inner, clock).stream(request, signal()));
    expect(clock.sleeps).toEqual([2500]);
  });

  it('gives up at once when retry-after is too long', async () => {
    const clock = new ManualClock();
    const inner = scripted([{ error: new ModelError('rate-limit', '429', { retryAfterMs: 3_600_000 }) }]);
    const { error } = await collectUntilError(withRetries(inner, clock).stream(request, signal()));
    expect((error as ModelError).kind).toBe('rate-limit');
    expect(clock.sleeps).toEqual([]);
  });

  it.each([
    ['auth', new ModelError('auth', '401')],
    ['bad-request', new ModelError('bad-request', '400')],
    ['context-too-long', new ModelError('context-too-long', 'long')],
    ['quota', new ModelError('rate-limit', 'quota', { retryable: false })],
  ])('does not retry %s', async (_name, error) => {
    const clock = new ManualClock();
    const inner = scripted([{ error }, done]);
    const result = await collectUntilError(withRetries(inner, clock).stream(request, signal()));
    expect(result.error).toBe(error);
    expect(inner.calls).toBe(1);
  });

  it('starts a broken answer again, and hands over only the whole one', async () => {
    const clock = new ManualClock();
    const half: Step = { events: [{ kind: 'text-delta', text: 'Hel' }, { kind: 'message', text: 'Hel' }], error: net() };
    expect(await collect(withRetries(scripted([half, done]), clock).stream(request, signal()))).toEqual([{ kind: 'text-delta', text: 'Hel' }, ...done]);
    // Each start costs, so a stream that keeps breaking is given up.
    const inner = scripted(Array.from({ length: 9 }, () => half));
    const { events, error } = await collectUntilError(withRetries(inner, clock).stream(request, signal()));
    expect((error as ModelError).kind).toBe('network');
    expect(inner.calls).toBe(4);
    expect(events.every((e) => e.kind === 'text-delta')).toBe(true);
  });

  /** A model whose tries each take `ms` before they fail. */
  const slow = (clock: ManualClock, ms: number, before = () => {}) => {
    const inner = scripted([]);
    inner.stream = async function* () {
      inner.calls++;
      before();
      clock.advance(ms);
      throw net();
    };
    return inner;
  };

  it('gives up on a silent provider within minutes, not after every try', async () => {
    const clock = new ManualClock();
    const from = clock.now();
    const inner = slow(clock, 60_000);
    await collectUntilError(withRetries(inner, clock).stream(request, signal()));
    expect(inner.calls).toBe(2);
    expect(clock.now() - from).toBeLessThanOrEqual(125_000);
  });

  it('tries again after a long answer broke, or the app was away', async () => {
    const clock = new ManualClock();
    let heard = 0;
    // It was thinking all along, then the connection broke.
    const thinking = slow(clock, 1000, () => { clock.advance(300_000); heard = clock.now(); });
    await collectUntilError(withRetries(thinking, clock, undefined, { heardAt: () => heard }).stream(request, signal()));
    expect(thinking.calls).toBe(4);
    let back = 0;
    const away = slow(clock, 0, () => { if (away.calls === 1) { clock.advance(600_000); back = clock.now(); } });
    await collectUntilError(withRetries(away, clock, undefined, { backAt: () => back }).stream(request, signal()));
    expect(away.calls).toBe(7);
  });

  it('stops when aborted', async () => {
    const clock = new ManualClock();
    const controller = new AbortController();
    controller.abort();
    const inner = scripted([{ error: net() }, done]);
    const { error } = await collectUntilError(withRetries(inner, clock).stream(request, controller.signal));
    expect(inner.calls).toBe(1);
    expect(error).toBeDefined();
    expect(clock.sleeps).toEqual([]);
  });
});
