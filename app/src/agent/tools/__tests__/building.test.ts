/** W6 acceptance: a scripted model over the real store, room history, engine and checker. */
import { createChecker } from '../../../checker/checker';
import { createCodeTrial } from '../../../checker/codeTrial';
import { DataStore, type HerWrite } from '../../../data/store';
import { testDatabase } from '../../../data/__tests__/nodeSqlite';
import { createEngine } from '../../../engine/host/layer';
import { wasmCore } from '../../../engine/__tests__/wasmCore';
import { RoomHistory } from '../../../history/RoomHistory';
import { openBlueprint } from '../../../history/packages';
import { buildBlueprint, compileRoom } from '../../../template/compile';
import { fakeMeasurer } from '../../../view/__tests__/fakeMeasurer';
import { createTrialRender, variantFor } from '../../../view/trialRender';
import { ManualClock } from '../../foundation/clock';
import { seededRandom } from '../../foundation/random';
import { memoryFiles } from '../../log/files';
import { SessionLog, type LogLine } from '../../log/sessionLog';
import type { MindEvent, Perception } from '../../mind';
import { OPENAI_PROFILE } from '../../model/client';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../../model/types';
import { CHARACTERS } from '../../prompts';
import { AgentMind, type ToolContext } from '../../runner/agentMind';
import { createDeeds } from '../deeds';
import { draftStore } from '../drafts';
import { manualTool, MANUAL_INDEX } from '../manual';
import * as expr from '../../../template/expr';
import * as scripts from '../../../template/script';
import { readOps } from '../patchOps';
import { recordTools } from '../recordTools';
import { roomTools } from '../roomTools';

const exprParser = { ...expr, ...scripts };
const wasm = wasmCore();
afterAll(() => wasm.close());

type Files = ReturnType<typeof memoryFiles>;
const say = (text: string): ModelEvent[] => [{ kind: 'message', text }, { kind: 'done', stop: 'end' }];
const call = (id: string, name: string, args: unknown): ModelEvent[] => [
  { kind: 'tool-call', call: id, name, args: JSON.stringify(args) },
  { kind: 'done', stop: 'tool-calls' },
];

function home(scripts = true) {
  const files = memoryFiles();
  const saved: number[] = [];
  const db = testDatabase();
  const store = new DataStore(() => db.connection);
  const history = new RoomHistory(store);
  const engine = createEngine(wasm.core, {}, undefined, store);
  const m = fakeMeasurer();
  const trial = createTrialRender({ expand: (r) => engine.expand(r), measurer: async () => m });
  const template = '<stack id="root"><text-frame id="a">One</text-frame><text-frame id="b">Two</text-frame><text-frame id="c">Three</text-frame><text-frame id="d">Four</text-frame></stack>';
  openBlueprint(history, buildBlueprint(compileRoom(`<template blocks>${template}</template><script setup></script>`, 'board')), true);
  let checks = 0;
  const checker = createChecker({
    head: (r) => history.head(r), pins: (r) => history.pins(r), provenance: (r, n) => history.provenance(r, n),
    pack: async () => m.context().pack,
    tryCode: createCodeTrial((r) => engine.expand(r), async (r) => ({ instance: { page: r.page, params: r.params } })),
    render: ({ variant, page, params, document, room }) => trial.render({ room, document, instance: { page, params }, variant: variantFor(variant, m.context()) }),
  });
  const moved: unknown[] = [];
  const docked = ['board'];
  const tools = [
    ...roomTools({
      rooms: () => [{ id: 'board', hers: false }, ...history.herRooms().map((r) => ({ id: r.room, hers: false, built: true }))],
      dock: {
        rooms: () => [...docked],
        add: (room) => (docked.length < 4 ? !!docked.push(room) : false),
        arrange: (rooms) => {
          const before = [...docked];
          docked.splice(0, docked.length, ...rooms);
          return { ok: true, before, now: [...docked] };
        },
      },
      open: async () => {},
      history,
      parser: async () => exprParser,
      scripts,
      backup: async () => { saved.push(history.head('board').version); },
      check: (r) => { checks++; return checker.check(r); },
      view: async (r) => JSON.stringify(r),
    look: async () => ({ text: 'A picture.', picture: { url: 'data:image/jpeg;base64,AAAA', w: 64, h: 32 } }),
      here: () => ({ room: 'board', page: 'main', params: {} }),
      move: (room, to) => { moved.push([room, to]); return true; },
      drafts: draftStore(files),
      catalog: () => store.catalog(),
      records: (t) => store.liveRecords(t),
      settle: (s) => engine.settle(s),
    }),
    ...recordTools(store),
    manualTool,
  ];
  const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
  return { store, history, tools, tool, moved, saved, checks: () => checks, db, docked };
}
type Home = ReturnType<typeof home>;

let seed = 0;
function wake(h: Home, steps: ModelEvent[][], files: Files = memoryFiles(), clock = new ManualClock()) {
  const requests: ModelRequest[] = [];
  const client: ModelAdapter = {
    kind: 'openai-responses',
    async *stream(req) {
      requests.push(JSON.parse(JSON.stringify(req)));
      const step = steps.shift();
      if (!step) throw new Error('script exhausted');
      yield* step;
    },
  };
  const log = new SessionLog(files, 'agent/juni', clock);
  const mind = new AgentMind({
    client, profile: OPENAI_PROFILE, character: CHARACTERS[0], log, clock, random: seededRandom(++seed), hasKey: async () => true,
    tools: h.tools, deeds: createDeeds(h.store, h.history), locale: () => 'en', timeZone: 'UTC',
  });
  const events: MindEvent[] = [];
  mind.subscribe((e) => events.push(e));
  const turns = async (n: number) => {
    for (let i = 0; i < 2000; i++) {
      if (events.filter((e) => e.kind === 'turn-end').length >= n) return;
      await new Promise((r) => setTimeout(r, 1));
    }
    throw new Error('turn did not end');
  };
  const of = <K extends MindEvent['kind']>(kind: K) => events.filter((e): e is Extract<MindEvent, { kind: K }> => e.kind === kind);
  const outputs = () => requests.at(-1)!.history.flatMap((i) => (i.type === 'tool-output' ? [i] : []));
  return { mind, events, of, turns, requests, outputs, files, clock, log };
}
let n = 0;
const message = (text = 'please'): Perception =>
  ({ kind: 'message', id: `m${++n}`, text, at: new Date(Date.UTC(2026, 10, 28, 9)).toISOString(), context: { room: 'board', page: 'main' } });
const entries = (h: Home) => h.db.connection.getAllSync<{ entry: string }>('SELECT entry FROM change_log ORDER BY seq').map((r) => JSON.parse(r.entry));
const usersTask = (h: Home, title = 'Report') => {
  h.store.commit({ id: 'board', hash: 'h', data: { read: [], write: ['task'] } }, { state: {}, dates: [], random: 1 }, undefined,
    [{ op: 'insert', type: 'task', id: `user${++n}-1`, fields: { title, done: false } }], new Date().toISOString(), `user${n}`, true);
  return `user${n}-1`;
};
const note = { op: 'add', parent: 'root', at: { last: true }, node: { type: 'text-frame', id: 'new.1', text: 'Hi from her' } };
const change = (base: number, ops: unknown[], reason = 'a note') => ({ room: 'board', base, ops, reason });
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({ turn: 't', key: `k${++n}`, byMessage: true, ...over });
const signal = new AbortController().signal;

describe('code', () => {
  const button = { op: 'add', parent: 'root', at: { last: true }, node: { type: 'button', id: 'new.1', text: 'Fed {{ fed }}', on: { click: 'feed' } } };
  const script = { op: 'script', script: "const fed = useState('fed', 0)\nfunction feed() { fed.value++ }" };
  const coded = (base: number, ops: unknown[], tells?: string) => ({ ...change(base, ops), ...(tells && { tells }) });
  const run = (h: Home, args: unknown, over: Partial<ToolContext> = {}) => h.tool('room.change').run(args, signal, ctx(over));
  const head = (h: Home) => h.history.head('board');

  it('makes one version of a button with its function, tells the user, and Undo takes both', async () => {
    const h = home();
    const w = wake(h, [call('c1', 'room.change', coded(1, [button, script], 'You can feed the fish.')), say('Done.')]);
    w.mind.perceive(message());
    await w.turns(1);
    const [offer] = w.of('undo-offer');
    expect(offer.deed).toEqual({ kind: 'room', room: 'board', version: 2, tells: 'You can feed the fish.' });
    expect(h.saved).toEqual([1]);
    expect(head(h).document.script).toContain('return { fed, feed };');
    expect(h.history.history('board').at(-1)).toMatchObject({ actor: 'her', script: true });
    await w.mind.undo(offer.notice);
    expect(head(h).document.script).toContain('return {  };');
    expect(h.history.history('board').at(-1)).toMatchObject({ actor: 'user', kind: 'undo', script: true, affectsHers: true });
    const redo = h.history.redo({ room: 'board', request: h.history.requestId(), actor: 'user', size: 'small', base: 3, expect: 2 });
    expect(redo.ok).toBe(true);
    expect(head(h).document.script).toContain('function feed()');
  });

  it('changes only code, then only picture, each one version', async () => {
    const h = home();
    expect((await run(h, coded(1, [script], 'Feeding works.'))).ok).toBe(true);
    const picture = await run(h, change(2, [button]));
    expect(picture.undo?.deed).toEqual({ kind: 'room', room: 'board', version: 3 });
    const edit = await run(h, coded(3, [{ op: 'script.edit', find: 'fed.value++', with: 'fed.value += 2' }], 'Two at once.'));
    expect(edit.ok).toBe(true);
    expect(head(h).document.script).toContain('fed.value += 2');
    expect(h.history.history('board', 1).map((e) => !!e.script)).toEqual([true, false, true]);
  });

  it('refuses code it cannot read, without tells, or too large, and leaves the room as it was', async () => {
    const bad: [unknown[], string | undefined, RegExp][] = [
      [[script], undefined, /tells/],
      [[{ op: 'script', script: 'const = 1' }], 'x', /script: /],
      [[{ op: 'script', script: "import a from 'b'" }], 'x', /cannot import/],
      [[{ op: 'script', script: 'const { a } = {}' }], 'x', /destructuring/],
      [[{ op: 'script', script: `const a = '${'x'.repeat(33_000)}'` }], 'x', /32 KiB/],
      [[script, { op: 'script.edit', find: 'fed', with: 'x' }], 'x', /occurs \d+ times/],
    ];
    for (const [ops, tells, problem] of bad) {
      const h = home();
      const result = await run(h, coded(1, ops, tells));
      expect(result.ok).toBe(false);
      expect(result.output).toMatch(problem);
      expect(head(h).version).toBe(1);
    }
  });

  it('refuses to drop a function that a button uses', async () => {
    const h = home();
    await run(h, coded(1, [button, script], 'Feeding.'));
    const result = await run(h, coded(2, [{ op: 'script', script: 'const fed = 1' }], 'x'));
    expect(result.output).toMatch(/no "feed"/);
    expect(head(h).version).toBe(2);
  });

  it('gives the same version to a call run again after the head moved, also for an edit', async () => {
    const h = home();
    await run(h, coded(1, [script], 'Feeding.'));
    const args = coded(2, [{ op: 'script.edit', find: 'fed.value++', with: 'fed.value += 3' }], 'Three.');
    const first = await run(h, args, { key: 'same' });
    const again = await run(h, args, { key: 'same' });
    expect([first.ok, again.ok, again.undo]).toEqual([true, true, first.undo]);
    expect(head(h).version).toBe(3);
  });

  it('grants the record types the code names', () => {
    const { herScript } = scripts;
    expect(herScript("const all = useQuery({ type: 'note' })").data).toEqual({ read: ['note'], write: [] });
    expect(herScript("function f() { db.insert('goal', {}) }", { read: ['note'], write: ['task'] }).data).toEqual({ read: ['note'], write: ['task', 'goal'] });
    expect(herScript("const word = 'task'")).not.toHaveProperty('data');
  });

  it('is off where the switch is off, and never the user\'s', async () => {
    const h = home(false);
    expect((await run(h, coded(1, [script], 'x'))).output).toMatch(/cannot change the code/);
    expect((await run(h, change(1, [note]))).ok).toBe(true);
    const mine = h.history.change({ room: 'board', base: 2, actor: 'user', size: 'small', patch: { id: 'f'.repeat(28), ops: [{ op: 'script', script: '' }] } });
    expect(mine).toEqual({ ok: false, reason: 'not-allowed' });
  });
});

describe('types', () => {
  const expense = { op: 'type.put', name: 'expense', fields: {
    title: { kind: 'text', required: true }, amount: { kind: 'money', required: true }, kind: { kind: 'choice', choices: ['food', 'travel'] }, on: { kind: 'date' },
  } };
  const button = { op: 'add', parent: 'root', at: { last: true }, node: { type: 'button', id: 'new.1', text: 'Add', on: { click: 'add' } } };
  const script = (fields: string, type = 'expense') => ({ op: 'script', script: `const n = useState('n', 0)\nfunction add() { db.insert('${type}', ${fields}) }` });
  const good = script("{ title: 'Lunch', amount: { minor: 1250, currency: 'EUR' }, kind: 'food' }");
  const run = (h: Home, ops: unknown[]) => h.tool('room.change').run({ ...change(h.history.head('board').version, ops, 'expenses'), tells: 'You can add expenses.' }, signal, ctx());
  const spend = (h: Home, fields: Record<string, unknown>) => h.store.act({ key: `s${++n}`, write: { op: 'create', type: 'expense', owner: 'user', fields: fields as never } });
  const amounts = (h: Home) => h.store.records({ type: 'expense' }).items.map((r) => r.amount);
  const step = (h: Home, kind: 'undo' | 'redo', expect: number) =>
    h.history[kind]({ room: 'board', request: h.history.requestId(), actor: 'user', size: 'small', base: h.history.head('board').version, expect });
  /** A room with an expense type whose amounts are text. */
  async function textAmounts(...values: string[]) {
    const h = home();
    expect((await run(h, [{ op: 'type.put', name: 'expense', fields: { title: { kind: 'text', required: true }, amount: { kind: 'text' } } }])).ok).toBe(true);
    values.forEach((amount, i) => spend(h, { title: 'Item ' + i, amount }));
    return h;
  }
  const toMoney = { op: 'type.put', name: 'expense', replace: true, fields: { title: { kind: 'text', required: true }, amount: { kind: 'money', required: true } },
    convert: "(r) => ({ ...r, amount: { minor: Math.round(Number(r.amount) * 100), currency: 'EUR' } })" };

  it('adds an expense type and the code that uses it in one version, with permanent ids', async () => {
    const h = home();
    const result = await run(h, [expense, button, good]);
    expect(result.ok).toBe(true);
    expect(h.history.head('board')).toMatchObject({ version: 2, document: { types: { expense: { id: 't1', fields: {
      title: { id: 'f1', kind: 'text' }, amount: { id: 'f2', kind: 'money' }, kind: { id: 'f3' }, on: { id: 'f4' } } } } } });
    expect(h.store.storedTypes()).toEqual({ expense: expense.fields });
    spend(h, { title: 'Lunch', amount: { minor: 1250, currency: 'EUR' } });
    const [row] = h.db.connection.getAllSync<{ type: string; fields: string }>("SELECT type,fields FROM records WHERE type='t1'");
    expect(JSON.parse(row.fields)).toEqual({ f1: 'Lunch', f2: { minor: 1250, currency: 'EUR' } });
    expect(h.store.records({ type: 'expense' }).items[0]).toMatchObject({ type: 'expense', title: 'Lunch', amount: { minor: 1250, currency: 'EUR' } });
  });

  it('renders a page whose code queries a type the same change defines', async () => {
    const h = home();
    const list = { op: 'add', parent: 'root', at: { last: true }, node: { type: 'text-frame', id: 'new.2', text: '{{ spent.length }} spent' } };
    const code = { op: 'script', script: "const all = useQuery({ type: 'expense' })\nconst spent = computed(() => all.value?.items ?? [])\nfunction add() { db.insert('expense', { title: 'Lunch', amount: { minor: 1, currency: 'EUR' } }) }" };
    const result = await run(h, [expense, button, list, code]);
    expect(result.output).toMatch(/Done/);
    expect(h.store.storedTypes()).toHaveProperty('expense');
  });

  it('leaves neither the type nor the code when either fails', async () => {
    const cases: unknown[][] = [
      [{ ...expense, fields: { amount: { kind: 'price' } } }, button, good],
      [{ ...expense, name: 'Expense' }, button, good],
      [expense, button, { op: 'script', script: 'const = 1' }],
      [expense, button, script("{ title: 'Lunch' }")],
      [expense, button, script("{ title: 'Lunch', amount: 12 }")],
      [button, good],
    ];
    for (const ops of cases) {
      const h = home();
      const result = await run(h, ops);
      expect(result.ok).toBe(false);
      expect(h.history.head('board').version).toBe(1);
      expect(h.store.storedTypes()).toEqual({});
    }
  });

  it('makes text amounts money with convert, tried on all records first; Undo and Redo take it back and forth', async () => {
    const h = await textAmounts('12.5', '3');
    const result = await run(h, [toMoney]);
    expect(result.output).toMatch(/expense: 2 of 2 records converted/);
    expect(result.ok).toBe(true);
    expect(amounts(h)).toEqual([{ minor: 1250, currency: 'EUR' }, { minor: 300, currency: 'EUR' }]);
    const v = h.history.head('board').version;
    expect(step(h, 'undo', v).ok).toBe(true);
    expect(amounts(h)).toEqual(['12.5', '3']);
    expect(h.store.storedTypes().expense.amount).toEqual({ kind: 'text' });
    expect(step(h, 'redo', v).ok).toBe(true);
    expect(amounts(h)).toEqual([{ minor: 1250, currency: 'EUR' }, { minor: 300, currency: 'EUR' }]);
  });

  it('changes nothing when a record does not convert, unless she keeps the failed ones', async () => {
    const h = await textAmounts('12.5', 'lots');
    const refused = await run(h, [toMoney]);
    expect(refused.ok).toBe(false);
    expect(refused.output).toMatch(/1 of 2 records converted, 1 failed[\s\S]*amount/);
    expect(amounts(h)).toEqual(['12.5', 'lots']);
    const kept = await run(h, [{ ...toMoney, failed: 'keep' }]);
    expect(kept.ok).toBe(true);
    expect(amounts(h)).toEqual([{ minor: 1250, currency: 'EUR' }, 'lots']);
  });

  it('without convert, keeps what fits and puts the rest in the trash; a removed field comes back with its values', async () => {
    const h = await textAmounts('12.5');
    const refused = await run(h, [{ op: 'type.put', name: 'expense', replace: true, fields: { title: { kind: 'text', required: true }, amount: { kind: 'money', required: true } } }]);
    expect(refused.output).toMatch(/1 of 1 expense records do not fit/);
    expect((await run(h, [{ op: 'type.put', name: 'expense', replace: true, fields: { title: { kind: 'text', required: true } } }])).ok).toBe(true);
    expect(h.store.records({ type: 'expense' }).items[0]).not.toHaveProperty('amount');
    expect(h.store.removedFields()).toMatchObject([{ type: 'expense', field: 'amount', records: 1 }]);
    expect(h.store.restoreField('expense', 'amount', 'her')).toMatchObject({ restored: 1 });
    expect(amounts(h)).toEqual(['12.5']);
  });

  it('renames fields and types, keeping ids and values; hides a field from rooms', async () => {
    const h = await textAmounts('7');
    expect((await run(h, [{ op: 'type.put', name: 'expense', replace: true, rename: { amount: 'price' }, fields: { title: { kind: 'text', required: true }, price: { kind: 'text' } } }])).ok).toBe(true);
    expect(h.store.records({ type: 'expense' }).items[0]).toMatchObject({ price: '7' });
    expect((await run(h, [{ op: 'type.rename', name: 'expense', to: 'spending' }])).ok).toBe(true);
    expect(h.store.records({ type: 'spending' }).items[0]).toMatchObject({ type: 'spending', price: '7' });
    expect(h.store.view()).not.toHaveProperty('expense');
    expect((await run(h, [{ op: 'type.put', name: 'spending', replace: true, fields: { title: { kind: 'text', required: true }, price: { kind: 'text', hidden: true } } }])).ok).toBe(true);
    const room = { id: 'r', hash: 'h', data: { read: ['spending'], write: ['spending'] } };
    expect(h.store.query(room, { type: 'spending' })).toMatchObject({ items: [{ title: 'Item 0' }] });
    expect((h.store.query(room, { type: 'spending' }) as { items: object[] }).items[0]).not.toHaveProperty('price');
    expect(h.store.records({ type: 'spending' }).items[0]).toMatchObject({ price: '7' });
  });

  it('removes a type to the trash, and brings it back with its records', async () => {
    const h = await textAmounts('1', '2');
    expect((await run(h, [{ op: 'type.remove', name: 'expense' }])).ok).toBe(true);
    expect(h.store.view()).not.toHaveProperty('expense');
    expect(h.store.removedTypes()).toMatchObject([{ name: 'expense', records: 2 }]);
    expect(h.store.restoreType('expense', 'her')).toMatchObject({ left: [] });
    expect(amounts(h)).toEqual(['1', '2']);
  });

  it('keeps an added type after Undo, and gives a built-in type her field only', async () => {
    const h = home();
    await run(h, [expense, button, good]);
    expect(step(h, 'undo', 2).ok).toBe(true);
    expect(h.history.head('board').document.types).toBeUndefined();
    expect(h.store.storedTypes()).toHaveProperty('expense');
    expect((await run(h, [{ op: 'type.put', name: 'expense', fields: { amount: { kind: 'number' } } }])).output).toMatch(/replace: true/);
    expect((await run(h, [{ op: 'type.put', name: 'task', fields: { mood: { kind: 'choice', choices: ['calm', 'busy'] } } }])).ok).toBe(true);
    expect(h.store.storedTypes().task).toEqual({ mood: { kind: 'choice', choices: ['calm', 'busy'] } });
    expect((await run(h, [{ op: 'type.put', name: 'task', replace: true, fields: { title: { kind: 'number' } } }])).ok).toBe(false);
    expect((await run(h, [{ op: 'type.remove', name: 'task' }])).ok).toBe(false);
  });
});

describe('drafts', () => {
  const button = { op: 'add', parent: 'root', at: { last: true }, node: { type: 'button', id: 'new.2', text: 'Fed {{ fed }}', on: { click: 'feed' } } };
  const script = { op: 'script', script: "const fed = useState('fed', 0)\nfunction feed() { fed.value++ }" };
  const run = (h: Home, draft: string | undefined, ops: unknown[], over: Partial<ToolContext> = {}, extra = {}, base = 1) =>
    h.tool('room.change').run({ ...change(base, ops), ...(draft && { draft }), ...extra }, signal, ctx(over));
  const view = async (h: Home, draft?: boolean) => JSON.parse((await h.tool('room.view').run({ room: 'board', parts: ['units'], ...(draft && { draft }) }, signal, ctx())).output);
  const head = (h: Home) => h.history.head('board');

  it('keeps a change to herself, shows it, and puts the whole in place as one version that one Undo takes back', async () => {
    const h = home();
    const before = head(h).document;
    const kept = await run(h, 'new', [note]);
    expect(kept).toMatchObject({ ok: true });
    expect(kept.undo ?? kept.consent).toBeUndefined();
    expect((await run(h, 'keep', [button, script], {}, { tells: 'You can feed.' })).ok).toBe(true);
    const id = /new\.1 = (\S+)/.exec(kept.output)![1];
    expect((await run(h, 'keep', [{ op: 'text', node: 'new.1', text: 'Better' }])).ok).toBe(true);
    expect(head(h)).toMatchObject({ version: 1, document: before });
    expect(h.saved).toEqual([]);
    const seen = JSON.stringify((await view(h, true)).draft);
    expect(seen).toContain(id);
    expect(seen).toContain('Better');
    expect(await view(h)).not.toHaveProperty('draft');
    const used = await run(h, 'use', []);
    expect(used.undo?.deed).toEqual({ kind: 'room', room: 'board', version: 2, tells: 'You can feed.' });
    expect(head(h).document).toEqual(JSON.parse(seen));
    expect(h.history.undo({ room: 'board', request: h.history.requestId(), actor: 'user', size: 'small', base: 2, expect: 2 }).ok).toBe(true);
    expect(head(h).document).toEqual(before);
  });

  it('edits the code of the draft, and a refused edit leaves the draft as it was', async () => {
    const h = home();
    await run(h, 'new', [script, button], {}, { tells: 'Feeding.' });
    expect((await run(h, 'keep', [{ op: 'script.edit', find: 'fed.value++', with: 'fed.value += 2' }])).ok).toBe(true);
    expect((await run(h, 'keep', [{ op: 'script', script: 'const fed = 1' }])).output).toMatch(/no "feed"/);
    await run(h, 'use', []);
    expect(head(h).document.script).toContain('fed.value += 2');
    expect(head(h).document.script.match(/function feed/g)).toHaveLength(1);
  });

  it('puts in place what the user was asked about, and goes on from it under new names', async () => {
    const h = home();
    const big = [{ op: 'remove', node: 'a' }, { op: 'remove', node: 'b' }, { op: 'remove', node: 'c' }, note];
    await run(h, 'new', big);
    const asked = await run(h, 'use', [], { key: 'the-call' });
    expect(asked.consent?.target).toEqual({ kind: 'room', room: 'board', base: 1 });
    const more = await run(h, 'keep', [{ op: 'text', node: 'new.1', text: 'Later' }]);
    expect(more.output).toContain('is now u.');
    expect(JSON.stringify((await view(h, true)).draft)).toContain('Later');
    const allowed = await run(h, 'use', [], { key: 'the-call', consented: asked.consent!.target });
    expect(allowed.ok).toBe(true);
    expect(JSON.stringify(head(h).document)).not.toContain('Later');
    const again = await run(h, 'use', [], { key: 'the-call', consented: asked.consent!.target });
    expect(again.undo).toEqual(allowed.undo);
    expect(head(h).version).toBe(2);
  });

  it('runs a call again without adding twice, and is stale once the room moves', async () => {
    const h = home();
    await run(h, 'new', [note], { key: 'first' });
    await run(h, 'keep', [button, script], { key: 'second' }, { tells: 'x' });
    expect((await run(h, 'keep', [button, script], { key: 'second' }, { tells: 'x' })).ok).toBe(true);
    h.history.change({ room: 'board', actor: 'user', size: 'small', base: 1, patch: { id: 'user', ops: [{ op: 'hide', node: 'a', hidden: true }] } });
    expect((await run(h, 'use', [])).output).toMatch(/stale|version 2/);
    expect((await h.tool('room.look').run({ room: 'board', draft: true }, signal, ctx())).output).toMatch(/at version 2 now/);
    expect(head(h).version).toBe(2);
    expect((await run(h, 'use', [], {}, {}, 2)).output).toMatch(/starts over/);
    expect((await run(home(), 'use', [])).output).toMatch(/no draft/);
  });
});

describe('rooms', () => {
  it('places a note, says which id it got, and Undo takes it back', async () => {
    const h = home();
    const w = wake(h, [call('c1', 'room.change', change(1, [note])), say('Left you a note.')]);
    w.mind.perceive(message());
    await w.turns(1);
    expect(w.outputs()[0].output).toMatch(/^Done: board is at version 2\.\nNames: new\.1 = u\.[0-9a-f]{28}\.1/);
    expect(h.history.history('board').at(-1)).toMatchObject({ actor: 'her', kind: 'change', reason: 'a note' });
    expect(w.requests.map((r) => r.effort)).toEqual(['medium', 'high']);
    const [offer] = w.of('undo-offer');
    expect(offer.deed).toEqual({ kind: 'room', room: 'board', version: 2 });
    await w.mind.undo(offer.notice);
    expect(h.history.history('board').at(-1)).toMatchObject({ actor: 'user', kind: 'undo' });
    expect(w.of('item-state').at(-1)).toMatchObject({ id: offer.notice, state: 'undone' });
  });

  it('offers to go back past later changes, with a warning, when Undo is buried', async () => {
    const h = home();
    const w = wake(h, [call('c1', 'room.change', change(1, [note])), say('Done.')]);
    w.mind.perceive(message());
    await w.turns(1);
    h.history.change({ room: 'board', actor: 'user', size: 'small', base: 2, patch: { id: 'user', ops: [{ op: 'hide', node: 'a', hidden: true }] } });
    const [offer] = w.of('undo-offer');
    expect(w.of('item-state').at(-1)).toMatchObject({ id: offer.notice, state: 'open', restore: true });
    await w.mind.undo(offer.notice);
    expect(h.history.history('board').at(-1)).toMatchObject({ kind: 'restore', source: 1 });
  });

  it('is refused with findings she can fix, and then draws her art', async () => {
    const h = home();
    const art = (block: string) => ({ op: 'art.put', name: 'new.2', art: { grain: 'block', base: [{ w: 2, h: 1, legend: { a: block }, rows: ['aa'] }] } });
    const ops = (block: string) => [art(block), { ...note, node: { type: 'stack', id: 'new.1', props: { art: 'new.2' } } }];
    const w = wake(h, [call('c1', 'room.change', change(1, ops('wool:teal'))), call('c2', 'room.change', change(1, ops('wool:mint'))), say('There.')]);
    w.mind.perceive(message());
    await w.turns(1);
    const [first, second] = w.outputs();
    expect(first).toMatchObject({ ok: false, output: expect.stringContaining('Nearest: wool:robin, wool:mint, wool:pine.') });
    expect(second.ok).toBe(true);
    expect(w.requests.map((r) => r.effort)).toEqual(['medium', 'high', 'high']);
    expect(Object.keys(h.history.head('board').document.arts)).toHaveLength(1);
  });

  it('stops her after six failures in one turn', async () => {
    const h = home();
    const bad = change(1, [{ op: 'remove', node: 'nope' }]);
    const w = wake(h, [...['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'].map((id) => call(id, 'room.change', bad)), say('I could not.')]);
    w.mind.perceive(message());
    await w.turns(1);
    expect(h.checks()).toBe(6);
    expect(w.outputs().at(-1)!.output).toContain('6 changes to board failed');
  });

  it('asks before a major change, runs the stored call on Allow, and only once', async () => {
    const h = home();
    const big = change(1, ['a', 'b', 'c'].map((node) => ({ op: 'remove', node })), 'Make it calmer?');
    const w = wake(h, [call('c1', 'room.change', big), say('May I?'), say('Done!')]);
    w.mind.perceive(message());
    await w.turns(1);
    const [ask] = w.of('consent-request');
    expect(ask).toMatchObject({ question: 'Make it calmer?', tool: 'room.change', about: { kind: 'room', room: 'board' } });
    expect(w.outputs()[0]).toMatchObject({ ok: false, output: `waiting for consent: ${ask.request}` });
    expect(h.history.head('board').version).toBe(1);
    await Promise.all([w.mind.answer(ask.request, true), w.mind.answer(ask.request, true)]);
    await w.turns(2);
    expect(h.history.head('board').version).toBe(2);
    const told = w.requests.at(-1)!.history.at(-1) as { text: string };
    expect(told.text).toContain('They allowed what you asked: "Make it calmer?" (room.change). It ran, and the result is: Done: board is at version 2.');
    expect(w.of('item-state').find((e) => e.id === ask.request)).toMatchObject({ state: 'allowed' });
    expect(w.of('undo-offer')).toHaveLength(1);
  });

  it('expires a request when the room moves on, or after a day; Decline runs nothing', async () => {
    const h = home();
    const big = change(1, ['a', 'b', 'c'].map((node) => ({ op: 'remove', node })));
    const w = wake(h, [call('c1', 'room.change', big), say('May I?'), call('c2', 'room.change', { ...big, base: 2 }), say('And now?'), call('c3', 'room.change', { ...big, base: 2 }), say('Or now?'), say('Fine.')]);
    w.mind.perceive(message());
    await w.turns(1);
    h.history.change({ room: 'board', actor: 'user', size: 'small', base: 1, patch: { id: 'user', ops: [{ op: 'hide', node: 'd', hidden: true }] } });
    expect(w.of('item-state').at(-1)).toMatchObject({ state: 'expired' });
    await w.mind.answer(w.of('consent-request')[0].request, true);
    w.mind.perceive(message());
    await w.turns(2);
    await w.mind.answer(w.of('consent-request')[1].request, false);
    await w.turns(3);
    w.clock.advance(25 * 60 * 60 * 1000);
    await w.mind.answer(w.of('consent-request')[2].request, true);
    expect(w.of('item-state').at(-1)).toMatchObject({ id: w.of('consent-request')[2].request, state: 'expired' });
    expect(h.history.head('board').version).toBe(2);
  });

  it('resumes to success with no second version when the app closed between commit and output', async () => {
    const h = home();
    const files = memoryFiles();
    const clock = new ManualClock();
    const a = wake(h, [call('c1', 'room.change', change(1, [note])), say('Done.')], files, clock);
    a.mind.perceive(message());
    await a.turns(1);
    // The same log as if the app had closed right after the commit.
    const [ref] = await a.log.sessions();
    const lines = await a.log.read(ref);
    const cut = lines.findIndex((l) => l.t === 'undo');
    const replay = memoryFiles();
    const log = new SessionLog(replay, 'agent/juni', clock);
    const again = await log.open(lines[0] as Extract<LogLine, { t: 'meta' }>);
    await log.append(again, ...lines.slice(1, cut));
    const checks = h.checks();
    const b = wake(h, [say('All set.')], replay, clock);
    await b.mind.start();
    await b.turns(1);
    expect(b.outputs()[0]).toMatchObject({ ok: true, output: expect.stringContaining('version 2') });
    expect(h.history.head('board').version).toBe(2);
    expect(h.checks()).toBe(checks);
    expect(b.of('undo-offer')).toHaveLength(1);
  });

  it('walks her body and reads her manual whole', async () => {
    const h = home();
    expect(await h.tool('me.move').run({ room: 'board', to: { x: 0.5, y: 0.5 } }, signal, ctx())).toEqual({ ok: true, output: 'true' });
    expect(h.moved).toEqual([['board', { x: 0.5, y: 0.5 }]]);
    for (const chapter of ['rooms', 'components', 'wakes', 'blocks']) {
      expect(MANUAL_INDEX).toContain(chapter);
      const { output } = await manualTool.run({ chapter }, signal, ctx());
      expect([chapter, new TextEncoder().encode(output).length <= 4096]).toEqual([chapter, true]);
    }
  });
});

describe('records', () => {
  it('creates for the user in their turn, or for herself when she says so', async () => {
    const h = home();
    const w = wake(h, [
      call('c1', 'records.write', { op: 'create', type: 'task', fields: { title: 'Buy milk' }, reason: 'you asked' }),
      call('c2', 'records.write', { op: 'create', type: 'note', fields: { body: 'mine' }, mine: true, reason: 'mine' }),
      say('Added.'),
    ]);
    w.mind.perceive(message());
    await w.turns(1);
    expect(h.store.records({ type: 'task' }).items[0]).toMatchObject({ title: 'Buy milk', owner: 'user', done: false });
    expect(h.store.records({ type: 'note' }).items[0]).toMatchObject({ owner: 'me' });
    expect(entries(h)).toMatchObject([{ actor: 'her', op: 'insert' }, { actor: 'her', op: 'insert' }]);
    const [offer] = w.of('undo-offer');
    await w.mind.undo(offer.notice);
    expect(h.store.records({ type: 'task' }).total).toBe(0);
    expect(entries(h).at(-1)).toMatchObject({ actor: 'user', op: 'remove' });
  });

  it('updates a user record directly in their turn; Undo restores it and tells her', async () => {
    const h = home();
    const id = usersTask(h);
    const w = wake(h, [call('c1', 'records.write', { op: 'update', type: 'task', id, fields: { title: 'Final report', due: '2026-12-09' }, reason: 'you asked' }), say('Done.'), say('Ok.')]);
    w.mind.perceive(message());
    await w.turns(1);
    const [offer] = w.of('undo-offer');
    expect(offer.deed).toMatchObject({ op: 'update', title: 'Final report', changes: [{ field: 'title', from: 'Report', to: 'Final report' }, { field: 'due', from: null, to: '2026-12-09' }] });
    await w.mind.undo(offer.notice);
    expect(h.store.record(id)!.fields).toEqual({ title: 'Report', done: false, important: false });
    w.mind.perceive(message());
    await w.turns(2);
    expect((w.requests.at(-1)!.history.at(-1) as { text: string }).text).toContain('They undid your update of the task "Final report"');
  });

  it('refuses Undo once the record changed again', async () => {
    const h = home();
    const id = usersTask(h);
    const w = wake(h, [call('c1', 'records.write', { op: 'update', type: 'task', id, fields: { title: 'A' }, reason: 'r' }), call('c2', 'records.write', { op: 'update', type: 'task', id, fields: { title: 'B' }, reason: 'r' }), say('Done.')]);
    w.mind.perceive(message());
    await w.turns(1);
    const [first, second] = w.of('undo-offer');
    expect(w.of('item-state').find((e) => e.id === first.notice)).toMatchObject({ state: 'expired' });
    await w.mind.undo(first.notice);
    expect(h.store.record(id)!.fields.title).toBe('B');
    await w.mind.undo(second.notice);
    expect(h.store.record(id)!.fields.title).toBe('A');
  });

  it('always asks before deleting a user record; Allow deletes it once, Undo brings it back', async () => {
    const h = home();
    const id = usersTask(h);
    const w = wake(h, [call('c1', 'records.write', { op: 'delete', type: 'task', id, reason: 'It is done.' }), say('Delete it?'), say('Gone.')]);
    w.mind.perceive(message());
    await w.turns(1);
    const [ask] = w.of('consent-request');
    expect(ask.about).toMatchObject({ op: 'delete', title: 'Report' });
    expect(h.store.record(id)!.deletedAt).toBeNull();
    await w.mind.answer(ask.request, true);
    await w.turns(2);
    expect(h.store.record(id)!.deletedAt).not.toBeNull();
    const [offer] = w.of('undo-offer');
    await w.mind.undo(offer.notice);
    expect(h.store.record(id)).toMatchObject({ deletedAt: null, fields: { title: 'Report' } });
    expect(entries(h).at(-1)).toMatchObject({ actor: 'user', op: 'restore' });
  });

  it('asks before touching user records in turns the user did not start; her own are direct', async () => {
    const h = home();
    const id = usersTask(h);
    const write = h.tool('records.write');
    const quiet = () => ctx({ byMessage: false });
    expect(await write.run({ op: 'update', type: 'task', id, fields: { done: true }, reason: 'r' }, signal, quiet())).toMatchObject({ consent: { target: { kind: 'record', id } } });
    const made = await write.run({ op: 'create', type: 'task', fields: { title: 'Mine' }, reason: 'r' }, signal, quiet());
    expect(made.output).toContain('(yours)');
    const mine = made.output.split(' ')[2];
    expect(h.store.record(mine)!.owner).toBe('me');
    expect((await write.run({ op: 'update', type: 'task', id: mine, fields: { done: true }, reason: 'r' }, signal, quiet())).ok).toBe(true);
    expect((await write.run({ op: 'delete', type: 'task', id: mine, reason: 'r' }, signal, quiet())).undo).toBeDefined();
  });

  it('runs an allowed call after a restart that cut it off, and keeps open requests', async () => {
    const h = home();
    const id = usersTask(h);
    const files = memoryFiles();
    const clock = new ManualClock();
    const a = wake(h, [call('c1', 'records.write', { op: 'delete', type: 'task', id, reason: 'r' }), say('May I?')], files, clock);
    a.mind.perceive(message());
    await a.turns(1);
    const { request } = a.of('consent-request')[0];
    const idle = wake(h, [], files, clock);
    expect((await idle.mind.messages()).at(-1)).toMatchObject({ id: request, state: 'open' });
    const [ref] = await a.log.sessions();
    await a.log.append(ref, { t: 'consent-answer', at: new Date(clock.now()).toISOString(), request, granted: true });
    const b = wake(h, [say('Gone.')], files, clock);
    await b.mind.start();
    await b.turns(1);
    expect(h.store.record(id)!.deletedAt).not.toBeNull();
    const c = wake(h, [], files, clock);
    expect((await c.mind.messages()).map((m) => ('state' in m ? m.state : m.from))).toEqual(['user', 'her', 'allowed', 'her', 'open']);
    expect(entries(h).filter((e) => e.op === 'remove')).toHaveLength(1);
  });

  it('never applies one key twice, and rejects bad fields and filters in words', async () => {
    const h = home();
    const w: HerWrite = { op: 'create', type: 'task', owner: 'user', fields: { title: 'Once' } };
    const first = h.store.act({ key: 'k', write: w });
    expect(h.store.act({ key: 'k', write: w })).toEqual(first);
    expect(h.store.act({ key: 'k', write: { ...w, fields: { title: 'Twice' } } })).toEqual({ ok: false, reason: 'duplicate' });
    expect(h.store.records({ type: 'task' }).total).toBe(1);
    expect(await h.tool('records.write').run({ op: 'create', type: 'task', fields: { colour: 'red' }, reason: 'r' }, signal, ctx())).toEqual({ ok: false, output: 'Unknown field colour' });
    expect(await h.tool('records.query').run({ type: 'task', where: { nope: 1 } }, signal, ctx())).toEqual({ ok: false, output: 'Unknown field nope' });
    expect((await h.tool('records.query').run({ type: 'task', where: { done: false } }, signal, ctx())).output).toMatch(/^1 found\n\S+ user \{"title":"Once","done":false,"important":false\}$/);
  });
});

it('says what is wrong with malformed ops', () => {
  const error = (ops: unknown) => (readOps(ops, 'p', exprParser) as { error: string }).error;
  expect(error([{ op: 'paint' }])).toContain('unknown op "paint"');
  expect(error([{ op: 'add', parent: 'root', at: { last: true }, node: { type: 'stack', id: 'x' } }])).toContain('needs an id like "new.1"');
  expect(error([{ op: 'move', node: 'a', at: {} }])).toContain('ops[0].at');
  expect(error([{ op: 'art.put', name: 'new.1', art: { base: [{ rows: 1 }] } }])).toContain('must be {w, h, legend, rows}');
  expect(error([{ op: 'set', node: 'a' }])).toContain('set needs "props"');
});

it('reads expressions, handlers, loops and conditions she wrote as text', () => {
  const r = readOps([
    { op: 'add', parent: 'root', at: { last: true }, node: {
      type: 'stack', id: 'new.1', for: '(task, i) in tasks', key: 'task.id', if: '!task.done', bind: { 'art-value': 'i + 1' },
      children: [{ type: 'button', id: 'new.2', text: 'Do {{ task.title }}!', on: { click: 'setDone(task.id, $event)' } }, { type: 'stack', id: 'new.3', else: true }],
    } },
    { op: 'bind', node: 'a', bind: { 'art-value': 'progress', gap: null } },
    { op: 'on', node: 'a', on: { click: 'save', tap: null } },
  ], 'p', exprParser);
  expect(r).toMatchObject({ ok: true, ops: [
    { node: { id: 'u.p.1', for: { each: 'task', index: 'i', in: { t: 'id', n: 'tasks' }, key: { t: 'mem' } }, if: { t: 'un', op: '!' }, bind: { artValue: { t: 'bin', op: '+' } },
      children: [{ text: ['Do ', { e: { t: 'mem' } }, '!'], on: { click: { f: 'setDone' } } }, { else: true }] } },
    { bind: { artValue: { t: 'id', n: 'progress' }, gap: null } },
    { on: { click: { f: 'save', args: null }, tap: null } },
  ] });
  const error = (node: object) => (readOps([{ op: 'add', parent: 'root', at: { last: true }, node: { type: 'stack', id: 'new.1', ...node } }], 'p', exprParser) as { error: string }).error;
  expect(error({ bind: { gap: 'a =' } })).toContain('node.bind.gap');
  expect(error({ bind: { gap: { t: 'id', n: 'a' } } })).toContain('written as a string');
  expect(error({ on: { click: 'a + b' } })).toContain('must name a function');
  expect(error({ text: '{{ x.constructor }}' })).toContain('not allowed');
  expect(error({ for: 'tasks', key: 'id' })).toContain('item in list');
  expect(error({ for: 'a in b' })).toContain('needs a key');
  expect(error({ vIf: 'a' })).toContain('no field "vIf"');
});

it('refuses names, events and else branches the room does not have', async () => {
  const h = home();
  const run = (ops: unknown) => h.tool('room.change').run({ room: 'board', base: 1, ops, reason: 'r' }, signal, ctx());
  expect((await run([{ op: 'text', node: 'a', text: '{{ nope }}' }])).output).toContain('this room has no "nope" here');
  expect((await run([{ op: 'on', node: 'root', on: { click: 'go' } }])).output).toContain('stack has no event "click"');
  h.history.change({ room: 'board', base: 1, actor: 'user', size: 'small', patch: { id: 'x', ops: [{ op: 'hide', node: 'd', hidden: false }] } });
  expect((await h.tool('room.change').run({ room: 'board', base: h.history.head('board').version, ops: [{ op: 'add', parent: 'root', at: { first: true }, node: { type: 'stack', id: 'new.1', else: true } }], reason: 'r' }, signal, { ...ctx(), turn: 'other' })).output).toContain('must follow a sibling');
  const ok = await h.tool('room.change').run({ room: 'board', base: h.history.head('board').version, ops: [{ op: 'text', node: 'a', text: 'At {{ $sky.hour }}' }], reason: 'r' }, signal, { ...ctx(), turn: 'third' });
  expect(ok.ok).toBe(true);
});

describe('pages', () => {
  const run = (h: Home, args: unknown) => h.tool('room.change').run(args, signal, ctx());
  const detail = { op: 'page.add', name: 'detail', node: { type: 'page', id: 'new.1', children: [{ type: 'text-frame', id: 'new.2', text: 'Letters: {{ params.id.length }}' }] } };
  const opener = { op: 'add', parent: 'root', at: { last: true }, node: { type: 'button', id: 'new.3', text: 'Open', on: { click: 'open' } } };
  const script = { op: 'script', script: "function open() { room.push('detail', { id: 'x7' }) }" };

  it('adds a page that her code opens with params, and tries it with them', async () => {
    const h = home();
    const res = await run(h, { ...change(1, [detail, opener, script]), tells: 'Open shows the details.' });
    expect(res.ok).toBe(true);
    expect(h.history.head('board').document.pages.map((p) => p.name)).toEqual(['main', 'detail']);
  });

  it('warns about a page nothing opens and a page that is not there, and refuses a page that fails without its params', async () => {
    const h = home();
    expect((await run(h, { ...change(1, [detail, opener, script]), tells: 'Open shows the details.' })).ok).toBe(true);
    const renamed = await run(h, change(2, [{ op: 'page.rename', name: 'detail', to: 'item' }]));
    expect(renamed.ok).toBe(false);
    expect(renamed.output).toMatch(/opens page "detail", which the room does not have/);
    expect(renamed.output).toMatch(/page item does not open/);
    const lonely = await run(h, change(2, [{ op: 'page.add', name: 'about', node: { type: 'page', id: 'new.1', children: [{ type: 'text-frame', id: 'new.2', text: 'Hello' }] } }]));
    expect(lonely.ok).toBe(true);
    expect(lonely.output).toMatch(/no control that was tried opens page about/);
  });

  it('refuses the first page and page ops from the user', async () => {
    const h = home();
    expect((await run(h, change(1, [{ op: 'page.remove', name: 'main' }]))).output).toMatch(/not-allowed/);
    const user = h.history.change({ room: 'board', actor: 'user', size: 'small', base: 1,
      patch: { id: 'p1', ops: [{ op: 'page.add', name: 'x', node: { type: 'page', id: 'u.p1.1' } }] } });
    expect(user).toMatchObject({ ok: false, reason: 'not-allowed' });
  });
});

describe('rooms of her own', () => {
  const art = { grain: 'block', base: [{ w: 2, h: 2, legend: { a: 'wool:mint' }, rows: ['aa', 'aa'] }] };
  const ops = [
    { op: 'art.put', name: 'new.1', art },
    { op: 'add', parent: 'page', at: { last: true }, node: { type: 'text-frame', id: 'new.2', text: 'A quiet garden' } },
  ];
  const create = (over: Record<string, unknown> = {}) => ({ room: 'garden', base: 0, ops, reason: 'somewhere calm', create: { title: 'Garden', icon: 'new.1', dock: true }, ...over });
  const run = (h: Home, args: unknown, c = ctx()) => h.tool('room.change').run(args, signal, c);

  it('builds a room behind consent, as version 1, into the dock', async () => {
    const h = home();
    const c = ctx();
    const asked = await run(h, create(), c);
    if (!asked.consent) throw new Error(asked.output);
    expect(asked).toMatchObject({ ok: false, consent: { question: 'somewhere calm', about: { kind: 'room', room: 'garden', act: 'build', title: 'Garden' }, target: { kind: 'room', room: 'garden', base: 0 } } });
    expect(h.history.existingHead('garden')).toBeFalsy();
    const allowed = { ...c, consented: asked.consent!.target };
    const done = await run(h, create(), allowed);
    expect(done).toMatchObject({ ok: true, undo: { action: { kind: 'build', room: 'garden' } } });
    expect(done.output).toMatch(/garden is built, at version 1[\s\S]*in the dock/);
    const head = h.history.head('garden');
    expect(head.document).toMatchObject({ title: 'Garden', icon: `u.${c.key}.1` });
    expect(h.history.history('garden')).toMatchObject([{ version: 1, actor: 'her', kind: 'create' }]);
    expect(h.docked).toEqual(['board', 'garden']);
    // A call run again after a restart finds its room built.
    expect((await run(h, create(), allowed)).ok).toBe(true);
    const deeds = createDeeds(h.store, h.history);
    expect(deeds.valid(asked.consent!.target)).toBe(false);
    expect(deeds.undoState({ kind: 'build', room: 'garden' })).toEqual({ state: 'open' });
    expect(deeds.undo('n1', { kind: 'build', room: 'garden' }, false)).toBe(true);
    expect(deeds.undoState({ kind: 'build', room: 'garden' })).toEqual({ state: 'undone' });
  });

  it('refuses a taken id, a draft, a base other than 0, no title and a failing room', async () => {
    const h = home();
    expect((await run(h, create({ room: 'board' }))).output).toMatch(/already/);
    expect((await run(h, create({ draft: 'new' }))).output).toMatch(/cannot be a draft/);
    expect((await run(h, create({ base: 1 }))).output).toMatch(/base 0/);
    expect((await run(h, create({ create: { title: ' ' } }))).output).toMatch(/needs "title"/);
    expect((await run(h, create({ room: 'Bad' }))).output).toMatch(/lowercase/);
    const big = { grain: 'block', base: [{ w: 17, h: 1, legend: { a: 'wool:mint' }, rows: ['a'.repeat(17)] }] };
    expect((await run(h, create({ ops: [{ ...ops[0], art: big }, ops[1]] }), ctx({ turn: 't2' }))).output).toMatch(/Not built:[\s\S]*room.set/);
  });

  it('removes a room she built behind consent, and arranges the dock', async () => {
    const h = home();
    const c = ctx();
    const asked = await run(h, create(), c);
    await run(h, create(), { ...c, consented: asked.consent!.target });
    const remove = h.tool('room.remove');
    expect((await remove.run({ room: 'board', reason: 'x' }, signal, ctx())).output).toMatch(/not a room you built/);
    const r = ctx();
    const ask = await remove.run({ room: 'garden', reason: 'not used' }, signal, r);
    expect(ask).toMatchObject({ consent: { about: { act: 'remove', title: 'Garden' }, target: { kind: 'room', room: 'garden', base: 1 } } });
    const gone = await remove.run({ room: 'garden', reason: 'not used' }, signal, { ...r, consented: ask.consent!.target });
    expect(gone).toMatchObject({ ok: true, undo: { action: { kind: 'remove', room: 'garden' } } });
    expect(h.history.existingHead('garden')).toBeFalsy();
    expect((await remove.run({ room: 'garden', reason: 'not used' }, signal, { ...r, consented: ask.consent!.target })).ok).toBe(true);
    const arranged = await h.tool('dock.arrange').run({ rooms: ['board'] }, signal, ctx());
    expect(arranged).toMatchObject({ ok: true, undo: { action: { kind: 'dock', now: ['board'] } } });
  });
});
