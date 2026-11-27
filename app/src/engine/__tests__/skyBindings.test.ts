import { WARM_CABIN_SHADER } from '../../blocks/packs/warmCabinShader';
import { skyAt } from '../../blocks/shaderBuffers';
import { buildBlueprint, compileRoom } from '../../template/compile';
import type { LogicMessage } from '../../protocol';
import { createEngine } from '../host/layer';
import type { EngineCore, Turn } from '../types';
import { wasmCore } from './wasmCore';

async function until(check: () => boolean) {
  const limit = Date.now() + 4000;
  while (!check()) {
    if (Date.now() >= limit) throw Error('Timed out waiting for the room');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

it('binds the shared daylight in a script-free page and stops clock work on plain pages', async () => {
  const room = buildBlueprint(compileRoom(`<template blocks>
    <page name="main"><stack><text-frame id="lamp" :art-value="$sky.daylight &lt; 0.3 ? 1 : 0">{{ $sky.hour }} / {{ $sky.daylight }}</text-frame></stack></page>
    <page name="plain"><stack><text-frame id="plain">Unchanged</text-frame></stack></page>
    </template>`, 'sky'));
  const wasm = wasmCore();
  const turns: Turn[] = [];
  const core: EngineCore = { ...wasm.core, run(id, turn) {
    turns.push(JSON.parse(turn));
    return wasm.core.run(id, turn);
  } };
  const listeners = new Set<() => void>();
  let hour = 12;
  const clock = {
    read: () => hour,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  const setHour = (next: number) => { hour = next; listeners.forEach(fn => fn()); };
  const conn = createEngine(core, { sky: room }, undefined, undefined, undefined, clock).open({ id: 'sky' });
  const messages: LogicMessage[] = [];
  conn.subscribe(m => messages.push(m));
  const open = (page: string) => conn.send({ type: 'pages', open: [{ page, instance: 'p', params: {} }] });
  try {
    open('main');
    await until(() => messages.some(m => m.type === 'snapshot'));
    const snapshot = messages.find(m => m.type === 'snapshot')!;
    expect(snapshot.nodes.find(n => n.id === 'p/lamp')).toMatchObject({ artValue: 0 });
    expect(listeners.size).toBe(1);

    setHour(12);
    expect(turns.some(t => t.kind === 'sky')).toBe(false);
    setHour(23 + 1 / 60);
    await until(() => messages.some(m => m.type === 'patch'));
    const patch = messages.find(m => m.type === 'patch')!;
    expect(patch.upsert.find(n => n.id === 'p/lamp')).toMatchObject({ artValue: 1 });
    expect(turns.filter(t => t.kind === 'sky')).toEqual([
      expect.objectContaining({ sky: { hour, daylight: skyAt(WARM_CABIN_SHADER, hour).daylight } }),
    ]);
    open('plain');
    await until(() => listeners.size === 0 && messages.some(m => m.type === 'patch' && m.upsert.some(n => n.id === 'p/plain')));
    const count = turns.length;
    setHour(0);
    expect(turns).toHaveLength(count);
    const reopened = messages.length;
    open('main');
    await until(() => messages.slice(reopened).some(m => m.type === 'patch' && m.upsert.some(n => n.id === 'p/lamp' && n.artValue === 1)));
    expect(listeners.size).toBe(1);
    expect(messages.filter(m => m.type === 'problem')).toEqual([]);
  } finally {
    conn.close();
    await wasm.close();
  }
  expect(listeners.size).toBe(0);
});

it('reuses a non-sky expression while a sky expression updates, and still reacts to ordinary state', async () => {
  const room = buildBlueprint(compileRoom(`<template blocks><stack>
    <text-frame id="once">{{ read() }}</text-frame><text-frame id="time">{{ $sky.hour }}</text-frame>
    <button id="change" @click="change">Change</button><text-frame id="count">{{ count }}</text-frame>
  </stack></template><script setup>
  let calls = 0
  const count = useState('count', 0)
  function read() { return String(++calls) }
  function change() { count.value++ }
  </script>`, 'sky'));
  const wasm = wasmCore();
  const listeners = new Set<() => void>();
  let hour = 12;
  const conn = createEngine(wasm.core, { sky: room }, undefined, undefined, undefined, {
    read: () => hour,
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  }).open({ id: 'sky' });
  const messages: LogicMessage[] = [];
  conn.subscribe(m => messages.push(m));
  try {
    conn.send({ type: 'pages', open: [{ page: 'main', instance: 'p', params: {} }] });
    await until(() => messages.some(m => m.type === 'snapshot'));
    hour += 1 / 60;
    listeners.forEach(fn => fn());
    await until(() => messages.some(m => m.type === 'patch' && m.upsert.some(n => n.id === 'p/time')));
    expect(messages.filter(m => m.type === 'patch').flatMap(m => m.upsert.map(n => n.id))).toEqual(['p/time']);
    conn.send({ type: 'event', node: 'p/change', event: 'click' });
    await until(() => messages.some(m => m.type === 'patch' && m.upsert.some(n => n.id === 'p/count')));
    expect(messages.filter(m => m.type === 'problem')).toEqual([]);
  } finally {
    conn.close();
    await wasm.close();
  }
});

it('updates only chrome bindings for the changed page instance, including art values', async () => {
  const room = buildBlueprint(compileRoom(`<template blocks>
    <page name="main"><stack>
      <text-frame id="chrome" :art-value="$chrome.bottom">{{ $chrome.top }} / {{ $sky.hour }}</text-frame>
      <text-frame id="once">{{ read() }}</text-frame>
    </stack></page>
    <page name="plain"><text-frame id="plain">{{ read() }}</text-frame></page>
    </template><script setup>
    let calls = 0
    function read() { return String(++calls) }
    </script>`, 'chrome'));
  const wasm = wasmCore();
  const conn = createEngine(wasm.core, { chrome: room }, undefined, undefined, undefined, {
    read: () => 12, subscribe: () => () => {},
  }).open({ id: 'chrome' });
  const messages: LogicMessage[] = [];
  conn.subscribe(message => messages.push(message));
  const open = [
    { page: 'main', instance: 'p1', params: {}, chrome: { top: 18, bottom: 27 } },
    { page: 'main', instance: 'p2', params: {}, chrome: { top: 30, bottom: 4 } },
    { page: 'plain', instance: 'p3', params: {}, chrome: { top: 18, bottom: 4 } },
  ];
  try {
    conn.send({ type: 'pages', open });
    await until(() => messages.some(m => m.type === 'snapshot'));
    const snapshot = messages.find(m => m.type === 'snapshot')!;
    expect(snapshot.nodes.filter(n => n.id.endsWith('/chrome'))).toMatchObject([
      { id: 'p1/chrome', artValue: 27, text: [{ value: 18 }, ' / ', { value: 12 }] },
      { id: 'p2/chrome', artValue: 4, text: [{ value: 30 }, ' / ', { value: 12 }] },
    ]);
    conn.send({ type: 'pages', open: [
      { ...open[0], chrome: { top: 35, bottom: 28 } },
      open[1],
      { ...open[2], chrome: { top: 40, bottom: 4 } },
    ] });
    await until(() => messages.some(m => m.type === 'patch'));
    const patch = messages.find(m => m.type === 'patch')!;
    expect(patch.upsert.map(n => n.id)).toEqual(['p1/chrome']);
    expect(patch.upsert[0]).toMatchObject({ artValue: 28, text: [{ value: 35 }, ' / ', { value: 12 }] });
    expect(messages.filter(m => m.type === 'problem')).toEqual([]);
  } finally {
    conn.close();
    await wasm.close();
  }
});

it('acknowledges a chrome-only pages update without re-evaluating an unrelated binding', async () => {
  const room = buildBlueprint(compileRoom(`<template blocks>
    <text-frame id="label">{{ read() }}</text-frame>
    </template><script setup>
    let calls = 0
    function read() { return String(++calls) }
    </script>`, 'plain'));
  const wasm = wasmCore();
  const conn = createEngine(wasm.core, { plain: room }).open({ id: 'plain' });
  const messages: LogicMessage[] = [];
  conn.subscribe(message => messages.push(message));
  const send = (top: number) => conn.send({
    type: 'pages', open: [{ page: 'main', instance: 'p1', params: {}, chrome: { top, bottom: 4 } }],
  });
  try {
    send(18);
    await until(() => messages.some(m => m.type === 'snapshot'));
    send(33);
    await until(() => messages.some(m => m.type === 'patch'));
    expect(messages.find(m => m.type === 'patch')).toEqual({ type: 'patch', rev: 1, upsert: [], remove: [] });
  } finally {
    conn.close();
    await wasm.close();
  }
});
