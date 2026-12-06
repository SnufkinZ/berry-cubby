/** Place is defined by the stored tree. Rendered positions and measured text never enter history. */
import { CANVAS_TYPES, type RoomUi } from '../blocks/overlay';
import type { Expr, TreeNode } from '../template/ast';
import { canonical } from './objects';
import type { Delta, Differences } from './types';

interface Item {
  node: TreeNode;
  content: string;
  page?: string;
  parent?: string;
}
/** The inclusive range of whole-block band heights for which the pieces overlap. */
function overlapRange(a: TreeNode, b: TreeNode) {
  const x = a.cell, y = b.cell;
  if (!x || !y || x.x >= y.x + y.w || y.x >= x.x + x.w) return;
  const xFromChrome = x.from === 'chrome', yFromChrome = y.from === 'chrome';
  if (xFromChrome === yFromChrome)
    return x.y < y.y + y.h && y.y < x.y + x.h ? { min: 0, max: Infinity } : undefined;
  const moving = xFromChrome ? x : y;
  const fixed = xFromChrome ? y : x;
  const min = Math.max(0, fixed.y - moving.y - moving.h + 1);
  const max = fixed.y + fixed.h - moving.y - 1;
  if (min <= max) return { min, max };
}
function sameCell(a: TreeNode, b: TreeNode) {
  const x = a.cell, y = b.cell;
  return x?.x === y?.x && x?.y === y?.y && x?.w === y?.w && x?.h === y?.h && (x?.from ?? 'page') === (y?.from ?? 'page');
}
function index(ui: RoomUi) {
  const items = new Map<string, Item>();
  function visit(node: TreeNode, parent?: string, page?: string) {
    const { children = [], ...own } = node;
    items.set(node.id, { node, content: canonical(own), page, parent });
    for (const child of children) visit(child, node.id);
  }
  ui.pages.forEach((p) => visit(p.tree, undefined, p.name));
  return items;
}
interface Sibling {
  old: TreeNode;
  next: TreeNode;
  rank: number;
}
// Return the zero-based subsequence level and retain its smallest ending rank.
function extend(tails: number[], rank: number) {
  let lo = 0, hi = tails.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (tails[mid] < rank) lo = mid + 1;
    else hi = mid;
  }
  tails[lo] = rank;
  return lo;
}
function attributeOrder(common: Sibling[], moved: Set<string>, ambiguous: string[], visibleInversions?: Set<string>) {
  // Keep a longest increasing subsequence of old ranks. At each length prefer
  // the smallest ending old rank. Thus A B -> B A keeps A and records B.
  const tails: number[] = [], ends: number[] = [], previous: number[] = [], levels: number[] = [];
  for (const [i, { rank }] of common.entries()) {
    const level = extend(tails, rank);
    levels[i] = level;
    previous[i] = level ? ends[level - 1] : -1;
    ends[level] = i;
  }
  const reverse: number[] = [];
  const candidates: number[] = Array(tails.length).fill(0);
  for (let i = common.length - 1; i >= 0; i--) {
    const { rank } = common[i];
    const fromEnd = extend(reverse, -rank);
    if (levels[i] + fromEnd + 1 === tails.length) candidates[levels[i]]++;
  }
  // A stale editor may depend on either side of an ambiguous move. A retained
  // node is guaranteed stable only if every longest subsequence uses it at its level.
  let keep = ends[ends.length - 1];
  for (let i = common.length - 1; i >= 0; i--) {
    const id = common[i].next.id;
    const visible = !visibleInversions || visibleInversions.has(id);
    if (i === keep) {
      if (visible && candidates[levels[i]] > 1) ambiguous.push(id);
      keep = previous[i];
    } else if (visible) moved.add(id);
  }
}
function placement(before: Map<string, Item>, after: Map<string, Item>) {
  const moved = new Set<string>(), touched = new Set<string>();
  const ambiguous: string[] = [];
  function mark(id: string) {
    moved.add(id);
    touched.add(id);
  }
  for (const [id, next] of after) {
    const old = before.get(id);
    if (!old) continue;
    if (old.parent !== next.parent || old.page !== next.page || !sameCell(old.node, next.node)) mark(id);
    if (!old.node.children?.length || !next.node.children?.length) continue;
    const ranks = new Map(old.node.children.map((child, i) => [child.id, i]));
    const common: Sibling[] = [];
    for (const child of next.node.children) {
      const rank = ranks.get(child.id);
      if (rank !== undefined) common.push({ old: old.node.children[rank], next: child, rank });
    }
    const reordered = common.some((s, i) => i > 0 && common[i - 1].rank > s.rank);
    if (CANVAS_TYPES.has(next.node.type)) {
      if (!reordered && common.every((s) => sameCell(s.old, s.next))) continue;
      const invertedLayers = new Set<string>();
      for (let i = 0; i < common.length; i++) {
        const a = common[i];
        for (let j = i + 1; j < common.length; j++) {
          const b = common[j];
          const was = overlapRange(a.old, b.old), now = overlapRange(a.next, b.next);
          if (was?.min !== now?.min || was?.max !== now?.max || (now && a.rank > b.rank)) {
            touched.add(a.next.id);
            touched.add(b.next.id);
            if (was && now && sameCell(a.old, a.next) && sameCell(b.old, b.next)) {
              invertedLayers.add(a.next.id);
              invertedLayers.add(b.next.id);
            }
          }
        }
      }
      if (invertedLayers.size) attributeOrder(common, moved, ambiguous, invertedLayers);
    } else if (reordered) {
      // Earlier greater / later smaller ranks identify both ends of every inversion for pins.
      let maximum = -1, minimum = Infinity;
      for (let i = 0; i < common.length; i++) {
        const front = common[i], back = common[common.length - 1 - i];
        if (front.rank < maximum) touched.add(front.next.id);
        if (back.rank > minimum) touched.add(back.next.id);
        maximum = Math.max(maximum, front.rank);
        minimum = Math.min(minimum, back.rank);
      }
      attributeOrder(common, moved, ambiguous);
    }
  }
  return { moved, touched, ambiguous };
}
function diff<T>(a: Map<string, T>, b: Map<string, T>, equal: (x: T, y: T) => boolean): Delta {
  return {
    added: [...b.keys()].filter((id) => !a.has(id)),
    removed: [...a.keys()].filter((id) => !b.has(id)),
    changed: [...a.keys()].filter((id) => b.has(id) && !equal(a.get(id)!, b.get(id)!)),
  };
}
export function ids(d: Delta) {
  return [...d.added, ...d.removed, ...d.changed];
}
export function compare(before: RoomUi, after: RoomUi) {
  const a = index(before), b = index(after);
  const { moved, touched, ambiguous } = placement(a, b);
  const differences: Differences = {
    nodes: diff(a, b, (x, y) => x.content === y.content && !moved.has(x.node.id)),
    ...(ambiguous.length > 0 && { ambiguousMoves: ambiguous }),
    arts: diff(
      new Map(Object.entries(before.arts)),
      new Map(Object.entries(after.arts)),
      (x, y) => canonical(x) === canonical(y),
    ),
    ...(() => {
      const scores = diff(new Map(Object.entries(before.scores ?? {})), new Map(Object.entries(after.scores ?? {})), (x, y) => x === y);
      return ids(scores).length ? { scores } : {};
    })(),
    ...(before.script !== undefined && before.script !== after.script && { script: true as const }),
    ...((before.title !== after.title || before.icon !== after.icon) && { room: true as const }),
  };
  const nodes = new Set(ids(differences.nodes)),
    arts = new Set(ids(differences.arts)),
    scores = new Set(differences.scores ? ids(differences.scores) : []);
  function boundArt(e?: Expr): boolean {
    if (!e || !arts.size) return false;
    if (e.t === 'lit') return typeof e.v === 'string' && arts.has(e.v);
    if (e.t === 'cond') return boundArt(e.a) || boundArt(e.b);
    if (e.t === 'undef') return false;
    // A runtime-valued reference cannot be narrowed by a tree-only comparison.
    return true;
  }
  function inSubtree(n: TreeNode): boolean {
    const refs = [n.props?.skin, n.props?.art, n.type === 'art' && n.props?.name];
    return (
      nodes.has(n.id) ||
      touched.has(n.id) ||
      refs.some((ref) => typeof ref === 'string' && arts.has(ref)) ||
      // A score is a dependency of the music nodes that name it (design_music §4.2).
      (n.type === 'music' && ((typeof n.props?.score === 'string' && scores.has(n.props.score)) || (scores.size > 0 && !!n.bind?.score))) ||
      boundArt(n.bind?.skin) ||
      boundArt(n.bind?.art) ||
      (n.type === 'art' && boundArt(n.bind?.name)) ||
      !!n.children?.some(inSubtree)
    );
  }
  function touches(pin: string) {
    const old = a.get(pin),
      next = b.get(pin);
    if (!old || !next) return old !== next;
    if (inSubtree(old.node) || inSubtree(next.node)) return true;
    for (let id = old.parent; id !== undefined; id = a.get(id)?.parent) {
      const x = a.get(id)!,
        y = b.get(id);
      if (!y || touched.has(id) || !!x.node.props?.hidden !== !!y.node.props?.hidden) return true;
    }
    return false;
  }
  return { differences, touches };
}
