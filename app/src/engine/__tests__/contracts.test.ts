import { createHash } from 'node:crypto';
import { compileRoom } from '../../template/compile';
import { rooms } from '../../dev/rooms/generated';
import type { LogicMessage, RenderMessage } from '../../protocol';
import { NodeStore } from '../../render/store';
import { guest } from '../generated/guest';
import { createEngine } from '../host/layer';
import { limits } from '../limits';
import type { Checkpoint, EngineCore, Result, RoomPackage, Turn } from '../types';
import { wasmCore } from './wasmCore';

const pages: RenderMessage = { type: 'pages', open: [{ instance: 'detail7', page: 'main', params: { id: 42 } }] };
const now = '2020-02-29T23:30:00.000Z';
const pkg = (template: string, body: string): RoomPackage => {
  const c = compileRoom('<template>' + template + '</template><script setup>' + body + '</script>', 'test');
  const script = 'const { useState,computed,watch,t,fmt,room }=__api;\n' + c.setupBody + '\nreturn {' + c.bindings.join(',') + '};';
  const payload = { format: 1 as const, id: 'test', pages: c.pages, script };
  return { ...payload, hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
};
function load(room: RoomPackage, cp?: Checkpoint): Turn {
  return { kind: 'load', pkg: room, guest, props: {}, seed: 71, now, budgetMs: limits.loadMs, checkpoint: cp };
}
function message(msg: RenderMessage, reconstructing = false): Turn {
  return { kind: 'message', msg, now, budgetMs: limits.messageMs, reconstructing };
}
const click = (node: string): RenderMessage => ({ type: 'event', node: 'detail7/' + node, event: 'click' });
async function result(core: EngineCore, id: number, turn: Turn): Promise<Result> {
  return JSON.parse(await core.run(id, JSON.stringify(turn)));
}
async function success(core: EngineCore, id: number, turn: Turn) {
  const r = await result(core, id, turn);
  if (!r.ok) throw new Error(r.reason + ' ' + r.detail);
  return r;
}

it('removes dynamic compilation from the room API and freezes shared builtins in each realm', async () => {
  const wasm = wasmCore();
  const room = pkg('<text>Ready</text>', `
    const capabilities = useState('capabilities', [
      typeof globalThis.eval, typeof globalThis.Function,
      ...[function () {}, async function () {}, function* () {}, async function* () {}]
        .map(fn => typeof fn.constructor),
      Object.isFrozen(Object.prototype)
    ])
  `);
  try {
    const id = await wasm.core.create(limits);
    const ready = await success(wasm.core, id, load(room));
    expect(ready.checkpoint.state.capabilities).toEqual([...Array(6).fill('undefined'), true]);
  } finally { await wasm.close(); }
});

it('rejects a single allocation larger than the room heap budget', async () => {
  const wasm = wasmCore();
  const room = pkg('<button id="allocate" @click="allocate">Allocate</button>',
    `function allocate() { return new ArrayBuffer(${limits.memoryBytes + 1}) }`);
  try {
    const id = await wasm.core.create(limits);
    await success(wasm.core, id, load(room));
    await success(wasm.core, id, message(pages));
    expect(await result(wasm.core, id, message(click('allocate')))).toMatchObject({ ok: false, reason: 'memory' });
  } finally { await wasm.close(); }
});

it('commits watcher microtasks and their navigation before the patch and rejects unhandled rejections', async () => {
  const wasm = wasmCore();
  const source = pkg('<stack><text id="val">{{ y }}</text><button id="tap" @click="go">Go</button><button id="bad" @click="bad">Bad</button></stack>',
    "const x=useState('x',0); const y=useState('y',0); watch(x,()=>Promise.resolve().then(()=>{y.value++;room.back()})); function go(){x.value++} function bad(){Promise.reject(new Error('rejected'))}");
  try {
    const id = await wasm.core.create(limits);
    await success(wasm.core, id, load(source));
    await success(wasm.core, id, message(pages));
    const after = await success(wasm.core, id, message(click('tap')));
    expect(after.checkpoint.state.y).toBe(1);
    expect(after.out).toMatchObject([{ type: 'patch', upsert: [{ id: 'detail7/val' }] }]);
    expect(after.navigate).toEqual([{ type: 'navigate', from: 'detail7', action: 'back' }]);
    expect(await result(wasm.core, id, message(click('bad')))).toMatchObject({ ok: false, reason: 'error' });
  } finally { await wasm.close(); }
});

it('replays Date, plain state and the next seeded draw across a discarded turn', async () => {
  const wasm = wasmCore();
  const source = pkg('<stack><button id="go" @click="go">Go</button><button id="bad" @click="bad">Bad</button></stack>',
    "const s=useState('s',{dates:[new Date(),new Date(NaN)],literal:new Date().toISOString(), drawn:0, local:0,clicks:0}); const saved=s.value; let count=0; function go(){saved.clicks++;s.value.drawn=Math.random();s.value.local=++count;if(!(s.value.dates[0] instanceof Date))throw new Error('lost date')} function bad(){go();throw new Error('discard')}");
  try {
    const transcripts = [];
    for (let i = 0; i < 2; i++) {
      const id = await wasm.core.create(limits);
      const initial = await success(wasm.core,id,load(source));
      const opened = await success(wasm.core,id,message(pages));
      const committed = await success(wasm.core,id,message(click('go')));
      const control = await success(wasm.core,id,message(click('go')));
      transcripts.push([initial,opened,committed,control]);
      const cp = committed.checkpoint;
      expect(cp.dates).toEqual([['s','dates',0],['s','dates',1]]);
      expect(cp.state.s).toMatchObject({ dates:[Date.parse(now),null], literal:now });
      const bad = await result(wasm.core,id,message(click('bad')));
      expect(bad.ok).toBe(false);
      const candidate = await wasm.core.create(limits);
      await success(wasm.core,candidate,load(source,cp));
      await success(wasm.core,candidate,message(pages,true));
      const replay = await success(wasm.core,candidate,message(click('go')));
      expect(replay.checkpoint.random).toBe(control.checkpoint.random);
      expect(replay.checkpoint.state.s).toMatchObject({ clicks:2 });
      expect(replay.checkpoint.state.s).toEqual({ ...(control.checkpoint.state.s as object), local:1 });
      wasm.core.destroy(id); wasm.core.destroy(candidate);
    }
    expect(transcripts[0]).toEqual(transcripts[1]);
  } finally { await wasm.close(); }
});

it('commits a 600 KiB checkpoint beside a small patch under the provisional deadlines', async () => {
  const wasm = wasmCore();
  try {
    const source = pkg('<stack><text>{{ n }}</text><button id="go" @click="go">go</button></stack>',
      "const blob=useState('blob','x'.repeat(600*1024)); const n=useState('n',0);function go(){n.value++}");
    const id = await wasm.core.create(limits);
    await success(wasm.core,id,load(source));
    await success(wasm.core,id,message(pages));
    const turn = await success(wasm.core,id,message(click('go')));
    expect(turn.checkpoint.state.n).toBe(1);
    expect((turn.checkpoint.state.blob as string).length).toBe(614400);
    expect(turn.out).toMatchObject([{ type:'patch' }]);
  } finally { await wasm.close(); }
});

it('restores separate committed objects when setup initially aliases their paths', async () => {
  const wasm=wasmCore();
  const source=pkg('<stack><button id="go" @click="go">Go</button></stack>',
    "const s=useState('s',{a:{n:0},b:{n:0}});const a=s.value.a;s.value.b=a;function go(){a.n++;s.value.b={n:a.n+1}}");
  try {
    const id=await wasm.core.create(limits);
    await success(wasm.core,id,load(source));await success(wasm.core,id,message(pages));
    const cp=(await success(wasm.core,id,message(click('go')))).checkpoint;
    expect(cp.state.s).toEqual({a:{n:1},b:{n:2}});
    const candidate=await wasm.core.create(limits);
    await success(wasm.core,candidate,load(source,cp));
    const replay=await success(wasm.core,candidate,message(pages,true));
    expect(replay.checkpoint).toEqual(cp);
    const next=await success(wasm.core,candidate,message(click('go')));
    expect(next.checkpoint.state.s).toEqual({a:{n:2},b:{n:3}});
  } finally {await wasm.close();}
});

it('accepts both exact UTF-8 caps together and discards everything one byte over either cap', async () => {
  const wasm = wasmCore();
  const source: RoomPackage = {
    ...rooms.flashcards, id:'quota', pages:[{name:'main',tree:{type:'text',id:'label',text:[{e:{t:'id',n:'label'}}]}}],
    script: "const suffix='雪😀' + String.fromCharCode(34,10); __api.useState('pad', 'x'.repeat(__props.cp) + suffix);return {label:'z'.repeat(__props.out) + suffix};",
  };
  async function probe(cp: number, out: number) {
    const id = await wasm.core.create(limits);
    try {
      const start = load(source);
      if (start.kind !== 'load') throw new Error('expected load');
      const initial = await result(wasm.core,id,{...start,props:{cp,out}});
      return initial.ok ? await result(wasm.core,id,message(pages)) : initial;
    } finally { wasm.core.destroy(id); }
  }
  try {
    const tiny = await probe(0,0);
    if (!tiny.ok) throw new Error(tiny.detail);
    const cp = limits.checkpointBytes - Buffer.byteLength(JSON.stringify(tiny.checkpoint));
    const out = limits.effectsBytes - Buffer.byteLength(JSON.stringify({out:tiny.out,navigate:tiny.navigate}));
    const exact = await probe(cp,out);
    if (!exact.ok) throw new Error(exact.reason + ' ' + exact.detail);
    expect(Buffer.byteLength(JSON.stringify(exact.checkpoint))).toBe(limits.checkpointBytes);
    expect(Buffer.byteLength(JSON.stringify({out:exact.out,navigate:exact.navigate}))).toBe(limits.effectsBytes);
    for (const args of [[cp+1,0],[0,out+1]]) {
      const bad = await probe(args[0],args[1]);
      expect(bad).toEqual({ok:false,reason:'output',detail:expect.any(String)});
    }
  } finally { await wasm.close(); }
});

it.each([false,true])('settles failed input 7 and preserves a newer draft when queued=%s', async newer => {
  const wasm = wasmCore();
  const source = pkg('<input id="field" label="Value" v-model="field" @input="edit" />',
    "const field=useState('field','12');function edit(v){if(v==='123'){while(true){}}}");
  const engine = createEngine(wasm.core,{ test:source });
  const c = engine.open({ id:'test' });
  const store = new NodeStore();
  const id = 'detail7/field';
  const snapshots: { field: unknown; ack: number | undefined; draft: unknown }[] = [];
  try {
    const events: string[] = [];
    let ready!: () => void;
    const first = new Promise<void>(r => {ready=r});
    let done!: () => void;
    const last = new Promise<void>(r => {done=r});
    c.subscribe(m => {
      events.push(m.type === 'problem' ? m.problem.code : m.type);
      if (m.type === 'snapshot') {
        store.applySnapshot(m);
        snapshots.push({ field:store.getNode(id)?.props.value, ack:m.acks?.[id], draft:store.getInputView(id) });
        if (snapshots.length === 1) ready(); else if (!newer) done();
      } else if(m.type === 'patch') { store.applyPatch(m); done(); }
    });
    c.send(pages); await first;
    store.localInput(id,'123',7); c.send({type:'input', node:id, value:'123', seq:7});
    if (newer) { store.localInput(id,'1234',8); c.send({type:'input',node:id,value:'1234',seq:8}); }
    await last;
    expect(events).toEqual(['snapshot','engine_timeout','snapshot',...(newer ? ['patch'] : [])]);
    expect(snapshots[1]).toMatchObject({field:'12',ack:7,draft:{pending:newer}});
    if (newer) expect(snapshots[1].draft).toMatchObject({local:'1234'});
    expect(store.getInputView(id)?.pending).toBe(false);
  } finally { c.close(); await wasm.close(); }
});

it('only consults an external source when enabled and gives precedence to bundled rooms', async () => {
  const wasm = wasmCore();
  let enabled = false;
  const resolve = jest.fn(() => rooms.flashcards);
  const engine = createEngine(wasm.core, rooms, { enabled: () => enabled, resolve });
  async function first(id: string) {
    const c = engine.open({id});
    const p = new Promise<LogicMessage>(r => c.subscribe(r));
    c.send(pages);
    try { return await p; } finally { c.close(); }
  }
  try {
    expect(await first('external')).toMatchObject({type:'problem',problem:{code:'room_unavailable'}});
    expect(resolve).not.toHaveBeenCalled();
    enabled = true;
    expect(await first('flashcards')).toHaveProperty('type','snapshot');
    expect(resolve).not.toHaveBeenCalled();
    expect(await first('external')).toHaveProperty('type','snapshot');
    expect(resolve).toHaveBeenCalledWith('external');
  } finally { await wasm.close(); }
});
