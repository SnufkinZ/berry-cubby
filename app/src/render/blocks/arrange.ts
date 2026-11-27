import type { PatchOp } from '../../blocks/overlay';
import type { HitPiece, TextBox } from '../../blocks/hit';
import { covers } from '../../blocks/hit';
import type { Cell, RenderNode } from '../../protocol';
import type { TreeNode } from '../../template/ast';
import { follows, motionLinks } from './follow';
import type { Box, PageBox } from './pageLayout';

export type Point = { x: number; y: number };
export const contains = (box: Box, p: Point) =>
  p.x >= box.x && p.x < box.x + box.w && p.y >= box.y && p.y < box.y + box.h;

export function pressTarget(frames: TextBox[], hits: HitPiece[], p: Point) {
  const top = hits.findLastIndex(hit => (!hit.clip || contains(hit.clip, p)) &&
    (covers(hit, p.x, p.y) || (!!hit.frameGrip && contains({ ...hit.frameGrip, x: hit.x, y: hit.y }, p))));
  const text = frames.filter(frame => !frame.photo && frame.order >= top &&
    contains(frame, p) && (!frame.clip || contains(frame.clip, p)));
  return { text, piece: top < 0 ? undefined : hits[top] };
}

/** Match along actual parent edges. Keys may themselves contain '#' or '/'. */
export function arrangeTree(document: TreeNode, root: string, nodes: ReadonlyMap<string, RenderNode>, instance: string) {
  const owner = new Map<string, string>();
  const source = new Map<string, TreeNode>();
  const parent = new Map<string, string>();
  const descendants = (id: string, visit: (child: string) => void) => {
    visit(id);
    for (const child of nodes.get(id)?.children ?? []) descendants(child, visit);
  };
  function walk(node: TreeNode, id: string) {
    owner.set(id, id);
    source.set(id, node);
    const direct = new Map(node.children?.filter(c => !c.for).map(c => [instance + '/' + c.id, c]));
    for (const child of nodes.get(id)?.children ?? []) {
      const doc = direct.get(child);
      if (doc) {
        parent.set(child, id);
        walk(doc, child);
      } else descendants(child, descendant => owner.set(descendant, id));
    }
  }
  if (root === instance + '/' + document.id) walk(document, root);
  return { owner, source, parent, motion: motionLinks(root, nodes).links, descendants, children: (id: string) => nodes.get(id)?.children ?? [] };
}

export type ArrangeTree = ReturnType<typeof arrangeTree>;
export interface Lift {
  id: string;
  start: Point;
  version: number;
  branch: Set<string>;
  companions: string[];
  tree: ArrangeTree;
}

export function beginLift(tree: ArrangeTree, target: string, start: Point, version: number): Lift | undefined {
  const id = tree.owner.get(target);
  if (!id || !tree.parent.has(id) || tree.source.get(id)?.type === 'me') return;
  const moving = new Set([id]);
  for (const [candidate, node] of tree.source) {
    const parent = tree.parent.get(candidate);
    if (node.cell && parent && tree.source.get(parent)?.type === 'canvas' && follows(candidate, id, tree.motion))
      moving.add(candidate);
  }
  const companions = [...moving].filter(candidate => candidate !== id && !follows(candidate, id, tree.parent) &&
    ![...moving].some(other => other !== candidate && follows(candidate, other, tree.parent)));
  const branch = new Set<string>();
  for (const carried of [id, ...companions]) tree.descendants(carried, child => branch.add(child));
  return { id, start, version, branch, companions, tree };
}

/** Only the speculative paint order changes while the finger is down. */
export function liftBoxes(boxes: PageBox[], lift: Lift, p: Point): PageBox[] {
  const dx = p.x - lift.start.x;
  const dy = p.y - lift.start.y - 1;
  const above: PageBox[] = [];
  const under = boxes.filter(b => {
    if (!lift.branch.has(b.id)) return true;
    const clip = b.scrollParent && lift.branch.has(b.scrollParent) ? b.clip : undefined;
    above.push({ ...b, x: b.x + dx, y: b.y + dy,
      content: { ...b.content, x: b.content.x + dx, y: b.content.y + dy },
      clip: clip && { ...clip, x: clip.x + dx, y: clip.y + dy } });
    return false;
  });
  return under.concat(above);
}

export function targetBox(boxes: PageBox[], p: Point, skip?: Set<string>) {
  return boxes.findLast(b => !skip?.has(b.id) && contains(b, p) && (!b.clip || contains(b.clip, p)));
}

const containers = new Set(['page', 'stack', 'list', 'row', 'canvas', 'scroll']);
type Move = Extract<PatchOp, { op: 'move' }>;

function droppedCell(cell: Cell, x: number, localY: number, pageY: number, chromeTop: number): Cell {
  const from = pageY < chromeTop ? 'page' : cell.from;
  return { ...cell, x, y: localY - (from === 'chrome' ? chromeTop : 0), ...(from && { from }) };
}

export function dropMove(lift: Lift, p: Point, boxes: PageBox[], rtl: boolean, chromeTop = 0): Move | undefined {
  const { tree, id, branch, start } = lift;
  if (p.x === start.x && p.y === start.y) return;
  const byId = new Map(boxes.map(box => [box.id, box]));
  const over = targetBox(boxes, p, branch);
  const anchor = over && tree.owner.get(over.id);
  const node = tree.source.get(id)!;
  if (!anchor || branch.has(anchor)) return;
  const oldParent = tree.parent.get(id)!;
  const sibling = anchor;
  const anchorDoc = tree.source.get(sibling)!;
  const into = sibling === oldParent || (anchor === over!.id && containers.has(anchorDoc.type));
  const parent = into ? sibling : tree.parent.get(sibling);
  if (!parent || branch.has(parent)) return;
  const dest = tree.source.get(parent)!;
  if (!containers.has(dest.type)) return;
  const original = byId.get(id);
  const parentBox = byId.get(parent);
  if (!original || !parentBox) return;
  const op = { op: 'move' as const, node: node.id, ...(parent !== oldParent && { parent: dest.id }) };
  if (dest.type === 'canvas') {
    const cell = node.cell ?? { x: 0, y: 0, w: original.w, h: original.h };
    const physical = original.x + p.x - start.x - parentBox.content.x;
    const logical = rtl ? parentBox.content.w - original.w - physical : physical;
    const x = cell.anchor === 'end' ? parentBox.content.w - original.w - logical
      : cell.anchor === 'center' ? logical - Math.floor((parentBox.content.w - original.w) / 2) : logical;
    const y = original.y + p.y - start.y;
    const pageY = y + ((parentBox.layoutY ?? parentBox.y) - parentBox.y);
    return { ...op, at: { cell: droppedCell(cell, x, y - parentBox.content.y, pageY, chromeTop) } };
  }
  if (into) {
    const firstId = tree.children(parent).find(child => !branch.has(child));
    const first = firstId && byId.get(firstId);
    const prepend = first && (p.y < first.y || (dest.type === 'row' && p.y < first.y + first.h &&
      (rtl ? p.x >= first.x + first.w : p.x < first.x)));
    const children = dest.children ?? [];
    if (parent === oldParent && (prepend ? children[0] : children.at(-1))?.id === node.id) return;
    return { ...op, at: prepend ? { first: true } : { last: true } };
  }
  const box = byId.get(sibling)!;
  const before = dest.type === 'row' ? (p.x < box.x + box.w / 2) !== rtl : p.y < box.y + box.h / 2;
  const children = dest.children ?? [];
  const index = children.findIndex(c => c.id === node.id);
  const anchorIndex = children.findIndex(c => c.id === anchorDoc.id);
  if (parent === oldParent && index === anchorIndex + (before ? -1 : 1)) return;
  return { ...op, at: before ? { before: anchorDoc.id } : { after: anchorDoc.id } };
}

export type Project = (nodes: ReadonlyMap<string, RenderNode>) => PageBox[];

/** Project the pivot through the same relative insertion used by the overlay. */
function projectPivot(lift: Lift, move: Move, nodes: ReadonlyMap<string, RenderNode>, project: Project) {
  const { tree, id } = lift;
  const oldParent = tree.parent.get(id)!;
  const renderId = (docId: string) => [...tree.source].find(([, node]) => node.id === docId)?.[0];
  const parent = move.parent === undefined ? oldParent : renderId(move.parent)!;
  const next = new Map(nodes);
  const movingNode = nodes.get(id)!;
  const source = nodes.get(oldParent)!;
  const destination = nodes.get(parent)!;
  const children = (destination.children ?? []).filter(child => child !== id);
  let index = children.length;
  const at = move.at;
  if ('first' in at) index = 0;
  else if ('before' in at || 'after' in at) {
    const sibling = renderId('before' in at ? at.before : at.after);
    const position = sibling === undefined ? -1 : children.indexOf(sibling);
    if (position >= 0) index = position + Number('after' in at);
  }
  children.splice(index, 0, id);
  if (parent !== oldParent) next.set(oldParent, { ...source, children: source.children?.filter(child => child !== id) });
  next.set(parent, { ...destination, children });
  next.set(id, { ...movingNode, cell: 'cell' in at ? at.cell : undefined });
  return new Map(project(next).map(box => [box.id, box]));
}

/** Save the pivot and independent canvas followers as a single structural patch. */
export function dropMoves(lift: Lift, p: Point, boxes: PageBox[], rtl: boolean,
  projection?: { nodes: ReadonlyMap<string, RenderNode>; layout: Project }, chromeTop = 0): Move[] {
  const pivot = dropMove(lift, p, boxes, rtl, chromeTop);
  if (!pivot) return [];
  if (!lift.companions.length) return [pivot];
  const before = new Map(boxes.map(box => [box.id, box]));
  const after = projection && projectPivot(lift, pivot, projection.nodes, projection.layout);
  const original = before.get(lift.id);
  const destination = after?.get(lift.id);
  const dx = original && destination ? destination.x - original.x : p.x - lift.start.x;
  const dy = original && destination ? destination.y - original.y : p.y - lift.start.y;
  const moves = [pivot];
  for (const id of lift.companions) {
    const node = lift.tree.source.get(id)!;
    const cell = node.cell!;
    const was = before.get(id);
    const now = after?.get(id);
    const localX = dx - (was && now ? now.x - was.x : 0);
    const localY = dy - (was && now ? now.y - was.y : 0);
    const xDirection = (cell.anchor === 'end') !== rtl ? -1 : 1;
    if (localX || localY) {
      const localYFromPage = cell.y + (cell.from === 'chrome' ? chromeTop : 0) + localY;
      const pageY = was ? (was.layoutY ?? was.y) + dy : localYFromPage;
      const placed = droppedCell(cell, cell.x + localX * xDirection, localYFromPage, pageY, chromeTop);
      moves.push({ op: 'move', node: node.id, at: { cell: placed } });
    }
  }
  return moves;
}
