/**
 * An official room in its new shape, with what was added to the old one (docs/design_patch_log.md §5.9).
 * What the room came with is taken from the new blueprint. What was added since comes along: pages whole, pieces
 * into the place the blueprint keeps for them. Pure: it reads two blueprints and the room between them.
 */
import { CANVAS_TYPES } from '../blocks/overlay';
import type { Art } from '../blocks/types';
import type { Expr, TreeNode } from '../template/ast';
import { canonical } from './objects';
import type { RoomDocument } from './types';

/** The node of a blueprint that takes what was added. A blueprint leaves it out with `v-if="false"`, and it is there as soon as it has something. */
export const KEPT_PLACE = 'kept';
/** Holds the added pieces that stood on a canvas, as they stood to each other. */
const KEPT_CANVAS = 'kept-canvas';

export interface Renewed {
  document: RoomDocument;
  /** Added pieces and pages that cannot be in the new room: what they need is not there. */
  left: number;
}

const walk = (n: TreeNode, see: (n: TreeNode) => void) => { see(n); n.children?.forEach((c) => walk(c, see)); };
function idsOf(document: RoomDocument): Set<string> {
  const ids = new Set<string>();
  for (const { tree } of document.pages) walk(tree, (n) => ids.add(n.id));
  return ids;
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Art names an expression can come to. */
function artLiterals(e: Expr | undefined, rename: (name: string) => string) {
  if (!e) return;
  if (e.t === 'lit' && typeof e.v === 'string') e.v = rename(e.v);
  if (e.t === 'cond') { artLiterals(e.a, rename); artLiterals(e.b, rename); }
}
function artsOf(tree: TreeNode, rename: (name: string) => string) {
  walk(tree, (n) => {
    for (const key of n.type === 'art' ? ['skin', 'art', 'name'] : ['skin', 'art']) {
      if (typeof n.props?.[key] === 'string') n.props[key] = rename(n.props[key]);
      artLiterals(n.bind?.[key], rename);
    }
  });
}

/** `holds`: whether every name the pages use exists in the room's script. */
export function renewed(from: RoomDocument, room: RoomDocument, to: RoomDocument, holds: (document: RoomDocument) => boolean): Renewed {
  const old = idsOf(from), came = new Set([...old, ...idsOf(to)]);
  const roots = new Map(from.pages.map((p) => [p.tree.id, p.name]));
  /** A piece without what the room came with; null when only that was in it. She stands in the new room already. */
  const own = (n: TreeNode): TreeNode | null => {
    if (n.type === 'me') return null;
    if (!n.children?.length) return n;
    const children = n.children.filter((c) => !came.has(c.id)).map(own).filter((c) => c !== null);
    const shows = n.props?.skin || n.props?.art || n.bind?.skin || n.bind?.art || n.text?.length || Object.keys(n.on ?? {}).length;
    return children.length || shows ? { ...n, children } : null;
  };
  const pieces: { page: string; node: TreeNode; canvas: boolean }[] = [], pages: RoomDocument['pages'] = [];
  for (const { name, tree } of room.pages) {
    const page = roots.get(tree.id);
    if (page === undefined) {
      const mine = own(tree);
      if (mine) pages.push({ name, tree: copy(mine) });
      continue;
    }
    (function look(n: TreeNode) {
      n.children?.forEach((c, i) => {
        if (came.has(c.id)) return look(c);
        const mine = own(c), before = n.children![i - 1];
        if (mine) {
          const node = copy(mine);
          // It was the other choice of something that is not here any more.
          if ((node.else || node.elseIf) && (!before || came.has(before.id))) { delete node.else; delete node.elseIf; }
          pieces.push({ page, node, canvas: CANVAS_TYPES.has(n.type) });
        }
        // Something added can also stand in what the room came with, moved into a frame of hers.
        c.children?.forEach(function deeper(d: TreeNode) { if (came.has(d.id)) look(d); else d.children?.forEach(deeper); });
      });
    })(tree);
  }

  const build = (takePieces: typeof pieces, takePages: typeof pages): RoomDocument => {
    const next = copy(to), arts: Record<string, Art> = { ...next.arts };
    // The same name may mean another drawing in the new room.
    const names = new Map<string, string>();
    const rename = (name: string) => {
      const known = names.get(name), art = room.arts[name];
      if (known !== undefined || !art) return known ?? name;
      let as = name;
      for (let i = 1; Object.hasOwn(arts, as) && canonical(arts[as]) !== canonical(art); i++) as = `${name}-kept${i > 1 ? i : ''}`;
      arts[as] = art;
      names.set(name, as);
      return as;
    };
    for (const page of next.pages) {
      const mine = copy(takePieces.filter((p) => p.page === page.name));
      if (!mine.length) continue;
      const free = mine.filter((p) => !p.canvas).map((p) => p.node), stood = mine.filter((p) => p.canvas && p.node.cell).map((p) => p.node);
      if (stood.length) {
        // They counted from the old room's top; now they begin where their own place does.
        const top = Math.min(...stood.map((n) => n.cell!.y));
        for (const n of stood) {
          const { from: _, ...cell } = n.cell!;
          n.cell = { ...cell, y: cell.y - top };
        }
        free.push({ type: 'canvas', id: page.tree.id === next.pages[0].tree.id ? KEPT_CANVAS : `${KEPT_CANVAS}-${page.name}`, children: stood });
      }
      free.forEach((n) => artsOf(n, rename));
      let place: TreeNode | undefined;
      walk(page.tree, (n) => { if (n.id === KEPT_PLACE) place = n; });
      if (place) delete place.if;
      const into = place ?? page.tree;
      into.children = [...(into.children ?? []), ...free];
    }
    for (const { name, tree } of copy(takePages)) {
      artsOf(tree, rename);
      let as = name;
      for (let i = 2; next.pages.some((p) => p.name === as); i++) as = `${name}-${i}`;
      next.pages.push({ name: as, tree });
    }
    next.arts = arts;
    // A piece may have moved along with one that stayed behind.
    const there = idsOf(next);
    for (const { tree } of next.pages) walk(tree, (n) => {
      if (typeof n.props?.follow === 'string' && !there.has(n.props.follow)) delete n.props.follow;
    });
    return {
      ...next,
      ...(room.scores && { scores: room.scores }), ...(room.types && { types: room.types }),
      ...(room.title !== undefined && { title: room.title }), ...(room.icon !== undefined && { icon: room.icon }),
    };
  };

  const all = build(pieces, pages);
  if (holds(all)) return { document: all, left: 0 };
  // One by one, without those that need something the new room does not have.
  const fits: typeof pieces = [], fit: typeof pages = [];
  for (const p of pieces) if (holds(build([...fits, p], []))) fits.push(p);
  for (const p of pages) if (holds(build([], [...fit, p]))) fit.push(p);
  return { document: build(fits, fit), left: pieces.length - fits.length + pages.length - fit.length };
}
