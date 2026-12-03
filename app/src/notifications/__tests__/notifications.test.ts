import { ManualClock } from '../../agent/foundation/clock';
import { LocalNotifications, type Ledger, type Permission, type Phone } from '../notifications';
import { applyRules, parseTime, QUEUE_SIZE, type Note, type Rules } from '../rules';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NINE = new Date(2026, 11, 4, 9, 0, 0).getTime();
const NONE: Rules = { quiet: [], perDay: null, gapMinutes: null };
const note = (id: string, at: number, body = id): Note => ({ id, at, title: 'Berry', body });

function setup() {
  const clock = new ManualClock(NINE);
  const queue = new Map<string, Note>();
  const world = {
    permission: 'granted' as Permission, on: true, rules: NONE, since: null as number | null, shownNow: [] as string[],
    ledger: null as Ledger | null, scheduled: 0, fail: false, tap: null as null | ((id: string, key: string) => void),
  };
  const phone: Phone = {
    permission: async () => world.permission,
    ask: async () => 'granted',
    scheduled: async () => [...queue.values()],
    schedule: async (n) => {
      if (world.fail) throw new Error('no');
      world.scheduled++;
      queue.set(n.id, n);
    },
    cancel: async (id) => void queue.delete(id),
    presented: async () => world.shownNow,
    dismiss: async (id) => void (world.shownNow = world.shownNow.filter((x) => x !== id)),
    onTap: (l) => {
      world.tap = l;
      return () => undefined;
    },
    activeSince: () => world.since,
  };
  const make = () => new LocalNotifications(phone, {
    clock, settings: async () => ({ ...world.rules, on: world.on }),
    loadLedger: async () => world.ledger, saveLedger: async (l) => void (world.ledger = JSON.parse(JSON.stringify(l)) as Ledger),
  });
  return { clock, queue, world, n: make(), make, ids: () => [...queue.keys()].sort() };
}

describe('sync', () => {
  it('adds what is missing, keeps what is the same, removes the rest, and leaves other sources alone', async () => {
    const t = setup();
    t.queue.set('other/x', note('other/x', NINE + HOUR));
    await t.n.sync('wakes', [note('a', NINE + HOUR), note('b', NINE + 2 * HOUR)]);
    await t.n.sync('wakes', [note('b', NINE + 2 * HOUR), note('c', NINE + 3 * HOUR)]);
    expect(t.ids()).toEqual(['other/x', 'wakes/b', 'wakes/c']);
    expect(t.world.scheduled).toBe(3);
    await t.n.sync('wakes', [note('b', NINE + 2 * HOUR, 'new text')]);
    expect(t.queue.get('wakes/b')!.body).toBe('new text');
  });

  it.each([['off', { on: false }], ['denied', { permission: 'denied' as const }]])('cancels everything when %s', async (_, change) => {
    const t = setup();
    await t.n.sync('wakes', [note('a', NINE + HOUR)]);
    Object.assign(t.world, change);
    await t.n.sync('wakes', [note('a', NINE + HOUR)]);
    expect(t.ids()).toEqual([]);
  });

  it('repeats a failed sync at the next one, and puts back what the phone dropped', async () => {
    const t = setup();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    t.world.fail = true;
    await t.n.sync('wakes', [note('a', NINE + HOUR)]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    t.world.fail = false;
    await t.n.sync('wakes', [note('a', NINE + HOUR)]);
    t.queue.clear();
    await t.n.sync('wakes', [note('a', NINE + HOUR)]);
    expect(t.ids()).toEqual(['wakes/a']);
  });

  it('does nothing where the phone cannot, and never schedules the past', async () => {
    const t = setup();
    await t.n.sync('wakes', [note('a', NINE)]);
    t.world.permission = 'unsupported';
    await t.n.sync('wakes', [note('b', NINE + HOUR)]);
    expect(t.ids()).toEqual([]);
  });
});

describe("the user's rules", () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 4, h, m).getTime();

  it('quiet times, also past midnight; the end is free again', () => {
    const r = { ...NONE, quiet: [{ from: '22:00', to: '08:00' }, { from: '12:00', to: '13:00' }] };
    const { kept, blocked } = applyRules([note('a', at(7, 59)), note('b', at(8)), note('c', at(12, 30)), note('d', at(22))], r);
    expect(kept.map((n) => n.id)).toEqual(['b']);
    expect(blocked.get('d')).toBe('quiet time 22:00–08:00');
    expect(blocked.get('c')).toBe('quiet time 12:00–13:00');
  });

  it('daily and spacing rules keep the earliest', () => {
    const list = [note('late', at(15)), note('early', at(10)), note('mid', at(10, 30)), note('next', at(15) + DAY)];
    expect(applyRules(list, { ...NONE, perDay: 1 }).kept.map((n) => n.id)).toEqual(['early', 'next']);
    expect(applyRules(list, { ...NONE, gapMinutes: 60 }).kept.map((n) => n.id)).toEqual(['early', 'late', 'next']);
  });

  it('counts one that already appeared while the app was closed, also after a restart', async () => {
    const t = setup();
    t.world.rules = { ...NONE, perDay: 1 };
    await t.n.sync('wakes', [note('a', NINE + HOUR)]);
    t.clock.advance(2 * HOUR);
    t.world.since = t.clock.now();
    const again = t.make();
    await again.sync('wakes', [note('b', NINE + 5 * HOUR)]);
    expect(t.ids()).not.toContain('wakes/b');
    expect((await again.blocked([note('b', NINE + 5 * HOUR)])).get('b')).toBe('at most 1 a day');
  });

  it('does not count one the open app kept from showing', async () => {
    const t = setup();
    t.world.rules = { ...NONE, perDay: 1 };
    t.world.since = NINE;
    await t.n.sync('wakes', [note('a', NINE + HOUR)]);
    t.clock.advance(2 * HOUR);
    await t.n.sync('wakes', [note('b', NINE + 5 * HOUR)]);
    expect(t.ids()).toEqual(['wakes/b']);
  });

  it(`holds the ${QUEUE_SIZE} soonest`, () => {
    const { kept } = applyRules(Array.from({ length: 70 }, (_, i) => note(`n${i}`, NINE + (70 - i) * HOUR)), NONE);
    expect(kept).toHaveLength(QUEUE_SIZE);
    expect(kept[0].id).toBe('n69');
  });

  it('reads times', () => {
    expect(['9:05', '23：59', '24:00', '9:5', ''].map(parseTime)).toEqual(['09:05', '23:59', null, null, null]);
  });
});

it('delivers each tap once, and dismisses a wake’s notifications only', async () => {
  const t = setup();
  const taps: string[] = [];
  t.n.onTap((x) => taps.push(x.id));
  t.world.tap!('wakes/w1:5', 'k1');
  t.world.tap!('wakes/w1:5', 'k1');
  t.world.tap!('strange', 'k2');
  expect(taps).toEqual(['w1:5']);
  t.world.shownNow = ['wakes/w1:5', 'wakes/w1:6', 'wakes/w10:5'];
  await t.n.dismiss('wakes', 'w1:');
  expect(t.world.shownNow).toEqual(['wakes/w10:5']);
});
