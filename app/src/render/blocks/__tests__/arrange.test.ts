import { art1, tile } from '../../../blocks/build';
import { coverCells, type HitPiece, type TextBox } from '../../../blocks/hit';
import { WARM_CABIN } from '../../../blocks/packs/warmCabin';
import { makeSceneBuilder } from '../../../blocks/playback';
import { testDatabase } from '../../../data/__tests__/nodeSqlite';
import { DataStore } from '../../../data/store';
import { RoomHistory } from '../../../history/RoomHistory';
import { openBlueprint } from '../../../history/packages';
import { expandTree } from '../../../logic/expand';
import { arrangeRoom } from '../../../shell/arrangeRoom';
import { buildBlueprint, compileRoom } from '../../../template/compile';
import { arrangeTree, beginLift, dropMove, dropMoves, liftBoxes, pressTarget } from '../arrange';
import { layoutPage, type PageBox } from '../pageLayout';

function box(id: string, x: number, y: number, w: number, h: number): PageBox {
  return { id: 'p/' + id, x, y, w, h, content: { x, y, w, h } };
}
function fixture(source: string) {
  const db = testDatabase();
  const history = new RoomHistory(new DataStore(() => db.connection));
  const room = 'board';
  const pkg = openBlueprint(history, buildBlueprint(compileRoom('<template blocks>' + source + '</template>', room)), true);
  const failed = jest.fn();
  const arrangement = arrangeRoom({ history, room, page: 'main', params: {}, instance: 'p', failed, refused: () => {},
    check: async () => ({ ok: true, errors: [], warnings: [], advice: [], size: 'small', sizeReasons: [], checked: [] }) });
  const head = arrangement.read()!;
  const expanded = expandTree(head.tree, {}, {}, { instance: 'p', arts: pkg.arts });
  const tree = arrangeTree(head.tree, expanded.root, expanded.nodes, 'p');
  function undo() {
    expect(history.undo({ room, actor: 'user', size: 'small', base: 2, expect: 2, request: history.requestId() }).ok).toBe(true);
    expect(arrangement.read()?.tree).toEqual(head.tree);
  }
  return { db, history, arrangement, head, tree, expanded, failed, undo };
}

it('keeps the original anchor and records one canvas move, while a return to origin records none', async () => {
  const f = fixture('<canvas id="c"><stack id="a" x="5" y="2" w="6" h="5" anchor="end" /></canvas>');
  try {
    const boxes = [box('c', 0, 0, 30, 20), box('a', 19, 2, 6, 5)];
    const lift = beginLift(f.tree, 'p/a', { x: 20, y: 3 }, f.head.version)!;
    expect(dropMove(lift, lift.start, boxes, false)).toBeUndefined();
    expect(f.arrangement.read()?.version).toBe(1);
    const move = dropMove(lift, { x: 16, y: 8 }, boxes, false)!;
    expect(move).toEqual({ op: 'move', node: 'a', at: { cell: { x: 9, y: 7, w: 6, h: 5, anchor: 'end' } } });
    await f.arrangement.move(lift.version, move);
    expect(f.failed).not.toHaveBeenCalled();
    expect(f.history.history('board').map(e => [e.kind, e.actor])).toContainEqual(['change', 'user']);
    expect(f.arrangement.read()?.version).toBe(2);
    await f.arrangement.move(lift.version, move);
    expect(f.failed).toHaveBeenCalledWith('stale');
    expect(f.arrangement.read()?.version).toBe(2);
    f.undo();
  } finally { f.db.close(); }
});

it('moves a sibling into an empty list as its last child and writes one undoable version', async () => {
  const f = fixture('<stack id="root"><button id="item">Item</button><list id="dest" padding="4" /></stack>');
  try {
    const boxes = [box('root', 0, 0, 20, 25), box('item', 0, 0, 20, 10), box('dest', 0, 12, 20, 8)];
    const held = beginLift(f.tree, 'p/item', { x: 1, y: 2 }, f.head.version)!;
    const move = dropMove(held, { x: 1, y: 15 }, boxes, false)!;
    expect(move).toEqual({ op: 'move', node: 'item', parent: 'dest', at: { last: true } });
    await f.arrangement.move(held.version, move);
    const head = f.arrangement.read();
    expect(head?.version).toBe(2);
    expect(head?.tree.children?.[0]?.children?.map(child => child.id)).toEqual(['item']);
    f.undo();
  } finally { f.db.close(); }
});

it('prepends when dropped in the space above the first child', () => {
  const f = fixture('<stack id="root"><button id="item">Item</button><list id="dest"><button id="first">First</button></list></stack>');
  try {
    const boxes = [box('root', 0, 0, 20, 30), box('item', 0, 0, 20, 10),
      box('dest', 0, 12, 20, 18), box('first', 0, 16, 20, 10)];
    const held = beginLift(f.tree, 'p/item', { x: 1, y: 2 }, 1)!;
    expect(dropMove(held, { x: 2, y: 13 }, boxes, false)).toEqual({
      op: 'move', node: 'item', parent: 'dest', at: { first: true },
    });
  } finally { f.db.close(); }
});

it('resolves repeated descendants to their document container for both ends of a relative move', async () => {
  const f = fixture('<stack id="root"><stack id="list"><stack id="row" v-for="n in 2" :key="n"><button id="entry">Item</button></stack></stack><button id="end">Last</button></stack>');
  try {
    const boxes = [box('root', 0, 0, 20, 30), box('list', 0, 0, 20, 20), box('entry#1', 0, 0, 20, 10),
    box('entry#2', 0, 10, 20, 10), box('end', 0, 20, 20, 10)];
    const lifted = beginLift(f.tree, 'p/entry#2', { x: 1, y: 12 }, 1)!;
    expect(lifted.id).toBe('p/list');
    expect(lifted.branch.has('p/entry#1')).toBe(true);
    const reverse = beginLift(f.tree, 'p/end', { x: 1, y: 21 }, 1)!;
    expect(dropMove(reverse, { x: 1, y: 3 }, boxes, false)).toEqual({ op: 'move', node: 'end', at: { before: 'list' } });
    const move = dropMove(lifted, { x: 1, y: 28 }, boxes, false)!;
    expect(move).toEqual({ op: 'move', node: 'list', at: { after: 'end' } });
    await f.arrangement.move(1, move);
    expect(f.arrangement.read()?.tree.children?.map(c => c.id)).toEqual(['end', 'list']);
    expect(f.arrangement.read()?.version).toBe(2);
    f.undo();
  } finally { f.db.close(); }
});

it('reveals uncovered text on long press and exposes covered cells as soon as the sticker moves', () => {
  const f = fixture('<canvas id="c"><text-frame id="sign" x="0" y="0" w="5" h="2">Note</text-frame><stack id="a" x="0" y="0" w="1" h="1"/></canvas>');
  try {
    const boxes = [box('c', 0, 0, 20, 10), box('sign', 0, 0, 5, 2), box('a', 0, 0, 1, 1)];
    const raster = makeSceneBuilder(WARM_CABIN).raster({ id: 'a', hash: 'a', art: art1(tile(1, 1, 'planks:oak')), x: 0, y: 0 },
      { at: 0, phase: 0, ripple: 0, frames: {} });
    const hit: HitPiece = { id: 'p/a', kind: 'art', x: 0, y: 0, raster };
    const frame: TextBox = { node: 'p/sign', x: 0, y: 0, w: 5, h: 2, order: -1, colour: '#111111' };
    expect(pressTarget([frame], [hit], { x: 1, y: 0 }).text).toEqual([frame]);
    expect(pressTarget([frame], [hit], { x: 0, y: 0 }).text).toEqual([]);
    expect(coverCells(frame, [hit], 20, 10)).toEqual([0]);
    const held = beginLift(f.tree, 'p/a', { x: 0, y: 0 }, 1)!;
    const preview = liftBoxes(boxes, held, { x: 6, y: 5 });
    expect(preview.at(-1)?.id).toBe('p/a');
    expect(coverCells(frame, [{ ...hit, ...preview.at(-1)! }], 20, 10)).toEqual([]);
    expect(f.arrangement.read()?.version).toBe(1);
  } finally { f.db.close(); }
});

it('moves a pivot and its canvas follower in one version while a flow follower stays put', async () => {
  const f = fixture(`<stack id="root">
    <canvas id="board">
      <stack id="pivot" x="2" y="2" w="4" h="4" />
      <stack id="tile" follow="flow-note" x="4" y="8" w="4" h="4" anchor="end" />
    </canvas>
    <list id="flow"><text-frame id="flow-note" follow="pivot">Note</text-frame></list>
  </stack>`);
  try {
    const boxes = [box('root', 0, 0, 30, 50), box('board', 0, 0, 30, 30),
      box('pivot', 2, 2, 4, 4), box('tile', 22, 8, 4, 4), box('flow', 0, 30, 30, 20),
      box('flow-note', 0, 31, 30, 6)];
    const lift = beginLift(f.tree, 'p/pivot', { x: 3, y: 3 }, 1)!;
    const drop = { x: 8, y: 6 };
    const preview = liftBoxes(boxes, lift, drop);
    expect(preview.find(b => b.id === 'p/tile')).toMatchObject({ x: 27, y: 10 });
    expect(preview.find(b => b.id === 'p/flow-note')).toEqual(boxes.at(-1));
    const ops = dropMoves(lift, drop, boxes, false);
    expect(ops).toEqual([
      { op: 'move', node: 'pivot', at: { cell: { x: 7, y: 5, w: 4, h: 4 } } },
      { op: 'move', node: 'tile', at: { cell: { x: -1, y: 11, w: 4, h: 4, anchor: 'end' } } },
    ]);
    await f.arrangement.move(1, ops);
    expect(f.failed).not.toHaveBeenCalled();
    expect(f.arrangement.read()?.version).toBe(2);
    expect(f.arrangement.read()?.tree.children?.[1]).toEqual(f.head.tree.children?.[1]);
    f.undo();
  } finally { f.db.close(); }
});

it('projects the settled position when the pivot reorders inside a flow container', () => {
  const f = fixture(`<stack id="root">
    <list id="list" gap="2"><text-frame id="pivot">Pivot</text-frame><text-frame id="other">Other</text-frame></list>
    <canvas id="canvas"><stack id="pin" follow="pivot" x="10" y="12" w="5" h="5" /></canvas>
  </stack>`);
  try {
    const { root, nodes } = f.expanded;
    const layout = (next: Parameters<typeof layoutPage>[1]) => layoutPage(root, next, 30, 3, false, () => undefined, n =>
      n.type === 'text-frame' ? { w: 12, h: 6 } : { w: 0, h: 0 });
    const boxes = layout(nodes);
    const lift = beginLift(f.tree, 'p/pivot', { x: 1, y: 1 }, 1)!;
    expect(dropMoves(lift, { x: 1, y: 13 }, boxes, false, { nodes, layout })).toEqual([
      { op: 'move', node: 'pivot', at: { after: 'other' } },
      { op: 'move', node: 'pin', at: { cell: { x: 10, y: 20, w: 5, h: 5 } } },
    ]);
  } finally { f.db.close(); }
});

it('lays out the two canvas origins on short and tall bands and round-trips a drop above the band', async () => {
  const f = fixture(`<page id="root" name="main"><canvas id="c">
    <stack id="scenery" x="0" y="0" w="26" h="15" />
    <stack id="piece" x="3" y="2" w="6" h="5" y-from="chrome" />
    </canvas><stack id="after" padding="2"/></page>`);
  try {
    const layout = (top: number) => layoutPage(f.expanded.root, f.expanded.nodes, 30, 1, false,
      () => undefined, () => ({ w: 0, h: 0 }), top);
    for (const top of [18, 38]) {
      const boxes = layout(top);
      expect(boxes.find(b => b.id === 'p/scenery')?.y).toBe(0);
      expect(boxes.find(b => b.id === 'p/piece')?.y).toBe(top + 2);
      expect(boxes.find(b => b.id === 'p/after')?.y).toBe(top + 7);
    }
    const boxes = layout(18);
    const lift = beginLift(f.tree, 'p/piece', { x: 4, y: 21 }, 1)!;
    expect(dropMove(lift, { x: 5, y: 19 }, boxes, false, 18)?.at)
      .toMatchObject({ cell: { from: 'chrome', y: 0 } });
    const move = dropMove(lift, { x: 28, y: 10 }, boxes, false, 18)!;
    expect(move.at).toMatchObject({ cell: { from: 'page', y: 9 } });
    await f.arrangement.move(1, move);
    expect(f.arrangement.read()?.tree.children?.[0].children?.at(-1)?.cell).toMatchObject({ from: 'page', y: 9 });
    f.undo();
    expect(f.arrangement.read()?.tree.children?.[0].children?.at(-1)?.cell).toMatchObject({ from: 'chrome', y: 2 });
    expect(f.history.restore({ room: 'board', request: f.history.requestId(), to: { version: 2 } }).ok).toBe(true);
    expect(f.arrangement.read()?.tree.children?.[0].children?.at(-1)?.cell).toMatchObject({ from: 'page', y: 9 });
  } finally { f.db.close(); }
});

it('adds the band to the top padding of a clear page', () => {
  const f = fixture('<page name="main" clear="chrome" padding="3"><stack id="content" /></page>');
  try {
    const [page, content] = layoutPage(f.expanded.root, f.expanded.nodes, 30, 1, false,
      () => undefined, () => ({ w: 0, h: 0 }), 18);
    expect(page).toMatchObject({ y: 0, content: { x: 3, y: 21, w: 24 } });
    expect(content).toMatchObject({ x: 3, y: 21 });
  } finally { f.db.close(); }
});

it.each([
  '<stack y-from="chrome"/>',
  '<canvas><stack x="0" y="0" w="1" h="1" y-from="status"/></canvas>',
  `<canvas><stack x="0" y="0" w="1" h="1" :y-from="'chrome'"/></canvas>`,
  '<stack clear="chrome"/>',
  '<page name="main" clear="page"/>',
  `<page name="main" :clear="'chrome'"/>`,
])('rejects invalid or bound chrome placement in %s', template => {
  expect(() => compileRoom('<template blocks>' + template + '</template>', 'bad')).toThrow(/y-from|clear/);
});
