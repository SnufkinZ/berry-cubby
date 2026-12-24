/** Preparing a room nobody has asked for yet (docs/ui/design_world_engine.md §5.1): behind everything, and without a trace. */
import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { createEngine } from '../../engine/host/layer';
import { wasmCore } from '../../engine/__tests__/wasmCore';
import type { EngineCore, RoomPackage } from '../../engine/types';
import type { LogicMessage } from '../../protocol';
import { rooms } from './rooms/generated';

jest.setTimeout(30000);
const packages: Record<string, RoomPackage> = Object.fromEntries(Object.entries(rooms).map(([id, { artObjects: _a, ...pkg }]) => [id, pkg as RoomPackage]));
const source = { readArt: () => ({ grain: 'block' as const, base: [] }), resolve: (p: RoomPackage) => p, subscribe: () => () => undefined };
const instance = { page: 'main', params: {} };
const until = async (check: () => boolean) => {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};

/** The real engine, with every call to it written down. */
function setUp() {
  const wasm = wasmCore(), db = testDatabase(), calls: string[] = [];
  const names = new Map<number, string>();
  let next: string | undefined;
  const core: EngineCore = {
    async create(l) { const id = await wasm.core.create(l); names.set(id, next ?? 'live'); return id; },
    run(id, turn) { const t = JSON.parse(turn); calls.push(`${names.get(id)}:${t.kind === 'message' ? t.msg.type : t.kind}`); return wasm.core.run(id, turn); },
    destroy: (id) => wasm.core.destroy(id),
  };
  const store = new DataStore(() => db.connection);
  const engine = createEngine(core, packages, undefined, store, source);
  const live = engine.open({ id: 'world-today' });
  const log: LogicMessage[] = [];
  live.subscribe((m) => log.push(m));
  live.send({ type: 'pages', open: [{ instance: 'p1', ...instance }] });
  return { calls, engine, live, log, store, db, naming: (n?: string) => { next = n; }, stop: async () => { live.close(); await wasm.close(); db.close?.(); } };
}

it('lets a tap in between any two of its turns', async () => {
  const { calls, engine, live, log, naming, stop } = setUp();
  try {
    await until(() => log.some((m) => m.type === 'snapshot'));
    calls.length = 0;
    naming('ahead');
    const prepared = engine.prepare({ pkg: packages['world-her'], instance, sky: { hour: 12, daylight: 1 } });
    // Both are asked for before the first turn of either: the tap goes first although it came second.
    live.send({ type: 'event', node: 'p1/drink', event: 'click' });
    const result = await prepared;
    expect(result.ok).toBe(true);
    await until(() => calls.includes('live:event'));
    expect(calls.indexOf('live:event')).toBeLessThan(calls.indexOf('ahead:load'));
    expect(calls.filter((c) => c.startsWith('ahead'))).toEqual(['ahead:load', 'ahead:pages']);
  } finally { await stop(); }
});

it('says what the live room says, and leaves no state, no record and no message behind', async () => {
  const { engine, log, store, stop } = setUp();
  try {
    await until(() => log.some((m) => m.type === 'snapshot'));
    const messages = log.length, revision = store.revisionKey('world-her');
    const result = await engine.prepare({ pkg: packages['world-her'], instance, sky: { hour: 12, daylight: 1 } });
    if (!result.ok) throw new Error(result.detail);
    expect(store.load('world-her')).toBeFalsy();
    expect(store.revisionKey('world-her')).toBe(revision);
    expect(log).toHaveLength(messages);

    const room = engine.open({ id: 'world-her' });
    const said: LogicMessage[] = [];
    room.subscribe((m) => said.push(m));
    room.send({ type: 'pages', open: [{ instance: 'p1', ...instance }] });
    await until(() => said.some((m) => m.type === 'snapshot'));
    const snapshot = said.find((m) => m.type === 'snapshot')!;
    const plain = (nodes: Iterable<{ id: string; type: string }>, prefix: string) => [...nodes].map((n) => JSON.parse(JSON.stringify(n).split(prefix).join('')))
      .filter((n) => n.artValue === undefined).sort((a, b) => a.id.localeCompare(b.id));
    expect(plain(result.nodes.values(), 'trial/')).toEqual(plain((snapshot as Extract<LogicMessage, { type: 'snapshot' }>).nodes, 'p1/'));
    room.close();
  } finally { await stop(); }
});

it('says what a page was read from, and goes on when something else is written', async () => {
  const { engine, log, store, stop } = setUp();
  try {
    await until(() => log.some((m) => m.type === 'snapshot'));
    const today = packages['world-today'], write = (type: string) => { let told = false; return () => { if (!told) store.listeners.forEach((l) => l(new Set([type]))); told = true; }; };
    const other = await engine.prepare({ pkg: today, instance, turn: write('note') });
    if (!other.ok) throw new Error(other.detail);
    expect([...other.reads]).toEqual(['task']);
    expect(await engine.prepare({ pkg: today, instance, turn: write('task') })).toMatchObject({ ok: false, reason: 'stopped' });
    // The open room knows it of itself; one that is not open has nothing to say.
    await engine.idle!();
    expect([['world-today', 'task'], ['world-today', 'note'], ['world-her', 'task']].map(([room, type]) => engine.concerns!(room, new Set([type])))).toEqual([true, false, false]);
  } finally { await stop(); }
});

it('stops when nobody waits any more, or when a record changed meanwhile', async () => {
  const { calls, engine, live, log, naming, stop } = setUp();
  try {
    await until(() => log.some((m) => m.type === 'snapshot'));
    naming('ahead');
    calls.length = 0;
    expect(await engine.prepare({ pkg: packages['world-her'], instance, stopped: () => true })).toMatchObject({ ok: false, reason: 'stopped' });
    expect(calls).toEqual([]);

    // The room's own state is what it is prepared from; a tap there makes the result old.
    let turns = 0;
    const result = await engine.prepare({ pkg: packages['world-today'], instance, turn: () => {
      if (turns++ === 0) live.send({ type: 'event', node: 'p1/drink', event: 'click' });
    } });
    expect(result).toMatchObject({ ok: false, reason: 'stopped' });
  } finally { await stop(); }
});
