import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { RoomHistory } from '../../history/RoomHistory';
import { EMPTY_ROOM } from '../../history/emptyRoom';
import { openBlueprint, packageFromDocument } from '../../history/packages';
import { createEngine } from '../../engine/host/layer';
import { wasmCore } from '../../engine/__tests__/wasmCore';
import { connectStore } from '../../render/adapter';
import { NodeStore } from '../../render/store';
import { buildBlueprint, compileRoom } from '../../template/compile';
import { wallAt } from '../wallArt';
import { RAINY_NIGHT } from './rainyNight';

async function until(check: () => boolean) {
  const end = Date.now() + 6000;
  while (!check()) {
    if (Date.now() > end) throw Error('Timed out waiting for the room');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

it('draws a music node as a tap area holding its wall, sized by its cell (design_music §4.4)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-room-'));
  const db = testDatabase(join(dir, 'room.sqlite'));
  const store = new DataStore(() => db.connection);
  const history = new RoomHistory(store);
  const wasm = wasmCore();
  try {
    expect(history.build({ room: 'song', title: 'Song', consent: true, patch: { id: 'mw', ops: [
      { op: 'score.put', name: 'u.mw.1', abc: RAINY_NIGHT },
      { op: 'add', parent: 'page', at: { last: true }, node: { type: 'canvas', id: 'u.mw.3', props: { rows: 24 } } },
      { op: 'add', parent: 'u.mw.3', at: { cell: { x: 1, y: 4, w: 30, h: 14 } }, node: { type: 'music', id: 'u.mw.2', props: { score: 'u.mw.1' } } },
    ] } })).toEqual({ ok: true, version: 1 });
    const engine = createEngine(wasm.core, { song: packageFromDocument('song', EMPTY_ROOM) }, undefined, store, {
      resolve: (p) => openBlueprint(history, p, true),
      readArt: (hash) => history.readArt(hash),
      subscribe: () => () => {},
    });
    const conn = engine.open({ id: 'song' });
    const messages: unknown[] = [];
    conn.subscribe((m) => messages.push(m));
    const view = new NodeStore();
    const problems: string[] = [];
    const adapter = connectStore(conn, view, (p) => problems.push(p.code));
    adapter.pages([{ instance: 'p', page: 'main', params: {} }]);
    await until(() => view.ready || messages.some((m) => (m as { type: string }).type === 'error')).catch(() => undefined);
    expect({ problems, errors: messages.filter((m) => (m as { type: string }).type !== 'art' && (m as { type: string }).type !== 'snapshot') }).toEqual({ problems: [], errors: [] });
    const wall = view.getNode('p/u.mw.2');
    expect(wall).toMatchObject({ type: 'tap-area', cell: { w: 30, h: 14 } });
    const art = view.getArt(wall!.art!);
    expect(art?.base[0]).toMatchObject({ w: 30, h: 14 });
    expect(wallAt('song', wall!.id)).toMatchObject({ score: 'u.mw.1', title: 'Rainy Night', layout: { room: 'song', score: 'u.mw.1' } });
    adapter.disconnect();
    conn.close();
  } finally {
    await wasm.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

it('tells a room’s code which of its scores plays, and when it stops (design_music §4.6)', async () => {
  const room = buildBlueprint(compileRoom(`<template blocks><stack><text-frame id="now">{{ shown }}</text-frame></stack></template><script setup>
    const shown = computed(() => music.playing.value ?? 'nothing')
    </script>`, 'player'));
  let playing: string | null = 'u.s.1';
  const listeners = new Set<() => void>();
  const feed = { read: (r: string) => (r === 'player' ? playing : null), subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); } };
  const wasm = wasmCore();
  try {
    const engine = createEngine(wasm.core, { player: room }, undefined, undefined, {
      resolve: (p) => p, subscribe: () => () => {}, readArt: (h) => room.artObjects![h],
    }, undefined, feed);
    const conn = engine.open({ id: 'player' });
    const view = new NodeStore();
    const problems: string[] = [];
    const adapter = connectStore(conn, view, (p) => problems.push(`${p.code}: ${p.detail}`));
    adapter.pages([{ instance: 'p', page: 'main', params: {} }]);
    const text = () => view.getNode('p/now')?.text?.join('');
    await until(() => view.ready || problems.length > 0).catch(() => undefined);
    expect({ problems, text: text() }).toEqual({ problems: [], text: 'u.s.1' });
    playing = null;
    listeners.forEach((l) => l());
    await until(() => text() === 'nothing');
    expect(listeners.size).toBe(1);
    adapter.disconnect();
    conn.close();
    expect(listeners.size).toBe(0);
  } finally {
    await wasm.close();
  }
}, 30000);
