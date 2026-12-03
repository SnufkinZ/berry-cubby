import { compileRoom } from '../../template/compile';
import type { LogicMessage, RenderNode } from '../../protocol';
import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { createEngine } from '../host/layer';
import type { RoomPackage } from '../types';
import { wasmCore } from './wasmCore';

function room(template: string, script: string, id = 'trial-room'): RoomPackage {
  const c = compileRoom('<template>' + template + '</template><script setup>' + script + '</script>', id);
  return { format: 1, id, pages: c.pages, hash: id + template + script, data: { read: [], write: ['task'] },
    script: 'const { db, useState, useRecord, useQuery, computed, watch }=__api;\n' + script + '\nreturn {' + c.bindings.join(',') + '}' };
}
async function until(check: () => boolean) {
  const deadline = Date.now() + 6000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Room did not reach the expected state');
    await new Promise(r => setTimeout(r, 10));
  }
}
const strip = (prefix: string, nodes: Iterable<RenderNode>) =>
  [...nodes].map(n => JSON.parse(JSON.stringify(n).split(prefix + '/').join('')) as RenderNode).sort((a, b) => a.id.localeCompare(b.id));

const SCRIPT = `
  const count=useState('count',1)
  const tasks=useQuery({type:'task'})
  function label(name){ return name + ' x' + count.value }
  const total=computed(()=>String(tasks.value?.total ?? -1))
  function go(){ count.value++; db.insert('task',{title:'t'+count.value}) }
`;
const TEMPLATE = '<stack><text id="who">{{ label(params.name) }}</text><text id="n">{{ total }}</text><button id="go" @click="go">Go</button></stack>';

it('expands a page instance like the screen does, from committed state, and changes nothing', async () => {
  const wasm = wasmCore(), db = testDatabase();
  const store = new DataStore(() => db.connection);
  const pkg = room(TEMPLATE, SCRIPT);
  const engine = createEngine(wasm.core, { [pkg.id]: pkg }, undefined, store);
  const live = engine.open({ id: pkg.id });
  const log: LogicMessage[] = [];
  live.subscribe(m => log.push(m));
  const instance = { page: 'main', params: { name: 'Ada' } };
  live.send({ type: 'pages', open: [{ instance: 'a', ...instance }] });
  const screen = () => {
    const nodes = new Map<string, RenderNode>();
    for (const m of log) {
      if (m.type === 'snapshot') { nodes.clear(); m.nodes.forEach(n => nodes.set(n.id, n)); }
      if (m.type === 'patch') { m.remove.forEach(id => nodes.delete(id)); m.upsert.forEach(n => nodes.set(n.id, n)); }
    }
    return nodes;
  };
  const text = (id: string) => screen().get('a/' + id)?.text?.join('');
  try {
    await until(() => text('who') === 'Ada x1' && text('n') === '0');
    const before = await engine.expand({ pkg, instance });
    if (!before.ok) throw new Error(before.detail);
    expect(strip('trial', before.nodes.values())).toEqual(strip('a', screen().values()));

    live.send({ type: 'event', node: 'a/go', event: 'click' });
    await until(() => text('who') === 'Ada x2' && text('n') === '1');
    const after = await engine.expand({ pkg, instance });
    if (!after.ok) throw new Error(after.detail);
    expect(after.revision).not.toBe(before.revision);
    expect(strip('trial', after.nodes.values())).toEqual(strip('a', screen().values()));

    // A candidate with another template and script expands with its own script.
    const candidate = room(TEMPLATE.replace('<button', '<text id="extra">{{ shout(params.name) }}</text><button'),
      SCRIPT + 'function shout(s){ return s.toUpperCase() + count.value }');
    const tried = await engine.expand({ pkg: candidate, instance });
    if (!tried.ok) throw new Error(tried.detail);
    expect(tried.nodes.get('trial/extra')?.text?.join('')).toBe('ADA2');
    expect(tried.revision).toBe(after.revision);

    // Nothing was committed or published by the trials.
    const messages = log.length;
    expect(store.revisionKey(pkg.id)).toBe(after.revision);
    live.send({ type: 'event', node: 'a/go', event: 'click' });
    await until(() => text('who') === 'Ada x3');
    expect(log.slice(messages).every(m => m.type === 'patch')).toBe(true);
  } finally {
    live.close();
    wasm.close();
  }
});

it('reports a failing candidate without touching the room', async () => {
  const wasm = wasmCore(), db = testDatabase();
  const store = new DataStore(() => db.connection);
  const pkg = room(TEMPLATE, SCRIPT);
  const engine = createEngine(wasm.core, { [pkg.id]: pkg }, undefined, store);
  const broken = room('<stack><text id="x">{{ boom() }}</text></stack>', 'function boom(){ throw new Error("nope") }');
  const result = await engine.expand({ pkg: { ...broken, id: pkg.id }, instance: { page: 'main', params: {} } });
  expect(result.ok).toBe(false);
  expect(store.load(pkg.id)).toBeNull();
  const fine = await engine.expand({ pkg, instance: { page: 'main', params: { name: 'Bo' } } });
  wasm.close();
  expect(fine.ok && fine.nodes.get('trial/who')?.text?.join('')).toBe('Bo x1');
});
