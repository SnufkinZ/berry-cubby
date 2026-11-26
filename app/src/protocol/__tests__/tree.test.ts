import type { RenderNode } from '../index';
import { patchTree, snapshotTree } from '../tree';

it('validates block-only wire fields in the mode established by the snapshot', () => {
  const node: RenderNode = { id: 'root', type: 'stack', props: {}, skin: 'a'.repeat(64), artValue: 0 };
  const snapshot = { rev: 1, roots: { p: node.id }, nodes: [node] };
  expect(snapshotTree(snapshot).ok).toBe(false);
  const start = snapshotTree({ ...snapshot, blocks: true });
  if (!start.ok) throw Error(start.reason);
  expect(patchTree(start.tree, { rev: 2, upsert: [{ ...node, skin: 'sign' }], remove: [] }).ok).toBe(false);
  expect(patchTree(start.tree, { rev: 2, upsert: [{ ...node, artValue: NaN }], remove: [] }).ok).toBe(false);
});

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
