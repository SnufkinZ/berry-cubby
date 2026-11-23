import { rooms } from '../../dev/rooms/generated';
import type { LogicConnection, LogicLayer, LogicMessage, RenderMessage } from '../../protocol';
import { createEngine } from '../host/layer';
import { createInterimLogicLayer, type CompiledRoom } from '../../logic/__tests__/fixtures/interim';
import { playFlashcards } from './flashcards.contract';
import { wasmCore } from './wasmCore';

const page: RenderMessage = { type: 'pages', open: [{ instance: 'p1', page: 'main', params: {} }] };
const event = (id: string): RenderMessage => ({ type: 'event', node: 'p1/' + id, event: 'click' });
function observe(c: LogicConnection) {
  const log: LogicMessage[] = [];
  let ready: ((m: LogicMessage) => void) | undefined;
  c.subscribe(m => { log.push(m); ready?.(m); });
  return {
    log,
    async send(msg: RenderMessage, type: LogicMessage['type']) {
      let timer: ReturnType<typeof setTimeout>;
      const p = new Promise<LogicMessage>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('No ' + type + ' after ' + JSON.stringify(msg))), 2500);
        ready = m => { if (m.type === type) resolve(m); };
      });
      c.send(msg);
      try { return await p; } finally { clearTimeout(timer!); ready = undefined; }
    },
  };
}

it('matches the complete reference transcript through the real WebAssembly core', async () => {
  const wasm = wasmCore();
  try {
    const room = rooms.flashcards;
    const setup = new Function('__api', '__props', room.script) as CompiledRoom['setup'];
    const expected = await playFlashcards(createInterimLogicLayer({ flashcards: { ...room, setup } }));
    expect(await playFlashcards(createEngine(wasm.core, rooms))).toEqual(expected);
  } finally { await wasm.close(); }
});

it.each(['reminders','scoreboard','scene'] as const)('preserves the %s room transcript through its first edit and resync', async name => {
  const wasm = wasmCore();
  const room = rooms[name];
  async function record(layer: LogicLayer) {
    const c = layer.open({id:name}), view = observe(c);
    try {
      const first = await view.send(page,'snapshot');
      if (first.type !== 'snapshot') throw new Error('missing room');
      const input = first.nodes.find(n => n.type === 'input');
      if (input) {
        await view.send({type:'input',node:input.id,value:'practice',seq:1},'patch');
        await view.send({type:'event',node:input.id,event:'submit'},'patch');
      } else {
        const plant = first.nodes.find(n => n.type==='card' && n.events?.includes('click'))!;
        await view.send({type:'event',node:plant.id,event:'click'},'patch');
      }
      await view.send({type:'resync'},'snapshot');
      return view.log;
    } finally { c.close(); }
  }
  try {
    const setup = new Function('__api','__props',room.script) as CompiledRoom['setup'];
    const expected = await record(createInterimLogicLayer({[name]:{...room,setup}}));
    expect(await record(createEngine(wasm.core,rooms))).toEqual(expected);
  } finally { await wasm.close(); }
});

it.each([
  ['Test rollback', 'rooms.fault_throw', 'engine_error'],
  ['Deadline', 'rooms.fault_timeout', 'engine_timeout'],
  ['Cumulative allocation', 'rooms.fault_memory', 'engine_memory'],
  ['Stack', 'rooms.fault_stack', 'engine_stack'],
])('%s discards effects, recovers the room and preserves a neighbor', async (_, label, code) => {
  const wasm = wasmCore();
  const engine = createEngine(wasm.core, rooms);
  const a = engine.open({ id: 'faults' }), b = engine.open({ id: 'flashcards' });
  const A = observe(a), B = observe(b);
  try {
    const [before] = await Promise.all([A.send(page, 'snapshot'), B.send(page, 'snapshot')]);
    if (before.type !== 'snapshot') throw new Error('expected snapshot');
    const bad = before.nodes.find(n => n.text?.some(v => typeof v === 'object' && v.kind === 't' && v.key === label))!;
    const [after, flip] = await Promise.all([
      A.send({ type: 'event', node: bad.id, event: 'click' }, 'snapshot'), B.send(event('card'), 'patch'),
    ]);
    expect(after).toEqual(before);
    expect(A.log.map(m => m.type === 'problem' ? m.problem.code : m.type)).toEqual(['snapshot', code, 'snapshot']);
    expect(A.log[1]).toMatchObject({ problem: { detail: expect.stringContaining(`event [faults @ ${rooms.faults.hash}]`) } });
    expect(B.log.map(m => m.type)).toEqual(['snapshot', 'patch']);
    expect(flip).toMatchObject({ upsert: expect.arrayContaining([expect.objectContaining({ text: ['finding something good by chance'] })]) });
  } finally { a.close(); b.close(); await wasm.close(); }
});
