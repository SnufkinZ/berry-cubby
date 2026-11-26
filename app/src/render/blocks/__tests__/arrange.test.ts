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
import { arrangeTree, beginLift, dropMove, liftBoxes, pressTarget } from '../arrange';
import type { PageBox } from '../pageLayout';

function box(id: string, x: number, y: number, w: number, h: number): PageBox {
  return { id: 'p/' + id, x, y, w, h, content: { x, y, w, h } };
}
function fixture(source: string) {
  const db = testDatabase();
  const history = new RoomHistory(new DataStore(() => db.connection));
  const room = 'board';
  const pkg = openBlueprint(history, buildBlueprint(compileRoom('<template blocks>' + source + '</template>', room)), true);
  const failed = jest.fn();
  const arrangement = arrangeRoom(history, room, 'main', 'p', failed);
  const head = arrangement.read()!;
  const expanded = expandTree(head.tree, {}, {}, { instance: 'p', arts: pkg.arts });
  const tree = arrangeTree(head.tree, expanded.root, expanded.nodes, 'p');
  function undo() {
    expect(history.undo({ room, actor: 'user', size: 'small', base: 2, expect: 2, request: history.requestId() }).ok).toBe(true);
    expect(arrangement.read()?.tree).toEqual(head.tree);
  }
  return { db, history, arrangement, head, tree, failed, undo };
}

it('keeps the original anchor and records one canvas move, while a return to origin records none', () => {
  const f = fixture('<canvas id="c"><stack id="a" x="5" y="2" w="6" h="5" anchor="end" /></canvas>');
  try {
    const boxes = [box('c', 0, 0, 30, 20), box('a', 19, 2, 6, 5)];
    const lift = beginLift(f.tree, 'p/a', { x: 20, y: 3 }, f.head.version)!;
    expect(dropMove(lift, lift.start, boxes, false)).toBeUndefined();
    expect(f.arrangement.read()?.version).toBe(1);
    const move = dropMove(lift, { x: 16, y: 8 }, boxes, false)!;
    expect(move).toEqual({ op: 'move', node: 'a', at: { cell: { x: 9, y: 7, w: 6, h: 5, anchor: 'end' } } });
    f.arrangement.move(lift.version, move);
    expect(f.failed).not.toHaveBeenCalled();
    expect(f.history.history('board').map(e => [e.kind, e.actor])).toContainEqual(['change', 'user']);
    expect(f.arrangement.read()?.version).toBe(2);
    f.arrangement.move(lift.version, move);
    expect(f.failed).toHaveBeenCalledWith('stale');
    expect(f.arrangement.read()?.version).toBe(2);
    f.undo();
  } finally { f.db.close(); }
});

it('moves a sibling into an empty list as its last child and writes one undoable version', () => {
  const f = fixture('<stack id="root"><button id="item">Item</button><list id="dest" padding="4" /></stack>');
  try {
    const boxes = [box('root', 0, 0, 20, 25), box('item', 0, 0, 20, 10), box('dest', 0, 12, 20, 8)];
    const held = beginLift(f.tree, 'p/item', { x: 1, y: 2 }, f.head.version)!;
    const move = dropMove(held, { x: 1, y: 15 }, boxes, false)!;
    expect(move).toEqual({ op: 'move', node: 'item', parent: 'dest', at: { last: true } });
    f.arrangement.move(held.version, move);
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

it('resolves repeated descendants to their document container for both ends of a relative move', () => {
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
    f.arrangement.move(1, move);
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
