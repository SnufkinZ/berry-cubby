import { patchTree, snapshotTree } from '../tree';

it('derives independent revisions and keeps the previous tree intact on rejection', () => {
  const root = { id: 'p/root', type: 'stack', props: {}, children: ['p/text'] };
  const text = { id: 'p/text', type: 'text', props: {} };
  const initial = snapshotTree({ rev: 4, roots: { p: root.id }, nodes: [root, text] });
  if (!initial.ok) throw new Error(initial.reason);
  const previous = initial.tree;
  expect(patchTree(previous, { rev: 5, upsert: [], remove: [text.id] })).toMatchObject({ ok: false });
  const next = patchTree(previous, { rev: 5, upsert: [{ ...root, children: [] }], remove: [text.id] });
  if (!next.ok) throw new Error(next.reason);
  expect(next.tree.nodes.has(text.id)).toBe(false);
  expect(previous.nodes.get(root.id)?.children).toEqual([text.id]);
  expect(previous.nodes.has(text.id)).toBe(true);
  expect(previous.rev).toBe(4);
});
