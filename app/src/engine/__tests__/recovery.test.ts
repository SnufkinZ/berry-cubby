import { rooms } from '../../dev/rooms/generated';
import type { LogicConnection, LogicMessage, RenderMessage } from '../../protocol';
import { createEngine } from '../host/layer';
import { limits } from '../limits';
import type { EngineCore, Result, Turn } from '../types';
import { wasmCore } from './wasmCore';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}
const pages = (instance: string): RenderMessage => ({ type:'pages',open:[{ instance,page:'main',params:{} }] });
const flip = (instance: string): RenderMessage => ({ type:'event',node:instance+'/card',event:'click' });
const failure = JSON.stringify({ok:false, reason:'error', detail:'injected'});
type Snap = Extract<LogicMessage,{type:'snapshot'}>;
function observe(conn: LogicConnection) {
  const log: LogicMessage[] = [];
  const waiters = new Set<(msg: LogicMessage) => void>();
  conn.subscribe(m => { log.push(m); waiters.forEach(fn => fn(m)); });
  return { log, next<T extends LogicMessage['type']>(type: T, code?: string) {
    return new Promise<Extract<LogicMessage,{type:T}>>(resolve => {
      const fn = (m: LogicMessage) => {
        if (m.type !== type || (code && (m.type !== 'problem' || m.problem.code !== code))) return;
        waiters.delete(fn); resolve(m as Extract<LogicMessage,{type:T}>);
      };
      waiters.add(fn);
    });
  }};
}
function face(s: Snap) { return s.nodes.find(n=>n.props.role === 'display')?.text; }

it('yields between candidate page turns while the shell keeps replacing the open list', async () => {
  const wasm=wasmCore();
  let a: LogicConnection, b: LogicConnection;
  let changes=0, changesAtClick=-1;
  const core: EngineCore = { ...wasm.core, async run(id,raw) {
    const turn: Turn=JSON.parse(raw);
    const data=await wasm.core.run(id,raw);
    if (turn.kind==='message' && turn.msg.type==='pages' && turn.msg.open[0].instance.startsWith('a') && changes<4) {
      if (!changes) b.send(flip('b'));
      a.send(pages('a'+(++changes)));
    }
    if (turn.kind==='message' && turn.msg.type==='event') changesAtClick=changes;
    return data;
  }};
  const engine=createEngine(core,rooms);
  b=engine.open({id:'flashcards'});const B=observe(b);
  a=engine.open({id:'flashcards'});const A=observe(a);
  try {
    const live=B.next('snapshot');b.send(pages('b'));await live;
    const latest=A.next('snapshot');a.send(pages('a0'));
    expect((await latest).roots).toEqual({a4:'a4/n1'});
    expect(changesAtClick).toBe(1);
    expect(A.log.map(m=>m.type)).toEqual(['snapshot']);
  } finally {a.close();b.close();await wasm.close();}
});

it('lets a neighbor resume its committed card when another room fails to rebuild after shared core loss', async () => {
  const wasm=wasmCore(), gate=deferred(), entered=deferred();
  const ids = new Set<number>();
  let notify!: () => void, inFlight=false, lost=false, firstRecovery=true;
  const core: EngineCore = {
    onLoss(fn) {notify=fn;return ()=>{};},
    async create(l) {
      if (lost && firstRecovery) {firstRecovery=false;throw new Error('candidate unavailable');}
      const id=await wasm.core.create(l);ids.add(id);return id;
    },
    destroy(id) {if(ids.delete(id)) wasm.core.destroy(id);},
    async run(id,raw) {
      const data=await wasm.core.run(id,raw);
      if(inFlight) {inFlight=false;entered.resolve();await gate.promise;}
      return data;
    },
  };
  const engine=createEngine(core,rooms), a=engine.open({id:'flashcards'}), b=engine.open({id:'flashcards'});
  const A=observe(a),B=observe(b);
  try {
    const opens=Promise.all([A.next('snapshot'),B.next('snapshot')]);
    a.send(pages('a'));b.send(pages('b'));await opens;
    const back=B.next('patch');b.send(flip('b'));await back;
    inFlight=true;a.send(flip('a'));await entered.promise;
    const paused=A.next('problem','room_suspended'), restored=B.next('snapshot');
    lost=true;for(const id of [...ids])core.destroy(id);
    notify();gate.resolve();await paused;
    expect(face(await restored)).toEqual(['finding something good by chance']);
    expect(A.log.some(m=>m.type==='patch')).toBe(false);
    const front=B.next('patch');b.send(flip('b'));
    expect(await front).toMatchObject({upsert:expect.arrayContaining([expect.objectContaining({text:['serendipity']})])});
  } finally {gate.resolve();a.close();b.close();await wasm.close();}
});

it.each(['create','load','pages','snapshot'])('suspends atomically on candidate %s failure and coalesces Retry', async fault => {
  const wasm = wasmCore();
  let broken = false, retrying = false, attempts = 0;
  const entered = deferred(), release = deferred();
  const core: EngineCore = {
    destroy: wasm.core.destroy,
    async create(l) {
      attempts++;
      if (retrying) { entered.resolve(); await release.promise; }
      if (broken && fault === 'create') throw new Error('injected create failure');
      return wasm.core.create(l);
    },
    async run(id, json) {
      const turn: Turn = JSON.parse(json);
      if (broken && turn.kind === 'message' && turn.msg.type === 'event') return failure;
      if (broken && (turn.kind === 'load' ? fault === 'load' : turn.kind === 'message' && turn.msg.type === 'pages' && fault === 'pages')) return failure;
      const raw = await wasm.core.run(id,json);
      if (broken && fault === 'snapshot' && turn.kind === 'message') {
        const r: Result = JSON.parse(raw);
        if (r.ok && r.out[0]?.type === 'snapshot') r.out[0].roots = { wrong:'missing' };
        return JSON.stringify(r);
      }
      return raw;
    },
  };
  const c = createEngine(core,rooms).open({id:'flashcards'});
  const events = observe(c);
  try {
    const first = events.next('snapshot'); c.send(pages('p9')); await first;
    const commit = events.next('patch'); c.send(flip('p9')); await commit;
    broken = true;
    const paused = events.next('problem','room_suspended'); c.send(flip('p9')); await paused;
    expect(events.log.slice(2).every(m=>m.type === 'problem')).toBe(true);
    c.send(pages('p12'));
    broken = false; retrying = true;
    const recovered = events.next('snapshot');
    c.retry!(); c.retry!(); await entered.promise;
    const later = events.next('patch'); c.send(flip('p12'));
    release.resolve();
    const snap = await recovered;
    expect(snap.roots).toEqual({p12:'p12/n1'});
    expect(face(snap)).toEqual(['finding something good by chance']);
    await later;
    expect(attempts).toBe(3);
  } finally { release.resolve(); c.close(); await wasm.close(); }
});

it('removes superseded pages during recovery and lets a queued neighbor act before the rebuild', async () => {
  const wasm = wasmCore(), entered = deferred(), release = deferred();
  let intercepted = false;
  const core: EngineCore = { ...wasm.core, async run(id, raw) {
    const t: Turn = JSON.parse(raw);
    if (!intercepted && t.kind === 'message' && t.msg.type === 'event') {
      intercepted=true; entered.resolve(); await release.promise; return failure;
    }
    return wasm.core.run(id,raw);
  }};
  const l=createEngine(core,rooms), a=l.open({id:'flashcards'}), b=l.open({id:'flashcards'});
  const A=observe(a), B=observe(b);
  try {
    const opened=Promise.all([A.next('snapshot'),B.next('snapshot')]);
    a.send(pages('a'));b.send(pages('b'));await opened;
    const order: string[]=[];
    const restored=A.next('snapshot').then(s=>{order.push('restore');return s});
    const clicked=B.next('patch').then(()=>{order.push('neighbor')});
    a.send(flip('a'));await entered.promise;
    a.send(pages('old'));a.send(pages('latest'));b.send(flip('b'));release.resolve();
    const [snap]=await Promise.all([restored,clicked]);
    expect(snap.roots).toEqual({latest:'latest/n1'});
    expect(order).toEqual(['neighbor','restore']);
    const sync=A.next('snapshot');a.send({type:'resync'});await sync;
    expect(A.log.map(m=>m.type)).toEqual(['snapshot','problem','snapshot','snapshot']);
  } finally {release.resolve();a.close();b.close();await wasm.close();}
});

it('can retry a queue-limit suspension before initial allocation and drops a result after real close', async () => {
  const wasm=wasmCore(), entered=deferred(), release=deferred();
  let blocked=false;
  const core: EngineCore = { ...wasm.core, async run(id,raw) {
    const result=await wasm.core.run(id,raw);
    if (blocked) {entered.resolve();await release.promise;}
    return result;
  }};
  const engine=createEngine(core,rooms), c=engine.open({id:'flashcards'}), C=observe(c);
  try {
    c.send(pages('p'));
    const paused=C.next('problem','room_suspended');
    for(let i=0;i<=limits.queue;i++) c.send(flip('p'));
    await paused;
    const recovered=C.next('snapshot');c.retry!();await recovered;
    blocked=true;c.send(flip('p'));await entered.promise;
    c.close();blocked=false;release.resolve();
    const next=engine.open({id:'flashcards'}), fresh=observe(next).next('snapshot');
    next.send(pages('p'));expect(face(await fresh)).toEqual(['serendipity']);next.close();
    expect(C.log.filter(m=>m.type==='patch')).toEqual([]);
  } finally {release.resolve();c.close();await wasm.close();}
});
