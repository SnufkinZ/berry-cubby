import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { createEngine } from '../../engine/host/layer';
import { wasmCore } from '../../engine/__tests__/wasmCore';
import { RoomHistory } from '../../history/RoomHistory';
import { openBlueprint } from '../../history/packages';
import type { PictureRequest } from '../../render/blocks/pagePicture';
import { buildBlueprint, compileRoom } from '../../template/compile';
import { createLook, grid } from '../look';
import { createTrialRender, variantFor } from '../trialRender';
import { fakeMeasurer } from './fakeMeasurer';

const wasm = wasmCore();
afterAll(() => wasm.close());

function setup() {
  const db = testDatabase();
  const store = new DataStore(() => db.connection);
  const history = new RoomHistory(store);
  const engine = createEngine(wasm.core, {}, undefined, store);
  const m = fakeMeasurer();
  const trial = createTrialRender({ expand: r => engine.expand(r), measurer: async () => m });
  const template = '<stack id="root"><text-frame id="n">{{ all ? all.total : 0 }} of {{ taps }}</text-frame><button id="add" @click="add">Add</button></stack>';
  const script = `const taps = useState('taps', 0)
const all = useQuery({ type: 'task' })
function add() { taps.value++; db.insert('task', { title: 'x' }) }`;
  const room = compileRoom(`<template blocks>${template}</template><script setup>${script}</script>`, 'board');
  openBlueprint(history, buildBlueprint({ ...room, data: { read: ['task'], write: ['task'] } }), true);
  const drawn: PictureRequest[] = [];
  const look = createLook({
    head: r => history.head(r), context: async () => m.context(), hour: () => 12,
    steps: (r, acts) => trial.steps({ room: r.room, document: r.document, instance: { page: r.page, params: {} }, variant: variantFor('current', m.context()) }, acts),
    draw: async r => { drawn.push(r); return 'data:,'; },
  });
  const said = (i: number) => drawn.at(-1)!.moments[i].texts.find(t => t.node === 'n')!.text;
  const tasks = () => store.records({ type: 'task' }).total;
  return { look, drawn, said, tasks };
}

it('shows the page before and after each act, with what the acts wrote, and writes nothing', async () => {
  const s = setup();
  const { text } = await s.look({ room: 'board', acts: [{ node: 'add' }, { node: 'add' }], shots: 2 });
  expect([0, 1, 2, 3].map(s.said)).toEqual(['0 of 0', '1 of 1', '2 of 2', '2 of 2']);
  expect(s.drawn[0].moments[3].at).toBe(2000);
  expect(text).toContain('1 before, 2 after add, 3 after add, 4 then 2 s');
  expect(s.tasks()).toBe(0);
});

it('draws a node larger than its page, at the asked hour', async () => {
  const s = setup();
  await s.look({ room: 'board' });
  await s.look({ room: 'board', node: 'add', hour: 20 });
  const [whole, part] = s.drawn;
  expect(part.px).toBeGreaterThan(whole.px);
  expect(part.crop.h).toBeLessThan(whole.crop.h);
  expect([whole.hour, part.hour]).toEqual([12, 20]);
});

it('says what is wrong', async () => {
  const { look } = setup();
  await expect(look({ room: 'board', node: 'zz' })).rejects.toThrow('No node "zz"');
  await expect(look({ room: 'board', acts: [{ node: 'n' }] })).rejects.toThrow('takes no tap');
  await expect(look({ room: 'board', shots: 10 })).rejects.toThrow('At most 9');
  await expect(look({ room: 'board', page: 'x' })).rejects.toThrow('No page');
  await expect(look({ room: 'board', region: { x: 900, y: 0, w: 2, h: 2 } })).rejects.toThrow('outside');
});

it('keeps pictures within their size', () => {
  for (const count of [1, 4, 9])
    for (const crop of [{ x: 0, y: 0, w: 130, h: 280 }, { x: 0, y: 0, w: 130, h: 3000 }, { x: 0, y: 0, w: 20, h: 12 }]) {
      const { cols, rows, px } = grid(count, crop, 3, 2);
      const w = cols * Math.ceil(crop.w * px) + (cols - 1) * 8, h = rows * Math.ceil(crop.h * px) + (rows - 1) * 8;
      expect(Math.max(w, h)).toBeLessThanOrEqual(2049);
      expect(w * h).toBeLessThanOrEqual(2_420_000);
      expect(cols * rows).toBeGreaterThanOrEqual(count);
    }
});
