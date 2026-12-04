import { applyOverlay, createdBy, type RoomUi, type StructuralPatch } from '../overlay';
import type { Art } from '../types';

const dot: Art = { grain: 'block', base: [{ w: 1, h: 1, legend: { a: 'paint:ink' }, rows: ['a'] }] };

const base = (): RoomUi & { script: string } => ({
  pages: [
    {
      name: 'main',
      tree: {
        type: 'page',
        id: 'today',
        children: [
          { type: 'stack', id: 'list', children: [{ type: 'text-frame', id: 'a' }, { type: 'text-frame', id: 'b' }] },
          { type: 'canvas', id: 'desk', children: [{ type: 'art', id: 'jar', cell: { x: 1, y: 1, w: 4, h: 4 } }] },
          { type: 'text-frame', id: 'n7' },
        ],
      },
    },
  ],
  arts: { jar: dot, 'old-jar': dot },
  script: 'export default {}',
});

const ids = (t: RoomUi, parent: string) => {
  const find = (n: RoomUi['pages'][0]['tree']): typeof n | undefined =>
    n.id === parent ? n : n.children?.map(find).find(Boolean);
  return (find(t.pages[0].tree)?.children ?? []).map(c => c.id);
};
const run = (...patches: StructuralPatch[]) => applyOverlay(base(), patches);
const failure = (p: StructuralPatch) => run(p).results[0] as { ok: boolean; reason?: string };

describe('applyOverlay', () => {
  it('adds relative to a sibling and mints ids from the patch id', () => {
    const { tree, results } = run({
      id: 'p1',
      ops: [{ op: 'add', parent: 'list', at: { after: 'a' }, node: { type: 'text-frame', id: 'u.p1.1' } }],
    });
    expect(results).toEqual([{ id: 'p1', ok: true }]);
    expect(ids(tree, 'list')).toEqual(['a', 'u.p1.1', 'b']);
  });

  it('puts a node last when its anchor is gone', () => {
    const { tree } = run(
      { id: 'p1', ops: [{ op: 'remove', node: 'a' }] },
      { id: 'p2', ops: [{ op: 'add', parent: 'list', at: { before: 'a' }, node: { type: 'text-frame', id: 'u.p2.1' } }] },
    );
    expect(ids(tree, 'list')).toEqual(['b', 'u.p2.1']);
  });

  it('places by cell on a canvas and rejects mixed places', () => {
    const ok = run({
      id: 'p1',
      ops: [{ op: 'add', parent: 'desk', at: { cell: { x: 6, y: 0, w: 2, h: 2 } }, node: { type: 'art', id: 'u.p1.1' } }],
    });
    expect(ok.results[0].ok).toBe(true);
    expect(failure({ id: 'p', ops: [{ op: 'add', parent: 'desk', at: { last: true }, node: { type: 'art', id: 'u.p.1' } }] }))
      .toEqual({ id: 'p', ok: false, op: 0, reason: 'bad-place' });
    expect(failure({ id: 'p', ops: [{ op: 'move', node: 'a', at: { cell: { x: 0, y: 0, w: 1, h: 1 } } }] }).ok).toBe(false);
  });

  it('applies a patch all or nothing and continues with the next', () => {
    const { tree, results } = run(
      { id: 'p1', ops: [{ op: 'hide', node: 'a', hidden: true }, { op: 'remove', node: 'ghost' }] },
      { id: 'p2', ops: [{ op: 'set', node: 'b', props: { size: 'title' } }] },
    );
    expect(results).toEqual([
      { id: 'p1', ok: false, op: 1, reason: 'missing-target' },
      { id: 'p2', ok: true },
    ]);
    const list = tree.pages[0].tree.children![0].children!;
    expect(list[0].props).toBeUndefined();
    expect(list[1].props).toEqual({ size: 'title' });
  });

  it('never changes the base', () => {
    const b = base();
    const copy = JSON.parse(JSON.stringify(b));
    applyOverlay(b, [{ id: 'p1', ops: [{ op: 'remove', node: 'list' }, { op: 'art.remove', name: 'jar' }] }]);
    expect(b).toEqual(copy);
  });

  it('rejects ids not minted by the patch, duplicates and page roots', () => {
    expect(failure({ id: 'p', ops: [{ op: 'add', parent: 'list', at: { last: true }, node: { type: 'x', id: 'mine' } }] }).reason)
      .toBe('not-allowed');
    expect(failure({ id: 'p', ops: [{ op: 'add', parent: 'list', at: { last: true }, node: { type: 'x', id: 'u.q.1' } }] }).reason)
      .toBe('not-allowed');
    expect(failure({ id: 'p', ops: [{ op: 'add', parent: 'list', at: { last: true }, node: { type: 'x', id: 'a' } }] }).reason)
      .toBe('duplicate-id');
    expect(failure({ id: 'p', ops: [{ op: 'remove', node: 'today' }] }).reason).toBe('not-allowed');
    expect(failure({ id: 'p', ops: [{ op: 'move', node: 'list', parent: 'a', at: { last: true } }] }).reason).toBe('bad-place');
  });

  it('puts art: replaces existing names, creates minted ones, refuses undone and unknown names', () => {
    const put = (id: string, name: string) => failure({ id, ops: [{ op: 'art.put', name, art: dot }] });
    expect(put('p', 'jar').ok).toBe(true);
    expect(put('p', 'u.p.1').ok).toBe(true);
    expect(put('p', 'u.gone.1')).toMatchObject({ reason: 'missing-target' });
    expect(put('p', 'brand-new')).toMatchObject({ reason: 'not-allowed' });
    // a name created by an earlier patch can be replaced later
    const { results } = run(
      { id: 'p1', ops: [{ op: 'art.put', name: 'u.p1.1', art: dot }] },
      { id: 'p2', ops: [{ op: 'art.put', name: 'u.p1.1', art: dot }] },
    );
    expect(results.every(r => r.ok)).toBe(true);
  });

  it('clears props and bindings with null', () => {
    const { tree } = run(
      { id: 'p1', ops: [{ op: 'set', node: 'a', props: { size: 'title', colour: 'ink' } }] },
      { id: 'p2', ops: [{ op: 'set', node: 'a', props: { size: null } }, { op: 'bind', node: 'a', bind: { value: { t: 'id', n: 'x' } } }] },
    );
    const a = tree.pages[0].tree.children![0].children![0];
    expect(a.props).toEqual({ colour: 'ink' });
    expect(a.bind).toEqual({ value: { t: 'id', n: 'x' } });
  });

  it('checks the vocabulary when given one', () => {
    const r = applyOverlay(base(), [{ id: 'p', ops: [{ op: 'set', node: 'a', props: { onFire: true } }] }], {
      allowProp: (_t, p) => p !== 'onFire',
    });
    expect(r.results[0]).toMatchObject({ ok: false, reason: 'not-allowed' });
  });

  it('is deterministic', () => {
    const ps: StructuralPatch[] = [
      { id: 'p1', ops: [{ op: 'move', node: 'b', at: { first: true } }] },
      { id: 'p2', ops: [{ op: 'add', parent: 'list', at: { after: 'b' }, node: { type: 'x', id: 'u.p2.1' } }] },
    ];
    expect(applyOverlay(base(), ps)).toEqual(applyOverlay(base(), ps));
    expect(ids(applyOverlay(base(), ps).tree, 'list')).toEqual(['b', 'u.p2.1', 'a']);
  });

  it('targets generated ids: a room is a stable copy', () => {
    const { tree, results } = run({ id: 'p', ops: [{ op: 'hide', node: 'n7', hidden: true }] });
    expect(results[0].ok).toBe(true);
    expect(tree.pages[0].tree.children![2].props).toEqual({ hidden: true });
  });

  it('carries other document fields over unchanged', () => {
    const { tree } = run({ id: 'p', ops: [{ op: 'art.remove', name: 'jar' }] });
    expect(tree.script).toBe('export default {}');
    expect(Object.keys(tree.arts)).toEqual(['old-jar']);
  });

  it('recognises minted ids', () => {
    expect(createdBy('p1', 'u.p1.1')).toBe(true);
    expect(createdBy('p1', 'u.p1.0')).toBe(false);
    expect(createdBy('p1', 'u.p10.1')).toBe(false);
  });
});

describe('pages (design_agent §4.5)', () => {
  const page = (id: string, child?: string) => ({ type: 'page', id, ...(child && { children: [{ type: 'text-frame', id: child }] }) });
  const names = (t: RoomUi) => t.pages.map(p => p.name);

  it('adds a page with its subtree, after a page or last, and renames and removes it', () => {
    const added = run({ id: 'p1', ops: [
      { op: 'page.add', name: 'detail', node: page('u.p1.1', 'u.p1.2') },
      { op: 'page.add', name: 'add', node: page('u.p1.3'), after: 'main' },
    ] });
    expect(added.results[0].ok).toBe(true);
    expect(names(added.tree)).toEqual(['main', 'add', 'detail']);
    expect(added.tree.pages[2].tree.children?.[0].id).toBe('u.p1.2');
    const { tree } = applyOverlay(added.tree, [
      { id: 'p2', ops: [{ op: 'page.rename', name: 'detail', to: 'item' }, { op: 'add', parent: 'u.p1.1', at: { last: true }, node: { type: 'text-frame', id: 'u.p2.1' } }] },
      { id: 'p3', ops: [{ op: 'page.remove', name: 'add' }] },
    ]);
    expect(names(tree)).toEqual(['main', 'item']);
    expect(tree.pages[1].tree.children?.map(c => c.id)).toEqual(['u.p1.2', 'u.p2.1']);
  });

  it('refuses the first page, taken or bad names, ids it may not make, and pages it cannot find', () => {
    expect(failure({ id: 'p1', ops: [{ op: 'page.remove', name: 'main' }] }).reason).toBe('not-allowed');
    expect(failure({ id: 'p1', ops: [{ op: 'page.add', name: 'main', node: page('u.p1.1') }] }).reason).toBe('not-allowed');
    expect(failure({ id: 'p1', ops: [{ op: 'page.add', name: 'Big Page', node: page('u.p1.1') }] }).reason).toBe('not-allowed');
    expect(failure({ id: 'p1', ops: [{ op: 'page.add', name: 'x', node: { type: 'stack', id: 'u.p1.1' } }] }).reason).toBe('not-allowed');
    expect(failure({ id: 'p1', ops: [{ op: 'page.add', name: 'x', node: page('mine') }] }).reason).toBe('not-allowed');
    expect(failure({ id: 'p1', ops: [{ op: 'page.add', name: 'x', node: page('u.p1.1', 'a') }] }).reason).toBe('duplicate-id');
    expect(failure({ id: 'p1', ops: [{ op: 'page.add', name: 'x', node: page('u.p1.1'), after: 'nope' }] }).reason).toBe('missing-target');
    expect(failure({ id: 'p1', ops: [{ op: 'page.rename', name: 'nope', to: 'x' }] }).reason).toBe('missing-target');
    expect(failure({ id: 'p1', ops: [{ op: 'page.add', name: 'x', node: page('u.p1.1') }, { op: 'page.rename', name: 'x', to: 'main' }] }).reason).toBe('not-allowed');
  });
});
