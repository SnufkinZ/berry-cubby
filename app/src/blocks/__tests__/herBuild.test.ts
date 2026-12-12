/** Her build's order, timing and sweep (design_block_world §5.10.1). */
import type { TreeNode } from '../../template/ast';
import { BUILD, buildRanks, buildTiming, LAY_POP_MS, layPlan, linkedPages, touchedPages } from '../herBuild';
import type { StructuralPatch } from '../overlay';

const node = (id: string, children: TreeNode[] = [], props: TreeNode['props'] = {}): TreeNode =>
  ({ type: 'stack', id, props, children }) as TreeNode;
const room = (pages: Record<string, TreeNode>) => ({ pages: Object.entries(pages).map(([name, tree]) => ({ name, tree })) });

describe('the order her patch gives', () => {
  const after = room({
    main: node('root', [node('shelf', [node('pot', [], { art: 'pot' })]), node('lamp', [], { art: 'lamp' })]),
    sub: node('sub', [node('note')]),
  });
  const patch: StructuralPatch = {
    id: 'p',
    ops: [
      { op: 'add', parent: 'root', at: { last: true }, node: node('shelf', [node('pot', [], { art: 'pot' })]) },
      { op: 'move', node: 'pot', at: { first: true } },
      { op: 'art.put', name: 'lamp', art: { grain: 'block', base: [] } },
      { op: 'on', node: 'note', on: {} },
    ],
  };

  it('ranks by first op, an added subtree from the outside in', () => {
    const r = buildRanks([patch], after);
    expect(r.get('shelf')!).toBeLessThan(r.get('pot')!);
    // The later move does not move the pot's place.
    expect(r.get('pot')).toBe(1);
    expect(r.get('lamp')!).toBeGreaterThan(r.get('pot')!);
    expect(r.has('note')).toBe(false);
  });

  it('orders a second patch after the first', () => {
    const second: StructuralPatch = { id: 'q', ops: [{ op: 'set', node: 'note', props: { label: 'x' } }] };
    const r = buildRanks([patch, second], after);
    expect(r.get('note')!).toBeGreaterThan(r.get('lamp')!);
  });

  it('finds the pages a patch touches, removed nodes by the room before', () => {
    const before = room({ main: node('root', [node('lamp', [], { art: 'lamp' }), node('old')]), sub: node('sub', [node('note')]) });
    expect([...touchedPages(patch, before, after)]).toEqual(['main']);
    const remove: StructuralPatch = { id: 'r', ops: [{ op: 'remove', node: 'old' }, { op: 'text', node: 'note', text: ['hi'] }] };
    expect([...touchedPages(remove, before, after)].sort()).toEqual(['main', 'sub']);
  });
});

describe('the build’s timing', () => {
  it('starts a step every step, and ends after the longest sweep', () => {
    const t = buildTiming([5, 1, 3, 3], 4);
    expect([...t.start]).toEqual([[1, 0], [3, BUILD.step], [5, 2 * BUILD.step]]);
    expect(t.end).toBe(2 * BUILD.step + 4 * BUILD.row + LAY_POP_MS);
  });

  it('plays a long build faster, never past the cap', () => {
    const t = buildTiming(Array.from({ length: 30 }, (_, i) => i), 60);
    expect(t.end).toBeLessThanOrEqual(BUILD.total + 1);
    expect(t.start.get(1)).toBeLessThan(BUILD.step);
  });

  it('starts the last steps together when even the fastest step is too slow', () => {
    const t = buildTiming(Array.from({ length: 200 }, (_, i) => i), 10);
    expect(t.start.get(1)).toBe(BUILD.minStep);
    expect(t.start.get(199)).toBe(t.start.get(198));
    expect(t.end).toBeLessThanOrEqual(BUILD.total + 1);
  });
});

describe('laying an art', () => {
  const _ = null;
  it('lays new art bottom up, a row at a time, skipping empty rows', () => {
    const p = layPlan(['a', _, _, _, 'b', 'c'], 2, 3);
    expect(p.lay).toEqual([{ i: 4, at: 0 }, { i: 5, at: 0 }, { i: 0, at: 1 }]);
    expect(p.sweeps).toBe(2);
    expect(p.keep).toEqual([]);
  });

  it('lays only the blocks a redraw changes, after the old ones go', () => {
    const p = layPlan(['a', 'x', 'c', _], 2, 2, { cells: ['a', 'b', 'c', 'd'], w: 2, h: 2 });
    expect(p.keep).toEqual([0, 2]);
    expect(p.lay).toEqual([{ i: 1, at: 0 }]);
    expect(p.gone.sort()).toEqual([1, 3]);
  });

  it('runs a music wall left to right', () => {
    const p = layPlan([_, 'n', 'n', _, _, 'n'], 3, 2, undefined, true);
    expect(p.lay.map((l) => [l.i, l.at])).toEqual([[1, 0], [2, 1], [5, 1]]);
  });

  it('lays all of a redraw of another size', () => {
    const p = layPlan(['a', 'b'], 2, 1, { cells: ['a'], w: 1, h: 1 });
    expect(p.lay).toHaveLength(2);
    expect(p.gone).toEqual([0]);
  });
});

describe('the pages a link reaches', () => {
  const page = (name: string, ...children: TreeNode[]) => ({ name, tree: node(name, children) });
  const portal = (id: string, props: TreeNode['props']) => ({ type: 'portal', id, props }) as TreeNode;
  const doc = (script: string, ...pages: ReturnType<typeof page>[]) => ({ pages, script });

  it('counts the first page and the pages her script pushes or sheets', () => {
    const d = doc("function a() { room.push('scores',{}) }\nfunction b() { room.sheet(\"add\") }", page('main'), page('scores'), page('add'), page('old'));
    expect([...linkedPages('snacks', d)].sort()).toEqual(['add', 'main', 'scores']);
  });

  it('drops a page once its button goes to another room instead', () => {
    const before = doc("function openScoreboard() { room.push('scoreboard',{}) }", page('main'), page('scoreboard'));
    const after = doc("function openScoreboard() { room.go('game-night-scoreboard',{page:'main'}) }", page('main'), page('scoreboard'));
    expect(linkedPages('board-game-snacks', before).has('scoreboard')).toBe(true);
    expect(linkedPages('board-game-snacks', after).has('scoreboard')).toBe(false);
  });

  it('follows a go to this room and a portal', () => {
    const d = doc("room.go('snacks', { page: 'list' })", page('main', portal('p', { page: 'card' })), page('list'), page('card'), page('far'));
    expect([...linkedPages('snacks', d)].sort()).toEqual(['card', 'list', 'main']);
  });

  it('keeps every page when a link names its page at run time', () => {
    for (const script of ['room.push(which)', "room.go('snacks', target)", "room.go('snacks', { page: p })", "room.go(r, { page: 'x' })"])
      expect(linkedPages('snacks', doc(script, page('main'), page('far'))).has('far')).toBe(true);
  });

  it('never counts a page the room no longer has', () => {
    expect(linkedPages('snacks', doc("room.push('gone')", page('main'))).has('gone')).toBe(false);
  });
});
