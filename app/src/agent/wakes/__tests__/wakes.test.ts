import { ManualClock } from '../../foundation/clock';
import { seededRandom } from '../../foundation/random';
import { memoryFiles } from '../../log/files';
import { SessionLog } from '../../log/sessionLog';
import type { MindEvent, Perception } from '../../mind';
import { OPENAI_PROFILE } from '../../model/client';
import { ModelError } from '../../model/errors';
import { closed } from '../../model/shared';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../../model/types';
import { CHARACTERS } from '../../prompts';
import { AgentMind } from '../../runner/agentMind';
import { LIMITS, wakeLine, wakeNotes, Wakes, type WakeRequest } from '../wakes';
import { wakeTools } from '../wakeTools';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NINE = new Date(2026, 11, 4, 9, 0, 0).getTime();
const local = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function setup(o: { files?: ReturnType<typeof memoryFiles>; clock?: ManualClock; greeting?: boolean } = {}) {
  const files = o.files ?? memoryFiles();
  const clock = o.clock ?? new ManualClock(NINE);
  const fired: Extract<Perception, { kind: 'wake' | 'greeting' }>[] = [];
  const world = { ready: true, greeting: o.greeting ?? false, lastUser: NINE as number | undefined, perDay: 6, gapMs: 30 * MIN, zone: 'A', changes: 0, timer: null as null | { fn: () => void; ms: number } };
  const wakes = new Wakes({
    files, path: 'w.json', clock, random: seededRandom(1), fire: (p) => fired.push(p),
    ready: async () => world.ready, lastUserAt: async () => world.lastUser, greeting: async () => world.greeting,
    limits: () => world, zone: () => world.zone, onChange: () => void world.changes++,
    timers: { set: (fn, ms) => (world.timer = { fn, ms }), clear: () => { world.timer = null; } },
  });
  const at = (offset: number, extra: Partial<WakeRequest> = {}) => wakes.set({ note: `+${offset / MIN}`, when: { at: local(clock.now() + offset) }, ...extra });
  const open = () => wakes.perceive({ kind: 'app-opened', at: '' });
  const notes = () => fired.map((f) => (f.kind === 'wake' ? f.note : f.kind));
  return { files, clock, wakes, fired, world, at, open, notes };
}

describe('time wakes', () => {
  it('fires once at its time, from its own timer', async () => {
    const t = setup();
    expect((await t.at(HOUR)).ok).toBe(true);
    expect(t.world.timer!.ms).toBe(HOUR);
    await t.wakes.tick();
    expect(t.fired).toEqual([]);
    t.clock.advance(HOUR);
    t.world.timer!.fn();
    await t.wakes.tick();
    await t.wakes.tick();
    expect(t.notes()).toEqual(['+60']);
  });

  it('fires once on the next open when less than 12 hours late, also after a restart', async () => {
    const t = setup();
    await t.at(HOUR);
    t.clock.advance(12 * HOUR);
    const again = setup({ files: t.files, clock: t.clock });
    await again.open();
    await again.open();
    expect(again.notes()).toEqual(['+60']);
  });

  it('drops a wake more than 12 hours late and tells her once', async () => {
    const t = setup();
    await t.at(HOUR);
    t.clock.advance(13 * HOUR);
    await t.open();
    expect(t.fired).toEqual([]);
    const { skipped } = await t.wakes.moment();
    expect(skipped).toEqual([expect.stringContaining('A wake you set was skipped ("+60")')]);
    expect((await t.wakes.moment()).skipped).toEqual([]);
  });

  it('repeats daily, catching up once after days away', async () => {
    const t = setup();
    await t.at(HOUR, { repeat: 'daily' });
    t.clock.advance(HOUR);
    await t.wakes.tick();
    t.clock.advance(3 * DAY + HOUR);
    await t.open();
    await t.open();
    expect(t.notes()).toEqual(['+60', '+60']);
    expect((await t.wakes.list())[0].due).toBe(NINE + HOUR + 4 * DAY);
  });

  it('waits while there is no key or another character lives here', async () => {
    const t = setup();
    t.world.ready = false;
    await t.at(HOUR);
    t.clock.advance(HOUR);
    await t.open();
    expect(t.fired).toEqual([]);
    t.world.ready = true;
    await t.wakes.tick();
    expect(t.notes()).toEqual(['+60']);
  });
});

describe('limits', () => {
  const limit = async (r: Promise<{ ok: boolean; limit?: string }>) => (await r).limit;

  it('refuses a wake that would break one, by name', async () => {
    const t = setup();
    expect(await limit(t.at(-HOUR))).toContain('has passed');
    await t.at(HOUR);
    expect(await limit(t.at(HOUR + 20 * MIN))).toContain('minimum gap');
    for (const d of [2, 3, 4, 5, 6]) await t.at(d * HOUR);
    expect(await limit(t.at(7 * HOUR))).toContain('self-started turns per day');
    for (let i = 0; i < 4; i++) await t.wakes.set({ note: 'r', when: { trigger: 'room-opened', room: 'today' } });
    expect(await limit(t.at(2 * DAY))).toContain('pending wakes');
  });

  it('allows three repeating wakes, and counts them against later days', async () => {
    const t = setup();
    for (const h of [1, 2, 3]) expect((await t.at(h * HOUR, { repeat: 'daily' })).ok).toBe(true);
    expect(await limit(t.at(5 * HOUR, { repeat: 'daily' }))).toContain('repeating wakes');
    expect(await limit(t.at(DAY + HOUR + 10 * MIN))).toContain('minimum gap');
    for (const h of [4, 5, 6]) expect((await t.at(DAY + h * HOUR)).ok).toBe(true);
    expect(await limit(t.at(DAY + 7 * HOUR))).toContain('self-started turns per day');
  });

  it('keeps 30 minutes between two turns, then fires the one that waited', async () => {
    const t = setup();
    await t.at(HOUR);
    await t.wakes.set({ note: 'room', when: { trigger: 'room-opened', room: 'today' } });
    t.clock.advance(HOUR);
    await t.wakes.tick();
    await t.wakes.perceive({ kind: 'room-opened', room: 'today', at: '' });
    expect(t.notes()).toEqual(['+60']);
    expect(t.world.timer!.ms).toBe(30 * MIN);
    t.clock.advance(30 * MIN);
    await t.wakes.tick();
    expect(t.notes()).toEqual(['+60', 'room']);
  });

  it('never starts more than six turns a day, and drops the rest', async () => {
    const t = setup();
    for (let i = 0; i < LIMITS.perDay + 1; i++) {
      await t.wakes.set({ note: `r${i}`, when: { trigger: 'room-opened', room: 'today' } });
      await t.wakes.perceive({ kind: 'room-opened', room: 'today', at: '' });
      t.clock.advance(31 * MIN);
    }
    expect(t.fired).toHaveLength(LIMITS.perDay);
    const { skipped, left } = await t.wakes.moment();
    expect(left).toBe(0);
    expect(skipped).toEqual([expect.stringContaining('r6')]);
    t.clock.advance(DAY);
    expect((await t.wakes.moment()).left).toBe(LIMITS.perDay);
  });
});

describe('triggers', () => {
  it('fire once on their own room or record', async () => {
    const t = setup();
    await t.wakes.set({ note: 'task', when: { trigger: 'record-changed', type: 'task', id: 'x' } });
    await t.wakes.perceive({ kind: 'record-changed', type: 'task', id: 'y', by: 'user', at: '' });
    await t.wakes.perceive({ kind: 'record-changed', type: 'note', id: 'x', by: 'user', at: '' });
    expect(t.fired).toEqual([]);
    await t.wakes.perceive({ kind: 'record-changed', type: 'task', id: 'x', by: 'user', at: '' });
    await t.wakes.perceive({ kind: 'record-changed', type: 'task', id: 'x', by: 'user', at: '' });
    expect(t.notes()).toEqual(['task']);
    expect(await t.wakes.list()).toEqual([]);
  });

  it('idle waits for the user to be silent long enough, and writing starts it over', async () => {
    const t = setup();
    await t.wakes.set({ note: 'quiet', when: { trigger: 'idle', hours: 5 } });
    t.clock.advance(4 * HOUR);
    t.world.lastUser = t.clock.now();
    t.clock.advance(4 * HOUR);
    await t.open();
    expect(t.fired).toEqual([]);
    t.clock.advance(HOUR);
    await t.open();
    expect(t.notes()).toEqual(['quiet']);
  });

  it('expire after seven days, or when she said', async () => {
    const t = setup();
    await t.wakes.set({ note: 'a', when: { trigger: 'room-opened', room: 'today' } });
    const b = await t.wakes.set({ note: 'b', when: { trigger: 'room-opened', room: 'today' }, expires: local(NINE + 20 * DAY) });
    t.clock.advance(8 * DAY);
    expect((await t.wakes.list()).map((w) => w.note)).toEqual(['b']);
    expect(await t.wakes.cancel((b as { id: string }).id)).toBe(true);
    expect(await t.wakes.cancel('nope')).toBe(false);
  });
});

describe('the daily greeting', () => {
  it('comes once a day, also when the key arrives later, and not after midnight for the same evening', async () => {
    const t = setup({ greeting: true });
    t.world.ready = false;
    await t.open();
    expect(t.fired).toEqual([]);
    t.world.ready = true;
    await t.wakes.tick();
    await t.open();
    expect(t.notes()).toEqual(['greeting']);
    t.clock.advance(16 * HOUR);
    await t.open();
    expect(t.notes()).toEqual(['greeting']);
    t.clock.advance(8 * HOUR);
    await t.open();
    expect(t.notes()).toEqual(['greeting', 'greeting']);
  });

  it('is off when the setting is off, and gives way to a wake that is due on opening', async () => {
    const off = setup();
    await off.open();
    expect(off.fired).toEqual([]);
    const t = setup({ greeting: true });
    await t.at(HOUR);
    t.clock.advance(2 * HOUR);
    await t.open();
    t.clock.advance(HOUR);
    await t.open();
    expect(t.notes()).toEqual(['+60']);
  });
});

it('offers tools every provider can check strictly', () => {
  const { wakes } = setup();
  expect(wakeTools(wakes).map((t) => [t.spec.name, closed(t.spec.parameters)])).toEqual([['wake.set', true], ['wake.list', true], ['wake.cancel', true]]);
});

// ─── with her mind ─────────────────────────────────────────────────────────

const say = (text: string): ModelEvent[] => [{ kind: 'message', text }, { kind: 'done', stop: 'end' }];
const nothing: ModelEvent[] = [{ kind: 'done', stop: 'end' }];

function awake(steps: (ModelEvent[] | Error)[], files = memoryFiles()) {
  const requests: ModelRequest[] = [];
  const client: ModelAdapter = {
    kind: 'openai-responses',
    async *stream(req) {
      requests.push(JSON.parse(JSON.stringify(req)));
      const step = steps.shift() ?? say('(script over)');
      if (step instanceof Error) throw step;
      yield* step;
    },
  };
  const clock = new ManualClock(NINE);
  const log = new SessionLog(files, 'agent/juni', clock);
  const byMessage: boolean[] = [];
  const mind = new AgentMind({
    client, profile: OPENAI_PROFILE, character: CHARACTERS[0], log, clock, random: seededRandom(2), hasKey: async () => true, timeZone: 'UTC',
    tools: [{ spec: { name: 'probe', description: 'p', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false } }, run: async (_a, _s, ctx) => { byMessage.push(ctx.byMessage); return { ok: true, output: 'ok' }; } }],
    wakes: async () => ({ skipped: ['A wake you set was skipped ("x"): late.'], left: 4 }),
  });
  const events: MindEvent[] = [];
  mind.subscribe((e) => events.push(e));
  const turns = async (n: number) => {
    for (let i = 0; i < 500 && events.filter((e) => e.kind === 'turn-end').length < n; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const last = () => (requests.at(-1)!.history.at(-1) as { text: string }).text;
  return { mind, events, requests, turns, last, log, byMessage };
}
const wake: Perception = { kind: 'wake', wake: 'w1:1', note: 'ask about the exam', at: new Date(NINE).toISOString() };
const message = (text: string): Perception => ({ kind: 'message', id: `m-${text}`, text, at: new Date(NINE).toISOString(), context: { room: 'today', page: 'main' } });

describe('a turn she starts', () => {
  it('shows her the note, is not a message turn, and may end without a word', async () => {
    const t = awake([[{ kind: 'tool-call', call: 'c1', name: 'probe', args: '{}' }, { kind: 'done', stop: 'tool-calls' }], nothing]);
    t.mind.perceive(wake);
    await t.turns(1);
    expect(t.requests[0].history.at(-1)).toMatchObject({ text: expect.stringContaining('Your note: "ask about the exam"') });
    expect((t.requests[0].history.at(-1) as { text: string }).text).toContain('Self-started turns left today: 4.');
    expect((t.requests[0].history.at(-1) as { text: string }).text).toContain('was skipped ("x")');
    expect(t.byMessage).toEqual([false]);
    expect(t.events.map((e) => e.kind)).toEqual(['turn-start', 'read', 'act', 'read', 'turn-end']);
    expect(t.events.at(-1)).toMatchObject({ reason: 'done' });
  });

  it('fails quietly, and a message afterwards is answered as usual', async () => {
    const t = awake([new ModelError('network', 'down'), say('Hi.')]);
    t.mind.perceive(wake);
    await t.turns(1);
    expect(t.events.some((e) => e.kind === 'notice')).toBe(false);
    t.mind.perceive(message('hello'));
    await t.turns(2);
    expect(t.events.some((e) => e.kind === 'say')).toBe(true);
  });

  it('gives each wake its own turn, after the message that came with it', async () => {
    const t = awake([say('One.'), say('Two.'), say('Three.')]);
    t.mind.perceive(message('hey'));
    t.mind.perceive(wake);
    t.mind.perceive({ ...wake, wake: 'w2:1', note: 'other' } as Perception);
    await t.turns(3);
    expect(t.requests.map((r) => (r.history.at(-1) as { text: string }).text.split('\n')[0])).toEqual([
      'hey', expect.stringContaining('ask about the exam'), expect.stringContaining('other'),
    ]);
  });

  it('greets like any turn, with the conversation and her tools, so she can look things up first', async () => {
    const t = awake([say('Earlier.'), say('Morning!'), say('Sure.')]);
    t.mind.perceive(message('before'));
    await t.turns(1);
    t.mind.perceive({ kind: 'greeting', id: 'greeting:d', at: new Date(NINE).toISOString() });
    await t.turns(2);
    expect(t.requests[1]).toMatchObject({ model: OPENAI_PROFILE.main, effort: 'low' });
    expect(t.requests[1].tools).toHaveLength(1);
    expect(JSON.stringify(t.requests[1].history)).toContain('before');
    t.mind.perceive(message('thanks'));
    await t.turns(3);
    expect(t.requests[2].model).toBe(OPENAI_PROFILE.main);
    expect(t.requests[2].tools).toHaveLength(1);
    expect(t.requests[2].history.length).toBeGreaterThan(4);
    expect(await t.mind.lastUserAt()).toBe(NINE);
  });

  it('is taken up after a restart that came before it was answered', async () => {
    const files = memoryFiles();
    const a = awake([], files);
    const ref = await a.log.open({ t: 'meta', session: 's', character: 'juni', model: 'm', prompts: {}, at: new Date(NINE).toISOString() });
    await a.log.append(ref, { t: 'perceived', at: new Date(NINE).toISOString(), perception: wake as never });
    const b = awake([say('So, the exam?')], files);
    await b.mind.start();
    await b.turns(1);
    expect(b.requests[0].history.at(-1)).toMatchObject({ text: expect.stringContaining('ask about the exam') });
    expect(await b.mind.messages()).toMatchObject([{ from: 'her' }]);
  });

  it('never comes from a passive perception', async () => {
    const t = awake([]);
    for (const p of [{ kind: 'app-opened' }, { kind: 'room-opened', room: 'today' }, { kind: 'record-changed', type: 'task', id: 'x', by: 'user' }]) t.mind.perceive({ ...p, at: new Date(NINE).toISOString() } as Perception);
    await new Promise((r) => setTimeout(r, 20));
    expect(t.events).toEqual([]);
  });
});

describe('a time the user asked for', () => {
  it('comes on time soon after a greeting; her own times are refused with the earliest', async () => {
    const t = setup({ greeting: true });
    await t.open();
    expect(t.notes()).toEqual(['greeting']);
    const own = await t.at(2 * MIN);
    expect(own).toEqual({ ok: false, limit: expect.stringContaining('the earliest time is 2026-12-04 09:30') });
    expect((await t.at(2 * MIN, { asked: true })).ok).toBe(true);
    expect((await t.at(5 * MIN, { asked: true })).ok).toBe(true);
    expect(t.world.timer!.ms).toBe(2 * MIN);
    t.clock.advance(2 * MIN);
    await t.wakes.tick();
    expect(t.notes()).toEqual(['greeting', '+2']);
    expect(t.world.timer!.ms).toBe(3 * MIN);
    t.clock.advance(3 * MIN);
    await t.wakes.tick();
    expect(t.notes()).toEqual(['greeting', '+2', '+5']);
  });

  it('does not lift the daily limit, nor the gap for others', async () => {
    const t = setup();
    await t.at(HOUR);
    await t.at(HOUR + 5 * MIN, { asked: true });
    t.clock.advance(HOUR + 5 * MIN);
    await t.wakes.tick();
    await t.wakes.tick();
    expect(t.notes()).toEqual(['+60', '+65']);
    t.world.perDay = 2;
    expect((await t.at(HOUR, { asked: true })).ok).toBe(false);
    expect((await t.wakes.set({ note: 'n', asked: true, when: { trigger: 'idle', hours: 2 } })).ok).toBe(false);
  });

  it('comes to the second', async () => {
    const t = setup();
    await t.wakes.set({ note: 'n', asked: true, when: { at: `${local(NINE + 2 * MIN)}:50` } });
    expect(t.world.timer!.ms).toBe(2 * MIN + 50_000);
    expect(wakeLine((await t.wakes.list())[0])).toContain('at 2026-12-04 09:02:50');
  });

  it('only counts in a turn of the user’s message', async () => {
    const t = setup();
    const set = wakeTools(t.wakes)[0];
    const args = { note: 'n', when: { at: local(NINE + HOUR) }, asked: true };
    const ctx = { turn: 't', key: 'k' };
    expect((await set.run(args, new AbortController().signal, { ...ctx, byMessage: false })).ok).toBe(false);
    expect((await set.run(args, new AbortController().signal, { ...ctx, byMessage: true })).ok).toBe(true);
  });
});

describe('notifications', () => {
  const only = async (t: ReturnType<typeof setup>) => (await t.wakes.list())[0];

  it('a time wake has one notification; other wakes cannot notify', async () => {
    const t = setup();
    expect((await t.wakes.set({ note: 'n', notify: 'Hi', when: { trigger: 'idle', hours: 2 } })).ok).toBe(false);
    await t.at(HOUR, { notify: 'Hi' });
    expect(t.world.changes).toBeGreaterThan(0);
    const w = await only(t);
    expect(wakeNotes(w, 'Berry', NINE)).toEqual([{ id: `${w.id}:${NINE + HOUR}`, at: NINE + HOUR, title: 'Berry', body: 'Hi' }]);
    expect(wakeNotes(w, 'Berry', NINE + HOUR)).toEqual([]);
    await t.at(3 * HOUR);
    expect((await t.wakes.list()).flatMap((x) => wakeNotes(x, '', NINE))).toHaveLength(1);
  });

  it('a daily wake has its next ones, up to its expiry and at most 7', async () => {
    const t = setup();
    await t.at(HOUR, { notify: 'Hi', repeat: 'daily', expires: local(NINE + 30 * DAY) });
    await t.at(2 * HOUR, { notify: 'Ho', repeat: 'daily', expires: local(NINE + 2 * DAY + 3 * HOUR) });
    const counts = (await t.wakes.list()).map((w) => wakeNotes(w, '', NINE).length);
    expect(counts).toEqual([7, 3]);
  });

  it('a tap fires that wake before an earlier one, once, within the limits', async () => {
    const t = setup();
    await t.at(HOUR, { notify: 'first' });
    await t.at(2 * HOUR, { notify: 'second' });
    const second = (await t.wakes.list())[1];
    t.clock.advance(3 * HOUR);
    const id = `${second.id}:${second.due}`;
    void t.wakes.tapped(id);
    await t.open();
    await t.wakes.tapped(id);
    expect(t.notes()).toEqual(['+120']);
    t.world.perDay = 1;
    t.clock.advance(HOUR);
    await t.wakes.tapped(`${(await t.wakes.list())[0].id}:0`);
    expect(t.notes()).toEqual(['+120']);
  });

  it("follows the user's wake limits", async () => {
    const t = setup();
    t.world.perDay = 1;
    t.world.gapMs = 0;
    expect((await t.at(HOUR)).ok).toBe(true);
    expect(await t.at(HOUR + MIN)).toEqual({ ok: false, limit: 'self-started turns per day: at most 1' });
    t.world.perDay = 2;
    expect((await t.at(HOUR + MIN)).ok).toBe(true);
  });

  it('keeps the local time after a change of time zone', async () => {
    const t = setup();
    await t.open();
    await t.at(HOUR, { repeat: 'daily' });
    const w = await only(t);
    const due = w.due!;
    w.due = due - 3 * HOUR + DAY; // as another zone worked it out
    t.world.zone = 'B';
    await t.open();
    expect((await only(t)).due).toBe(due + DAY);
  });

  it('tells her a changed rule once', async () => {
    const t = setup();
    await t.wakes.tell('The user changed it.');
    expect((await t.wakes.moment()).skipped).toEqual(['The user changed it.']);
    expect((await t.wakes.moment()).skipped).toEqual([]);
  });
});
