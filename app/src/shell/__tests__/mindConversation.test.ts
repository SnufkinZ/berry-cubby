import { readMessages, type LoggedMessage, type LogLine } from '../../agent/log/sessionLog';
import type { Deed, MindEvent, MindStatus, Perception } from '../../agent/mind';
import { demoPacing } from '../../demo/recording';
import { createMindConversation, typingMs, type MindBinding, type Timers } from '../conversation';

function fakeMind(restored: LoggedMessage[] = []) {
  const listeners = new Set<(e: MindEvent) => void>();
  const perceived: Perception[] = [];
  const retried: string[] = [];
  const deleted: string[][] = [];
  const mind: MindBinding & { emit(e: MindEvent): void } = {
    perceive: (p) => void perceived.push(p),
    subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    interrupt: () => {},
    status: (): MindStatus => 'ready',
    start: async () => {},
    messages: async () => restored,
    retry: (m) => void retried.push(m),
    deleteMessages: async (ids) => void deleted.push(ids),
    emit: (e) => listeners.forEach((l) => l(e)),
  };
  return { mind, perceived, retried, deleted };
}

/** Timers advanced by hand. */
function fakeTimers() {
  let now = 0;
  let pending: { at: number; fn: () => void; id: number }[] = [];
  let next = 0;
  const timers: Timers = {
    set: (fn, ms) => {
      const id = ++next;
      pending.push({ at: now + ms, fn, id });
      return id;
    },
    clear: (id) => {
      pending = pending.filter((p) => p.id !== id);
    },
  };
  const advance = (ms: number) => {
    const until = now + ms;
    for (;;) {
      pending.sort((a, b) => a.at - b.at);
      const due = pending[0];
      if (!due || due.at > until) break;
      pending.shift();
      now = due.at;
      due.fn();
    }
    now = until;
  };
  return { timers, advance };
}

const pacing = { charsPerSecond: 10, pauseMs: 1000 };
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(restored?: LoggedMessage[]) {
  const f = fakeMind(restored);
  const t = fakeTimers();
  let n = 0;
  const c = createMindConversation({ mind: f.mind, pacing: () => pacing, newId: () => `id${++n}`, timers: t.timers, now: () => new Date(0) });
  return { ...f, ...t, c };
}

describe('mind conversation', () => {
  it('paces her reply into bubbles, one at a time, with the typing indicator', async () => {
    const s = setup();
    await flush();
    s.c.send('hi', { room: 'today', page: 'main' });
    const sent = () => s.c.messages.find((m) => m.from === 'user');
    expect([s.c.activity, sent()]).toMatchObject(['none', { state: 'sent' }]);
    s.mind.emit({ kind: 'turn-start', turn: 't1' });
    expect(s.c.activity).toBe('none');
    s.mind.emit({ kind: 'read', messages: ['id1'] });
    expect([s.c.activity, sent()]).toMatchObject(['typing', { state: 'read' }]);
    s.mind.emit({ kind: 'say', message: 'm1', text: 'Hello there.\n\nHow was it?', turn: 't1' });
    s.mind.emit({ kind: 'turn-end', turn: 't1', reason: 'done' });
    const texts = () => s.c.messages.filter((m) => m.from === 'her').map((m) => (m as { text: string }).text);
    expect(texts()).toEqual([]);
    s.advance(typingMs('Hello there.', pacing));
    expect(texts()).toEqual(['Hello there.']);
    expect(s.c.activity).toBe('typing');
    s.advance(typingMs('How was it?', pacing) + pacing.pauseMs - 1);
    expect(texts()).toEqual(['Hello there.']);
    s.advance(1);
    expect(texts()).toEqual(['Hello there.', 'How was it?']);
    expect(s.c.activity).toBe('none');
    expect(s.c.messages.map((m) => m.id)).toEqual(['id1', 'm1#0', 'm1#1']);
  });

  it('clamps typing time between 0.6 and 6 seconds', () => {
    expect(typingMs('ok', pacing)).toBe(600);
    expect(typingMs('x'.repeat(500), pacing)).toBe(6000);
  });

  it('types three times as fast in the demo, each bubble 0.3 to 2 seconds', () => {
    const demo = demoPacing({ charsPerSecond: 16, pauseMs: 1200 });
    expect(demo.pauseMs).toBe(400);
    expect(typingMs('x'.repeat(48), demo)).toBe(1000);
    expect(typingMs('ok', demo)).toBe(300);
    expect(typingMs('x'.repeat(500), demo)).toBe(2000);
  });

  it('withdraws queued bubbles when the user writes, and passes them to her', async () => {
    const s = setup();
    await flush();
    s.mind.emit({ kind: 'say', message: 'm1', text: 'One.\n\nTwo.\n\nThree.', turn: 't1' });
    s.advance(typingMs('One.', pacing));
    s.c.send('wait', { room: 'today', page: 'main' });
    s.advance(60_000);
    expect(s.c.messages.filter((m) => m.from === 'her').map((m) => (m as { text: string }).text)).toEqual(['One.']);
    expect(s.perceived.at(-1)).toMatchObject({ kind: 'message', text: 'wait', withdrawn: [{ message: 'm1', from: 1, text: 'Two.\n\nThree.' }] });
  });

  it('marks the message a failure is about, tries it again, and forgets the mark once she has it', async () => {
    const s = setup();
    await flush();
    s.c.send('hi', { room: 'chat', page: '' });
    s.mind.emit({ kind: 'turn-start', turn: 't' });
    s.mind.emit({ kind: 'notice', level: 'warning', code: 'unreachable', replyTo: 'id1' });
    s.mind.emit({ kind: 'turn-end', turn: 't', reason: 'failed' });
    expect(s.c.messages).toMatchObject([{ id: 'id1', state: 'sent', failed: 'unreachable' }]);
    s.c.retry('id1');
    expect(s.retried).toEqual(['id1']);
    expect(s.c.messages[0]).toMatchObject({ failed: undefined });
    s.mind.emit({ kind: 'notice', level: 'warning', code: 'unreachable', replyTo: 'id1' });
    s.mind.emit({ kind: 'read', messages: [] });
    expect(s.c.messages[0]).toMatchObject({ failed: undefined });
    // What the user must fix in settings stays a line of the system's.
    s.mind.emit({ kind: 'notice', level: 'warning', code: 'bad-key', replyTo: 'id1' });
    expect(s.c.messages.at(-1)).toMatchObject({ from: 'system', item: { code: 'bad-key', retry: 'id1' } });
  });

  it('shows her at work with her own words, typing when she speaks, and a lost connection', async () => {
    const s = setup();
    await flush();
    const now = () => [s.c.activity, s.c.doing];
    s.mind.emit({ kind: 'turn-start', turn: 't' });
    s.mind.emit({ kind: 'read', messages: [] });
    s.mind.emit({ kind: 'say', message: 'm', text: 'On it.', turn: 't' });
    s.mind.emit({ kind: 'doing', text: 'measuring the window' });
    // The words before the work are typed first.
    expect(now()).toEqual(['typing', 'measuring the window']);
    s.advance(5000);
    expect(now()).toEqual(['working', 'measuring the window']);
    s.mind.emit({ kind: 'reconnecting', ms: 1000 });
    expect(now()[0]).toBe('reconnecting');
    s.advance(4000);
    expect(now()[0]).toBe('working');
    s.mind.emit({ kind: 'doing', text: '' });
    expect(now()).toEqual(['working', '']);
    s.mind.emit({ kind: 'say-delta', message: 'm2', text: 'Do' });
    expect(now()[0]).toBe('typing');
    s.mind.emit({ kind: 'turn-end', turn: 't', reason: 'done' });
    expect(now()).toEqual(['none', '']);
  });

  it('has what she would have sent when the app comes back, and holds a bubble while the user types', async () => {
    const f = fakeMind();
    const t = fakeTimers();
    let clock = 0;
    const c = createMindConversation({ mind: f.mind, pacing: () => pacing, newId: () => 'x', timers: t.timers, now: () => new Date(clock) });
    await flush();
    const said = () => c.messages.map((m) => (m as { text: string }).text);
    f.mind.emit({ kind: 'say', message: 'm', text: 'One.\n\nTwo.\n\nThree.', turn: 't' });
    c.catchUp(600 + 1600);
    expect(said()).toEqual(['One.', 'Two.']);
    clock = 10_000;
    c.composing();
    t.advance(1600);
    expect(said()).toHaveLength(2);
    clock = 13_000;
    t.advance(2000);
    expect(said()).toEqual(['One.', 'Two.', 'Three.']);
    expect(c.activity).toBe('none');
  });

  it('does not make the user wait for typing again when they left before she had answered', async () => {
    const f = fakeMind();
    const t = fakeTimers();
    let n = 0;
    const c = createMindConversation({ mind: f.mind, pacing: () => pacing, newId: () => `id${++n}`, timers: t.timers, now: () => new Date(0) });
    await flush();
    const said = () => c.messages.flatMap((m) => (m.from === 'her' ? [m.text] : []));
    c.send('hi', { room: 'chat', page: '' });
    // They left before the turn had even begun.
    c.catchUp(60_000);
    f.mind.emit({ kind: 'turn-start', turn: 't' });
    f.mind.emit({ kind: 'say', message: 'm', text: 'One.\n\nTwo.', turn: 't' });
    expect(said()).toEqual(['One.', 'Two.']);
    f.mind.emit({ kind: 'turn-end', turn: 't', reason: 'done' });
    // The next answer is typed as ever.
    c.send('and?', { room: 'chat', page: '' });
    f.mind.emit({ kind: 'turn-start', turn: 't2' });
    f.mind.emit({ kind: 'say', message: 'm2', text: 'Three.', turn: 't2' });
    expect(said()).toHaveLength(2);
    t.advance(5000);
    expect(said()).toHaveLength(3);
    f.mind.emit({ kind: 'turn-end', turn: 't2', reason: 'done' });
    // Nothing was awaited, so what she starts herself is typed too.
    c.catchUp(60_000);
    f.mind.emit({ kind: 'turn-start', turn: 't3' });
    f.mind.emit({ kind: 'say', message: 'm3', text: 'Four.', turn: 't3' });
    expect(said()).toHaveLength(3);
  });

  it('gives the answer at once when the app had closed on the question', async () => {
    const f = fakeMind([{ id: 'u1', from: 'user', text: 'hi', at: new Date(0).toISOString() }]);
    const c = createMindConversation({ mind: f.mind, pacing: () => pacing, newId: () => 'x', timers: fakeTimers().timers, now: () => new Date(60_000) });
    await flush();
    f.mind.emit({ kind: 'turn-start', turn: 't' });
    f.mind.emit({ kind: 'say', message: 'm', text: 'Hello.', turn: 't' });
    expect(c.messages.map((m) => m.from)).toEqual(['user', 'her']);
  });

  it('sends pictures with or without words, and shows her sticker in turn or takes it back', async () => {
    const s = setup();
    await flush();
    const at = { room: 'chat', page: '' };
    s.c.send('  ', at);
    expect(s.c.messages).toEqual([]);
    const pictures = [{ id: 'p_1', w: 10, h: 20 }];
    s.c.send('', at, pictures);
    expect(s.c.messages).toMatchObject([{ text: '', pictures }]);
    expect(s.perceived).toMatchObject([{ kind: 'message', text: '', pictures }]);
    const sticker = { name: 'shy cat', art: { grain: 'block' as const, base: [] } };
    s.mind.emit({ kind: 'say', message: 'm', text: 'Hee.', turn: 't' });
    s.mind.emit({ kind: 'sticker', message: 'k', sticker, turn: 't' });
    s.advance(600);
    expect(s.c.messages.at(-1)).toMatchObject({ text: 'Hee.' });
    s.advance(5000);
    expect(s.c.messages.at(-1)).toMatchObject({ id: 'k#0', from: 'her', sticker });
    s.mind.emit({ kind: 'sticker', message: 'k2', sticker, turn: 't' });
    s.c.send('stop', at);
    expect(s.perceived.at(-1)).toMatchObject({ withdrawn: [{ message: 'k2', from: 0, text: '[sticker: shy cat]' }] });
  });

  it('restores the session after a restart', async () => {
    const s = setup([
      { id: 'u1', from: 'user', text: 'hi', at: '2026-11-28T09:00:00.000Z' },
      { id: 'm1#0', from: 'her', text: 'Hello.', at: '2026-11-28T09:00:01.000Z', turn: 't1', message: 'm1', index: 0 },
    ]);
    await flush();
    await flush();
    expect(s.c.messages.map((m) => m.id)).toEqual(['u1', 'm1#0']);
  });

  it('deletes messages from view and from her log', async () => {
    const s = setup();
    await flush();
    s.c.send('secret', { room: 'chat', page: '' });
    await s.c.delete(['id1']);
    expect(s.c.messages).toEqual([]);
    expect(s.deleted).toEqual([['id1']]);
  });

  it('marks the message again when its failure was the last word before a restart, and not when she got over it', async () => {
    const s = setup([
      { id: 'u1', from: 'user', text: 'hi', at: '2026-11-28T09:00:00.000Z' },
      { id: 'n1', from: 'system', at: '2026-11-28T09:00:01.000Z', code: 'unreachable', replyTo: 'u1' },
    ]);
    await flush();
    await flush();
    expect(s.c.messages).toMatchObject([{ id: 'u1', failed: 'unreachable' }]);
    const later = setup([
      { id: 'u1', from: 'user', text: 'hi', at: '2026-11-28T09:00:00.000Z', read: true },
      { id: 'n1', from: 'system', at: '2026-11-28T09:00:01.000Z', code: 'unreachable', replyTo: 'u1' },
      { id: 'm1#0', from: 'her', text: 'Back.', at: '2026-11-28T09:01:00.000Z', turn: 't1', message: 'm1', index: 0 },
    ]);
    await flush();
    await flush();
    expect(later.c.messages.map((m) => m.id)).toEqual(['u1', 'm1#0']);
    expect(later.c.messages[0]).toMatchObject({ state: 'read' });
    expect(later.c.messages[0]).not.toHaveProperty('failed');
    // She got it and left it on read.
    const quiet = setup([
      { id: 'u1', from: 'user', text: 'hi', at: '2026-11-28T09:00:00.000Z', read: true },
      { id: 'n1', from: 'system', at: '2026-11-28T09:00:01.000Z', code: 'unreachable', replyTo: 'u1', over: true },
    ]);
    await flush();
    await flush();
    expect(quiet.c.messages).toHaveLength(1);
    expect(quiet.c.messages[0]).not.toHaveProperty('failed');
  });
});

describe('consent and undo items', () => {
  const deed: Deed = { kind: 'record', op: 'create', type: 'task', id: 't', title: 'Milk', changes: [] };

  it('come under her words in their turn, and follow their state', async () => {
    const s = setup();
    await flush();
    s.c.send('add milk', { room: 'today', page: 'main' });
    s.mind.emit({ kind: 'turn-start', turn: 't1' });
    s.mind.emit({ kind: 'undo-offer', notice: 'u1', deed });
    s.mind.emit({ kind: 'consent-request', request: 'c1', question: 'Why', tool: 'records.write', about: deed });
    s.mind.emit({ kind: 'say', message: 'm', text: 'Added.', turn: 't1' });
    s.mind.emit({ kind: 'turn-end', turn: 't1', reason: 'done' });
    expect(s.c.messages).toHaveLength(1);
    s.advance(10_000);
    expect(s.c.messages.map((m) => m.from)).toEqual(['user', 'her', 'system', 'system']);
    s.mind.emit({ kind: 'item-state', id: 'u1', state: 'open', restore: true });
    s.mind.emit({ kind: 'item-state', id: 'c1', state: 'expired' });
    expect(s.c.messages.slice(2)).toMatchObject([{ item: { kind: 'undo', state: 'open', restore: true } }, { item: { kind: 'consent', state: 'expired' } }]);
  });
});

it('asks about notifications under what she says, once, and shows the answer', async () => {
  const f = fakeMind();
  const t = fakeTimers();
  let offer = () => {};
  const answers: boolean[] = [];
  const c = createMindConversation({
    mind: f.mind, pacing: () => ({ charsPerSecond: 1000, pauseMs: 0 }), newId: () => `i${Math.random()}`, timers: t.timers,
    notifications: {
      onOffer: (l) => ((offer = l), () => {}),
      allow: async (yes) => (answers.push(yes), 'blocked'),
    },
  });
  f.mind.emit({ kind: 'turn-start', turn: 't' });
  offer();
  offer();
  expect(c.messages).toHaveLength(0);
  f.mind.emit({ kind: 'say', message: 'm', text: 'I will write at nine.', turn: 't' });
  f.mind.emit({ kind: 'turn-end', turn: 't', reason: 'done' });
  t.advance(10_000);
  expect(c.messages.map((m) => m.from)).toEqual(['her', 'system']);
  await c.allowNotifications(true);
  expect(answers).toEqual([true]);
  expect(c.messages[1]).toMatchObject({ item: { kind: 'notifications', state: 'blocked' } });
});

it('puts her memory acts under what she says in the turn, and finds them again in the log', async () => {
  const act = { op: 'write' as const, target: 'notebook/people.md', text: 'Jay is allergic to peanuts.' };
  const { c, mind, advance } = setup();
  await flush();
  mind.emit({ kind: 'turn-start', turn: 't' });
  mind.emit({ kind: 'memory', id: 'memory:t:c1', act });
  mind.emit({ kind: 'say', message: 'm', text: 'Got it.', turn: 't' });
  mind.emit({ kind: 'turn-end', turn: 't', reason: 'done' });
  advance(20_000);
  expect(c.messages.map((m) => (m.from === 'system' ? m.item : m.from))).toEqual(['her', { kind: 'memory', act }]);

  const at = '2026-12-21T09:00:00.000Z';
  const meta = { turn: 't', at, source: 'her' as const };
  const call = (id: string, name: string, args: object, ok: boolean): LogLine[] => [
    { t: 'item', item: { type: 'tool-call', call: id, name, args: JSON.stringify(args), meta } },
    { t: 'item', item: { type: 'tool-output', call: id, ok, output: '', meta } },
  ];
  const logged = readMessages([
    { t: 'turn-start', turn: 't', at, cause: 'message' },
    ...call('c1', 'memory.write', { path: act.target, content: act.text, mode: 'append' }, true),
    ...call('c2', 'memory.write', { path: 'summary.md', content: 'x', mode: 'replace' }, false),
    ...call('c3', 'memory.list', {}, true),
    ...call('c4', 'chat.search', { query: 'Jay' }, true),
    { t: 'turn-end', turn: 't', at, reason: 'done' },
  ]);
  expect(logged).toEqual([
    { id: 'memory:t:c1', from: 'system', at, act },
    { id: 'memory:t:c4', from: 'system', at, act: { op: 'search', target: 'Jay' } },
  ]);
  const again = setup(logged);
  await flush();
  expect(again.c.messages[0]).toMatchObject({ id: 'memory:t:c1', item: { kind: 'memory', act } });
});
