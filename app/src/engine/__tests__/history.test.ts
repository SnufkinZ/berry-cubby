import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { DataStore } from '../../data/store';
import { RoomHistory } from '../../history/RoomHistory';
import { openBlueprint, packageFromDocument } from '../../history/packages';
import { hashObject } from '../../history/objects';
import type { LogicMessage } from '../../protocol';
import { NodeStore } from '../../render/store';
import { rooms } from '../../rooms/generated';
import { buildBlueprint, compileRoom } from '../../template/compile';
import { herScript } from '../../template/script';
import { createEngine } from '../host/layer';
import { wasmCore } from './wasmCore';
import type { EngineCore, Turn } from '../types';

function fixture(wrap: (core: EngineCore) => EngineCore = (core) => core) {
  const wasm = wasmCore(),
    db = testDatabase(),
    store = new DataStore(() => db.connection),
    h = new RoomHistory(store);
  const engine = createEngine(wrap(wasm.core), rooms, undefined, store, {
    resolve: (p) => openBlueprint(h, p, p.id !== 'me'),
    readArt: (hash) => h.readArt(hash),
    subscribe: (room, fn) =>
      h.onChange((id, e) => {
        if (id === room && e.kind !== 'create') fn();
      }),
  });
  const c = engine.open({ id: 'today' }),
    log: LogicMessage[] = [],
    view = new NodeStore();
  c.subscribe((m) => {
    // Today is a block room: its art arrives before the snapshot that uses it.
    if (m.type === 'art') return view.receiveArt(m.arts);
    log.push(m);
    if (m.type === 'snapshot') view.applySnapshot(m);
    if (m.type === 'patch') view.applyPatch(m);
  });
  c.send({
    type: 'pages',
    open: [
      { instance: 'main', page: 'main', params: {} },
      { instance: 'sheet', page: 'add', params: {} },
    ],
  });
  const edit = () =>
    h.change({
      room: 'today',
      base: h.head('today').version,
      actor: 'her',
      size: 'small',
      patch: { id: h.requestId(), ops: [{ op: 'set', node: 'draft', props: { placeholder: 'Edited' } }] },
    });
  return {
    db,
    store,
    h,
    c,
    engine,
    log,
    view,
    edit,
    close: async () => {
      c.close();
      await wasm.close();
      db.close();
    },
  };
}
async function until(check: () => boolean) {
  const end = Date.now() + 6000;
  while (!check()) {
    if (Date.now() > end) throw Error('Timed out waiting for room');
    await new Promise((r) => setTimeout(r, 5));
  }
}
it('reloads Today at a turn boundary, keeps the add sheet and pending text, and submits exactly once', async () => {
  const f = fixture(),
    field = 'sheet/draft';
  try {
    await until(() => f.view.ready);
    const initial = f.log.find((m) => m.type === 'snapshot')!;
    if (initial.type !== 'snapshot') throw Error('No initial page snapshot');
    expect(f.store.load('today')?.hash).toBe(rooms.today.hash);
    const save = initial.nodes.find((n) => n.id.startsWith('sheet/') && n.type === 'button')!.id;
    f.view.localInput(field, 'first', 1);
    f.c.send({ type: 'input', node: field, value: 'first', seq: 1 });
    await until(() => !f.view.getInputView(field)?.pending);
    const snapshots: unknown[] = [];
    f.c.subscribe((m) => {
      if (m.type === 'snapshot')
        snapshots.push({ roots: m.roots, input: f.view.getInputView(field), acks: m.acks });
    });
    expect(f.edit().ok).toBe(true);
    f.view.localInput(field, 'kept draft', 2);
    f.c.send({ type: 'input', node: field, value: 'kept draft', seq: 2 });
    f.c.send({ type: 'event', node: save, event: 'click' });
    await until(() => f.log.some((m) => m.type === 'navigate'));
    expect(snapshots).toEqual([
      { roots: initial.roots, input: { local: 'kept draft', pending: true }, acks: { [field]: 1 } },
    ]);
    expect(
      f.db.connection
        .getAllSync('SELECT fields FROM records')
        .map((row) => JSON.parse((row as { fields: string }).fields).title),
    ).toEqual(['kept draft']);
    expect(f.log.filter((m) => m.type === 'problem')).toEqual([]);
    expect(f.store.load('today')?.hash).toBe(packageFromDocument('today', f.h.head('today').document).hash);
  } finally {
    await f.close();
  }
});
it('keeps the screen on a refused commit and suspends a failed upgrade until Retry reads the latest head', async () => {
  const f = fixture();
  try {
    await until(() => f.view.ready);
    const old = f.store.load('today');
    f.db.connection.execSync(
      "CREATE TRIGGER full BEFORE INSERT ON versions BEGIN SELECT RAISE(ABORT,'disk full'); END",
    );
    expect(f.edit).toThrow(expect.objectContaining({ code: 'data_unavailable' }));
    expect(f.h.head('today').version).toBe(1);
    expect(f.log.map((m) => m.type)).toEqual(['snapshot']);
    f.db.connection.execSync(
      "DROP TRIGGER full; CREATE TRIGGER fail_upgrade BEFORE UPDATE ON room_state BEGIN SELECT RAISE(ABORT,'upgrade failed'); END",
    );
    expect(f.edit().ok).toBe(true);
    await until(() => f.log.some((m) => m.type === 'problem' && m.problem.code === 'room_suspended'));
    expect(f.log.filter((m) => m.type === 'snapshot')).toHaveLength(1);
    expect(f.log.some((m) => m.type === 'problem' && m.problem.detail.includes('head reload'))).toBe(true);
    expect(f.store.load('today')).toEqual(old);
    expect(f.h.head('today').version).toBe(2);
    f.h.restore({ room: 'today', request: 'reset', to: { version: 1 } });
    f.db.connection.execSync('DROP TRIGGER fail_upgrade');
    f.c.retry!();
    await until(() => f.log.filter((m) => m.type === 'snapshot').length === 2);
    expect(f.store.load('today')?.hash).toBe(rooms.today.hash);
  } finally {
    await f.close();
  }
});
it('changes the whole-package hash when only art changes, then restores identical art bytes and identity', () => {
  const db = testDatabase(),
    h = new RoomHistory(new DataStore(() => db.connection));
  const { pages, script } = rooms.today,
    art = { grain: 'block' as const, base: [] };
  h.create({
    room: 'today',
    pinnable: true,
    blueprint: { id: 'today', hash: 'v1', document: { pages, script, arts: { jar: art } } },
  });
  const pkg = () => packageFromDocument('today', h.head('today').document);
  const first = pkg(),
    redraw = { ...art, grain: 'half' as const };
  h.change({
    room: 'today',
    base: 1,
    actor: 'her',
    size: 'small',
    patch: { id: 'art', ops: [{ op: 'art.put', name: 'jar', art: redraw }] },
  });
  expect(pkg().pages).toEqual(first.pages);
  expect(pkg().arts?.jar).toBe(hashObject(redraw));
  expect(pkg().hash).not.toBe(first.hash);
  h.undo({ room: 'today', request: 'undo', actor: 'user', size: 'small', base: 2, expect: 2 });
  expect(pkg()).toEqual(first);
  const h2 = new RoomHistory(new DataStore(() => db.connection));
  const fresh = { ...first, id: 'installed', artObjects: { [hashObject(art)]: art } };
  expect(openBlueprint(h2, fresh, true).arts).toEqual(first.arts);
  expect(h2.head('installed').document.arts).toEqual({ jar: art });
  db.close();
});

it('keeps queued input and submit when a superseded candidate fails during replay', async () => {
  let intercept = false,
    entered = false,
    release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = fixture((core) => ({
    ...core,
    async run(id, raw) {
      const turn: Turn = JSON.parse(raw);
      if (intercept && turn.kind === 'message' && turn.reconstructing) {
        intercept = false;
        entered = true;
        await gate;
        return JSON.stringify({ ok: false, reason: 'error', detail: 'superseded candidate' });
      }
      return core.run(id, raw);
    },
  }));
  try {
    await until(() => f.view.ready);
    const initial = f.log.find((m) => m.type === 'snapshot')!;
    if (initial.type !== 'snapshot') throw Error('Missing snapshot');
    const save = initial.nodes.find((n) => n.id.startsWith('sheet/') && n.type === 'button')!.id;
    intercept = true;
    f.edit();
    await until(() => entered);
    f.c.send({ type: 'input', node: 'sheet/draft', value: 'surviving edit', seq: 1 });
    f.c.send({ type: 'event', event: 'click', node: save });
    f.h.restore({ room: 'today', request: 'replace', to: { version: 1 } });
    release();
    await until(() => f.log.some((m) => m.type === 'navigate'));
    expect(f.log.filter((m) => m.type === 'problem')).toEqual([]);
    expect(f.db.connection.getAllSync("SELECT json_extract(fields,'$.title') AS title FROM records")).toEqual(
      [{ title: 'surviving edit' }],
    );
  } finally {
    release();
    await f.close();
  }
});

it('reconciles simultaneous upgrade writes from two live connections to the same room', async () => {
  const f = fixture(),
    other = f.engine.open({ id: 'today' }),
    seen: LogicMessage[] = [];
  other.subscribe((m) => seen.push(m));
  other.send({ type: 'pages', open: [{ instance: 'other', page: 'main', params: {} }] });
  try {
    await until(() => f.view.ready && seen.some((m) => m.type === 'snapshot'));
    f.edit();
    await until(() =>
      [f.log, seen].every((messages) => messages.filter((m) => m.type === 'snapshot').length === 2),
    );
    expect([...f.log, ...seen].filter((m) => m.type === 'problem')).toEqual([]);
    expect(f.store.load('today')?.hash).toBe(packageFromDocument('today', f.h.head('today').document).hash);
  } finally {
    other.close();
    await f.close();
  }
});

describe('a changed script and its state', () => {
  const A = `const n = useState('n', 1)
const shown = computed(() => n.value.toFixed(1))
function go() { n.value++ }`;
  const B = `const n = useState('n', 1)
const shown = computed(() => 'b' + (n.value.a ?? 0))
function go() { n.value = { a: (n.value.a ?? 0) + 5 } }`;
  const build = (script: string) => buildBlueprint(compileRoom(`<template><stack><text id="t">{{ shown }}</text><button id="b" @click="go">Go</button></stack></template><script setup>${script}</script>`, 'board'));

  function board() {
    const wasm = wasmCore(), db = testDatabase(), store = new DataStore(() => db.connection), h = new RoomHistory(store);
    const pkg = build(A);
    const engine = createEngine(wasm.core, { board: pkg }, undefined, store, {
      resolve: (p) => openBlueprint(h, p, true), readArt: (hash) => h.readArt(hash),
      subscribe: (room, fn) => h.onChange((_id, e) => { if (e.kind !== 'create') fn(); }),
    });
    const c = engine.open({ id: 'board' });
    const log: LogicMessage[] = [], view = new NodeStore();
    c.subscribe((m) => {
      log.push(m);
      if (m.type === 'snapshot') view.applySnapshot(m);
      if (m.type === 'patch') view.applyPatch(m);
    });
    c.send({ type: 'pages', open: [{ instance: 'p', page: 'main', params: {} }] });
    const shows = (text: string) => until(() => view.getNode('p/t')?.text?.join('') === text);
    const tap = () => c.send({ type: 'event', node: 'p/b', event: 'click' });
    const script = (code: string) => h.change({
      room: 'board', base: h.head('board').version, actor: 'her', size: 'small', patch: { id: h.requestId(), ops: [{ op: 'script', ...herScript(code) }] },
    });
    const step = (kind: 'undo' | 'redo') => h[kind]({
      room: 'board', request: h.requestId(), actor: 'user', size: 'small', base: h.head('board').version, expect: (kind === 'undo' ? h.canUndo('board') : h.canRedo('board'))!,
    });
    const problems = () => log.flatMap((m) => (m.type === 'problem' ? [m.problem.code] : []));
    return { store, h, c, shows, tap, script, step, problems, close: async () => { c.close(); await wasm.close(); db.close(); } };
  }

  it('sets state the old script cannot read aside, says so, and brings it back with its script', async () => {
    const f = board();
    try {
      await f.shows('1.0');
      f.script(B);
      await f.shows('b0');
      f.tap();
      await f.shows('b5');
      f.step('undo');
      await f.shows('1.0');
      expect(f.problems()).toEqual(['state_set_aside']);
      f.tap();
      await f.shows('2.0');
      f.step('redo');
      await f.shows('b5');
      f.step('undo');
      await f.shows('2.0');
      expect(f.problems()).toEqual(['state_set_aside']);
    } finally {
      await f.close();
    }
  });

  it('keeps every state when no state opens the script, and opens again after the code is taken back', async () => {
    const f = board();
    try {
      await f.shows('1.0');
      f.tap();
      await f.shows('2.0');
      f.script(`${A}; missing()`);
      await until(() => f.problems().includes('room_suspended'));
      expect(f.store.load('board')?.checkpoint.state).toEqual({ n: 2 });
      expect(f.h.restore({ room: 'board', request: f.h.requestId(), to: { code: 1 } }).ok).toBe(true);
      f.c.retry!();
      await f.shows('2.0');
    } finally {
      await f.close();
    }
  });

  it('restores only the code of a version, and keeps the picture made since', async () => {
    const f = board();
    try {
      await f.shows('1.0');
      f.script(B);
      f.h.change({ room: 'board', base: 2, actor: 'user', size: 'small', patch: { id: f.h.requestId(), ops: [{ op: 'text', node: 'b', text: ['Press'] }] } });
      f.h.restore({ room: 'board', request: f.h.requestId(), to: { code: 1 } });
      const { document } = f.h.head('board');
      expect(document.script).toBe(f.h.outcome({ room: 'board', redo: 1 }).script);
      expect(JSON.stringify(document.pages)).toContain('Press');
      expect(f.h.history('board').at(-1)).toMatchObject({ kind: 'restore', script: true, affectsHers: true });
    } finally {
      await f.close();
    }
  });
});
