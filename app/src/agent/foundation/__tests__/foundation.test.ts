import { ManualClock, systemClock } from '../clock';
import { seededRandom } from '../random';
import { parseSse } from '../../model/transport';

describe('seeded randomness', () => {
  it('repeats exactly for the same seed', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const draw = (r: ReturnType<typeof seededRandom>) => [r.next(), r.next(), r.id('turn'), r.id('msg')];
    expect(draw(a)).toEqual(draw(b));
  });

  it('differs across seeds and stays in [0, 1)', () => {
    const a = seededRandom(1);
    const b = seededRandom(2);
    expect(a.next()).not.toBe(b.next());
    for (let i = 0; i < 1000; i++) {
      const n = a.next();
      expect(n >= 0 && n < 1).toBe(true);
    }
  });

  it('makes ids with the prefix', () => {
    expect(seededRandom(7).id('turn')).toMatch(/^turn_[0-9a-f]{12}$/);
  });
});

describe('clocks', () => {
  it('a manual clock advances only on sleep and advance', async () => {
    const clock = new ManualClock(1000);
    await clock.sleep(250);
    clock.advance(50);
    expect(clock.now()).toBe(1300);
    expect(clock.sleeps).toEqual([250]);
  });

  it('the system clock sleep can be aborted', async () => {
    const controller = new AbortController();
    const pending = systemClock.sleep(60_000, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('server-sent events', () => {
  const parse = async (chunks: string[]) => {
    const out = [];
    for await (const e of parseSse((async function* () { yield* chunks; })())) out.push(e);
    return out;
  };

  it('joins multi-line data, skips comments and keeps event names', async () => {
    expect(await parse([': ping\n', 'event: a\ndata: one\ndata: two\n\n', 'data: three\n\n'])).toEqual([
      { event: 'a', data: 'one\ntwo' },
      { event: undefined, data: 'three' },
    ]);
  });

  it('handles a CRLF split across chunks and a final event with no blank line', async () => {
    expect(await parse(['data: x\r', '\n\r\n', 'data: y'])).toEqual([
      { event: undefined, data: 'x' },
      { event: undefined, data: 'y' },
    ]);
  });
});
