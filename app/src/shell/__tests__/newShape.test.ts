/** An official room in the app's newest shape, with what was added to the old one (design_patch_log §5.9). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PatchOp } from '../../blocks/overlay';
import type { Art } from '../../blocks/types';
import { emptyRooms } from '../../data/__tests__/mockDevice';
import { createEngine } from '../../engine/host/layer';
import { wasmCore } from '../../engine/__tests__/wasmCore';
import { openBlueprint, packageFromDocument } from '../../history/packages';
import { buildBlueprint, compileRoom } from '../../template/compile';
import type { TreeNode } from '../../template/ast';
import { checkLayout } from '../../checker/layer3';
import { findingLine } from '../../checker/findings';
import { fakeMeasurer } from '../../view/__tests__/fakeMeasurer';
import { createTrialRender, variantFor } from '../../view/trialRender';
import { ROOM_PACKAGES } from '../config';
import { isHerScript, leaveNewShape, newShape, roomHistory, roomSource, takeNewShape } from '../roomHistory';

jest.mock('../../data/sqlite', () => jest.requireActual('../../data/__tests__/mockDevice').mockDevice());
// As on the phone: her code does not run there, the app's own does.
jest.mock('../../agent/tools/scriptSwitch', () => ({ SCRIPTS_ON: false }));

const old = buildBlueprint(compileRoom(readFileSync(join(__dirname, '../../history/__tests__/rooms/today-1.room'), 'utf8'), 'today'));
const art = (block: string): Art => ({ grain: 'block', base: [{ w: 6, h: 6, legend: { a: block }, rows: Array(6).fill('aaaaaa') }] });
const change = (id: string, ops: PatchOp[]) => {
  const r = roomHistory.change({ room: 'today', base: roomHistory.head('today').version, actor: 'her', size: 'small', patch: { id, ops } });
  expect(r).toMatchObject({ ok: true });
};
const all = () => roomHistory.head('today').document;
const find = (id: string, page = 'main') => {
  const look = (n: TreeNode): TreeNode | undefined => n.id === id ? n : n.children?.map(look).find(Boolean);
  return look(all().pages.find((p) => p.name === page)!.tree);
};

beforeEach(() => {
  emptyRooms();
  openBlueprint(roomHistory, old, true);
});

/** What she made in the author's Today: a sheet with habits above the notebook, a page behind one, and a drawing by the window. */
function habits() {
  const notebook = (function skinned(n: TreeNode): TreeNode | undefined { return n.props?.skin === 'notebook' ? n : n.children?.map(skinned).find(Boolean); })(all().pages[0].tree)!;
  const canvas = all().pages[0].tree.children![0];
  change('a', [
    { op: 'art.put', name: 'u.a.1', art: art('wool:mint') },
    { op: 'add', parent: 'task-flow', at: { before: notebook.id }, node: { type: 'stack', id: 'u.a.2', props: { skin: 'notebook', gap: 1 }, children: [
      { type: 'text-frame', id: 'u.a.3', text: ['日常习惯'] },
      { type: 'portal', id: 'u.a.4', props: { page: 'water' }, text: ['喝水｜每天 2 升'] },
    ] } },
    { op: 'add', parent: canvas.id, at: { cell: { x: 6, y: 31, w: 6, h: 6, from: 'chrome' } }, node: { type: 'stack', id: 'u.a.5', props: { art: 'u.a.1' } } },
  ]);
  change('b', [{ op: 'page.add', name: 'water', node: { type: 'page', id: 'u.b.1', children: [{ type: 'text-frame', id: 'u.b.2', text: ['每天 2 升，约 8 杯'] }] } }]);
}

it('offers the newest shape only to a room that began with another, and never puts it on by itself', () => {
  expect(newShape('today')).toEqual({ state: 'offered', left: 0 });
  expect(openBlueprint(roomHistory, ROOM_PACKAGES.today, true).hash).toBe(old.hash);
  expect(roomHistory.head('today').version).toBe(1);
  openBlueprint(roomHistory, ROOM_PACKAGES.me, false);
  expect(newShape('me')).toBeNull();
  expect(newShape('nowhere')).toBeNull();
});

it('takes the added sheet, page and drawing along, and gives everything back', () => {
  habits();
  const before = all();
  expect(takeNewShape('today')).toBe(true);
  const kept = find('kept')!;
  expect(kept.if).toBeUndefined();
  expect(kept.children!.map((n) => n.id)).toEqual(['u.a.2', 'kept-canvas']);
  expect(find('u.a.4')).toMatchObject({ props: { page: 'water' }, text: ['喝水｜每天 2 升'] });
  // It stood at row 31 under the old window; now it begins where its own place does.
  expect(find('u.a.5')!.cell).toEqual({ x: 6, y: 0, w: 6, h: 6 });
  expect(all().pages.map((p) => p.name)).toEqual(['main', 'add', 'water']);
  expect(find('u.b.2', 'water')).toBeDefined();
  // The old notebook was no part of the new room, so its drawing came with the sheet that wears it.
  expect(all().arts.notebook).toEqual(before.arts.notebook);
  expect(all().arts.lamp).not.toEqual(before.arts.lamp);

  expect(newShape('today')).toMatchObject({ state: 'taken', loses: false });
  expect(leaveNewShape('today')).toBe(true);
  expect(all()).toEqual(before);
  expect(newShape('today')).toEqual({ state: 'offered', left: 0 });
  expect(takeNewShape('today')).toBe(true);
  expect(find('u.a.2')).toBeDefined();
});

it('opens with the new code where hers may not run', () => {
  habits();
  takeNewShape('today');
  expect(isHerScript('today', all().script)).toBe(false);
  expect(roomSource.resolve(ROOM_PACKAGES.today).pages.map((p) => p.name)).toContain('water');
});

it('keeps two drawings of one name apart', () => {
  change('c', [{ op: 'add', parent: 'task-flow', at: { last: true }, node: { type: 'stack', id: 'u.c.1', props: { art: 'lamp' } } }]);
  const lamp = all().arts.lamp;
  takeNewShape('today');
  expect(find('u.c.1')!.props!.art).toBe('lamp-kept');
  expect(all().arts['lamp-kept']).toEqual(lamp);
  expect(all().arts.lamp).not.toEqual(lamp);
});

it('says how much cannot come along, and moves the rest', () => {
  habits();
  // It reads something the new room's code does not have.
  change('d', [{ op: 'add', parent: 'task-flow', at: { last: true }, node: { type: 'text-frame', id: 'u.d.1', text: [{ e: { t: 'id', n: 'gone' } }] } }]);
  expect(newShape('today')).toEqual({ state: 'offered', left: 1 });
  expect(takeNewShape('today')).toBe(true);
  expect(find('u.d.1')).toBeUndefined();
  expect(find('u.a.2')).toBeDefined();
});

it('warns that later changes go when the old look comes back, and does not touch a room that runs her code', () => {
  const before = all();
  takeNewShape('today');
  change('e', [{ op: 'set', node: 'add', props: { disabled: true } }]);
  expect(newShape('today')).toMatchObject({ state: 'taken', loses: true });
  expect(leaveNewShape('today')).toBe(true);
  expect(all()).toEqual(before);
  change('f', [{ op: 'script', script: all().script.replace('// The starter', '// My starter') }]);
  expect(newShape('today')).toEqual({ state: 'hers' });
  expect(takeNewShape('today')).toBe(false);
});

it('draws the new room with the habits in it, and keeps the state of the old one', async () => {
  habits();
  takeNewShape('today');
  const wasm = wasmCore();
  try {
    const engine = createEngine(wasm.core, {}, undefined, jest.requireMock('../../data/sqlite').deviceStore), m = fakeMeasurer();
    const trial = createTrialRender({ expand: (r) => engine.expand(r), measurer: async () => m });
    const seen = await trial.render({ room: 'today', document: all(), instance: { page: 'main', params: {} }, variant: variantFor('current', m.context()) });
    expect([...seen.labels.values()].map((l) => l.text)).toEqual(expect.arrayContaining(['日常习惯', '喝水｜每天 2 升', 'rooms.today.nothing_yet']));
    expect(checkLayout(seen, 'current', 'main').filter((f) => f.severity === 'error').map(findingLine)).toEqual([]);
    expect(packageFromDocument('today', all()).script).toBe(ROOM_PACKAGES.today.script);
  } finally {
    await wasm.close();
  }
});
