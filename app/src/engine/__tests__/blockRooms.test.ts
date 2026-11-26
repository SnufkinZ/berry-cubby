import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { RoomHistory } from '../../history/RoomHistory';
import { hashObject } from '../../history/objects';
import { openBlueprint } from '../../history/packages';
import type { LogicMessage } from '../../protocol';
import { connectStore } from '../../render/adapter';
import { NodeStore } from '../../render/store';
import { buildBlueprint, compileRoom } from '../../template/compile';
import { createEngine } from '../host/layer';
import type { EngineCore, Result, Turn } from '../types';
import { wasmCore } from './wasmCore';

const source = `<template blocks>
<art name="sign"><sheet legend="a=planks:walnut" stretch="nine 1 1 1 1">
aaa
aaa
aaa
</sheet></art>
<art name="spare"><sheet legend="a=planks:walnut">a</sheet></art>
<canvas><input id="field" label="Title" skin="sign" v-model="draft" :art-value="draft.length"
  x="0" y="0" w="106" h="15" anchor="end"/></canvas>
</template><script setup>const draft = useState('draft', '')</script>`;

async function until(check: () => boolean) {
  const end = Date.now() + 6000;
  while (!check()) {
    if (Date.now() > end) throw Error('Timed out waiting for block room');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

it('installs A, reopens redrawn B from disk, resyncs a lost cache and rejects an invalid turn before commit', async () => {
  const blueprint = buildBlueprint(compileRoom(source, 'signs'));
  const a = blueprint.arts!.sign;
  const artB = { ...blueprint.artObjects![a], support: [] };
  const b = hashObject(artB);
  const dir = mkdtempSync(join(tmpdir(), 'room-art-'));
  const file = join(dir, 'room.sqlite');
  const field = 'p/field';

  function open() {
    const db = testDatabase(file);
    const store = new DataStore(() => db.connection);
    const history = new RoomHistory(store);
    const wasm = wasmCore();
    let injectFault = false;
    const core: EngineCore = { ...wasm.core, async run(id, raw) {
      const result = await wasm.core.run(id, raw);
      const turn: Turn = JSON.parse(raw);
      if (injectFault && turn.kind === 'message' && turn.msg.type === 'input') {
        injectFault = false;
        const candidate: Result = JSON.parse(result);
        if (!candidate.ok || candidate.out[0]?.type !== 'patch') throw Error('Expected candidate patch');
        candidate.out[0].upsert[0].skin = blueprint.arts!.spare;
        candidate.out[0].upsert[0].art = '0'.repeat(64);
        return JSON.stringify(candidate);
      }
      return result;
    }};
    const engine = createEngine(core, { signs: blueprint }, undefined, store, {
      resolve: p => openBlueprint(history, p, true),
      readArt: hash => history.readArt(hash),
      subscribe: (room, fn) => history.onChange((id, entry) => { if (id === room && entry.kind !== 'create') fn(); }),
    });
    const conn = engine.open({ id: 'signs' });
    const messages: LogicMessage[] = [];
    conn.subscribe(m => messages.push(m));
    const view = new NodeStore();
    const problems: string[] = [];
    const adapter = connectStore(conn, view, p => problems.push(p.code));
    adapter.pages([{ instance: 'p', page: 'main', params: {} }]);
    return { history, store, view, adapter, messages, problems, inject: () => { injectFault = true; },
      close: async () => { adapter.disconnect(); conn.close(); await wasm.close(); db.close(); } };
  }

  let run = open();
  try {
    await until(() => run.view.ready);
    expect(run.messages.map(m => m.type)).toEqual(['art','snapshot']);
    expect(run.view.blocks).toBe(true);
    expect(run.view.getArt(a)).toEqual(blueprint.artObjects![a]);
    expect(run.view.getNode(field)).toMatchObject({ skin: a, artValue: 0, cell: { anchor: 'end' } });
    expect(run.store.load('signs')?.hash).toBe(blueprint.hash);
    expect(run.history.change({ room: 'signs', base: 1, actor: 'her', size: 'small',
      patch: { id: run.history.requestId(), ops: [
        { op: 'art.put', name: 'sign', art: artB },
        { op: 'move', node: 'field', at: { cell: { x: 1, y: 1, w: 25, h: 15 } } },
      ] } }).ok).toBe(true);
    await until(() => run.view.getNode(field)?.skin === b);
    await run.close();
    run = open();
    await until(() => run.view.ready);
    expect(run.view.blocks).toBe(true);
    expect(run.view.getNode(field)).toMatchObject({ skin: b, cell: { x: 1, anchor: 'end' } });
    expect(run.messages[0]).toEqual({ type: 'art', arts: { [b]: artB } });
    run.view.clearArtCache();
    run.adapter.channel.input(field, 'abc');
    await until(() => run.messages.filter(m => m.type === 'snapshot').length === 2);
    expect(run.messages.map(m => m.type)).toEqual(['art','snapshot','patch','art','snapshot']);
    expect(run.problems).toEqual(['protocol']);
    expect(run.view.getArt(a)).toBeUndefined();
    expect(run.view.getArt(b)).toEqual(artB);
    expect(run.view.getNode(field)).toMatchObject({ artValue: 3, props: { value: 'abc' } });
    expect(run.view.getInputView(field)?.pending).toBe(false);
    const start = run.messages.length;
    run.inject();
    run.adapter.channel.input(field, 'refused');
    await until(() => run.messages.slice(start).some(m => m.type === 'problem'));
    expect(run.messages[start].type).toBe('problem');
    expect(run.view.getArt(blueprint.arts!.spare)).toBeUndefined();
    await until(() => run.messages.slice(start).some(m => m.type === 'snapshot'));
    expect(run.messages.slice(start).some(m => m.type === 'patch')).toBe(false);
    expect(run.view.getNode(field)).toMatchObject({ skin: b, props: { value: 'abc' } });
    expect(run.store.load('signs')?.checkpoint.state.draft).toBe('abc');
  } finally {
    await run.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
