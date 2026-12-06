/**
 * Structural patches and the function that applies them (docs/ui/
 * design_block_world.md §4.10). The room history applies each patch once,
 * when a change is committed (design_patch_log §5.2). Pure and
 * deterministic: it reads no pack, density, language, data or time.
 */
import type { Cell, Json } from '../protocol/index.ts';
import { applyHand, type HandOp } from '../music/hand.ts';
import type { Expr, Handler, TreeNode } from '../template/ast.ts';
import type { DataManifest, RoomTypes } from '../protocol/persistence.ts';
import type { Art } from './types.ts';

export interface RoomPage {
  name: string;
  tree: TreeNode;
}

/** The parts of a room document that patches change; other fields pass through. */
export interface RoomUi {
  pages: RoomPage[];
  /** Art by name. */
  arts: Record<string, Art>;
  /** Score text by name (design_music §4.2); absent is none. */
  scores?: Record<string, string>;
  script?: string;
  data?: DataManifest;
  /** The record types the room's code defines (data layer §4.1.1). */
  types?: RoomTypes;
  /** A room she built: its title in her words, and the art drawn as its icon (design_agent §4.5). */
  title?: string;
  icon?: string;
}

export interface StructuralPatch {
  id: string;
  ops: PatchOp[];
}

export type Place =
  | { after: string }
  | { before: string }
  | { first: true }
  | { last: true }
  | { cell: Cell };

export type PatchOp =
  | { op: 'add'; parent: string; at: Place; node: TreeNode }
  | { op: 'remove'; node: string }
  | { op: 'move'; node: string; parent?: string; at: Place }
  | { op: 'set'; node: string; props: Record<string, Json | null> }
  | { op: 'bind'; node: string; bind: Record<string, Expr | null> }
  | { op: 'on'; node: string; on: Record<string, Handler | null> }
  | { op: 'text'; node: string; text: TreeNode['text'] }
  | { op: 'hide'; node: string; hidden: boolean }
  | { op: 'art.put'; name: string; art: Art }
  | { op: 'art.remove'; name: string }
  /** A score, by name like art (design_music §4.2). */
  | { op: 'score.put'; name: string; abc: string }
  | { op: 'score.remove'; name: string }
  /** Her hand on a music wall, written back into the score (design_music §4.4.1). */
  | HandOp
  | { op: 'script'; script: string; data?: DataManifest }
  /** Binds the room to a type by this name; with `change`, the store also puts the definition (data layer §4.1.1). */
  | { op: 'type.put'; name: string; type: RoomTypes[string]; change?: true; base?: string; failed?: 'keep'; convert?: string }
  /** Unbinds a name; with `remove`, the store removes the type. */
  | { op: 'type.drop'; name: string; id?: string; remove?: true }
  /** A new page, its node with its subtree; after the page named, else last. */
  | { op: 'page.add'; name: string; node: TreeNode; after?: string }
  /** Any page but the first, with everything on it. */
  | { op: 'page.remove'; name: string }
  | { op: 'page.rename'; name: string; to: string }
  /** A room she built: its title, and its icon by art name (`null` takes the icon away). */
  | { op: 'room.set'; title?: string; icon?: string | null };

/** The largest icon art, in blocks a side. */
export const ICON_BLOCKS = 16;
export const TITLE_CHARS = 40;
function fitsIcon(art: Art) {
  const most = art.grain === 'half' ? ICON_BLOCKS * 2 : ICON_BLOCKS;
  return art.base.every((s) => s.w <= most && s.h <= most);
}

/** A page name: lowercase letters, digits and dashes (navigation §4.4). */
export const PAGE_NAME = /^[a-z][a-z0-9-]{0,39}$/;

export type PatchFailure = 'missing-target' | 'duplicate-id' | 'bad-place' | 'not-allowed';

export type PatchResult = { id: string; ok: true } | { id: string; ok: false; op: number; reason: PatchFailure; detail?: string };

/** What the room's vocabulary allows; by default everything. */
export interface OverlayRules {
  allowType?: (type: string) => boolean;
  allowProp?: (type: string, prop: string) => boolean;
}

/** Containers that place children by cell; every other container flows. */
export const CANVAS_TYPES: ReadonlySet<string> = new Set(['canvas']);

class Fail extends Error {
  reason: PatchFailure;
  /** What went wrong, in words, where the reason alone does not say. */
  detail?: string;
  constructor(reason: PatchFailure, detail?: string) {
    super(reason);
    this.reason = reason;
    this.detail = detail;
  }
}

/** Whether `id` is an id or art name that patch `patchId` may create. */
export function createdBy(patchId: string, id: string): boolean {
  const prefix = `u.${patchId}.`;
  return id.startsWith(prefix) && /^[1-9]\d*$/.test(id.slice(prefix.length));
}

interface Index {
  node: Map<string, TreeNode>;
  parent: Map<string, TreeNode>;
  roots: Set<string>;
}

function index(room: RoomUi): Index {
  const idx: Index = { node: new Map(), parent: new Map(), roots: new Set() };
  const walk = (n: TreeNode, parent: TreeNode | null) => {
    idx.node.set(n.id, n);
    if (parent) idx.parent.set(n.id, parent);
    for (const c of n.children ?? []) walk(c, n);
  };
  for (const p of room.pages) {
    idx.roots.add(p.tree.id);
    walk(p.tree, null);
  }
  return idx;
}

function target(idx: Index, id: string): TreeNode {
  const n = idx.node.get(id);
  if (!n) throw new Fail('missing-target');
  return n;
}

function insert(parent: TreeNode, child: TreeNode, at: Place) {
  const canvas = CANVAS_TYPES.has(parent.type);
  if (canvas !== 'cell' in at) throw new Fail('bad-place');
  const list = (parent.children ??= []);
  if ('cell' in at) {
    child.cell = { ...at.cell };
    list.push(child);
    return;
  }
  let i = list.length;
  if ('first' in at) i = 0;
  else if ('after' in at || 'before' in at) {
    const anchor = 'after' in at ? at.after : at.before;
    const k = list.findIndex(c => c.id === anchor);
    if (k >= 0) i = 'after' in at ? k + 1 : k;
  }
  list.splice(i, 0, child);
}

function detach(idx: Index, n: TreeNode) {
  const p = idx.parent.get(n.id)!;
  p.children = p.children!.filter(c => c !== n);
  if (!p.children.length) delete p.children;
}

function checkProps(rules: OverlayRules, type: string, keys: string[]) {
  if (rules.allowType && !rules.allowType(type)) throw new Fail('not-allowed');
  if (rules.allowProp) for (const k of keys) if (!rules.allowProp(type, k)) throw new Fail('not-allowed');
}

function apply(room: RoomUi, patch: StructuralPatch, op: PatchOp, rules: OverlayRules) {
  const idx = index(room);
  switch (op.op) {
    case 'add': {
      const parent = target(idx, op.parent);
      const walk = (n: TreeNode) => {
        if (idx.node.has(n.id) || room.arts[n.id]) throw new Fail('duplicate-id');
        if (!createdBy(patch.id, n.id)) throw new Fail('not-allowed');
        checkProps(rules, n.type, Object.keys(n.props ?? {}));
        idx.node.set(n.id, n);
        n.children?.forEach(walk);
      };
      const node = structuredCopy(op.node);
      walk(node);
      insert(parent, node, op.at);
      return;
    }
    case 'remove': {
      const n = target(idx, op.node);
      if (idx.roots.has(n.id)) throw new Fail('not-allowed');
      detach(idx, n);
      return;
    }
    case 'move': {
      const n = target(idx, op.node);
      if (idx.roots.has(n.id)) throw new Fail('not-allowed');
      const parent = op.parent === undefined ? idx.parent.get(n.id)! : target(idx, op.parent);
      for (let p: TreeNode | undefined = parent; p; p = idx.parent.get(p.id)) if (p === n) throw new Fail('bad-place');
      detach(idx, n);
      if (!('cell' in op.at)) delete n.cell;
      let at = op.at;
      if ('cell' in at && n.cell?.anchor && at.cell.anchor === undefined) {
        at = { cell: { ...at.cell, anchor: n.cell.anchor } };
      }
      insert(parent, n, at);
      return;
    }
    case 'set': {
      const n = target(idx, op.node);
      checkProps(rules, n.type, Object.keys(op.props));
      const props = { ...(n.props ?? {}) };
      for (const [k, v] of Object.entries(op.props)) {
        if (v === null) delete props[k];
        else props[k] = structuredCopy(v);
      }
      if (Object.keys(props).length) n.props = props;
      else delete n.props;
      return;
    }
    case 'bind': {
      const n = target(idx, op.node);
      checkProps(rules, n.type, Object.keys(op.bind));
      const bind = { ...(n.bind ?? {}) };
      for (const [k, v] of Object.entries(op.bind)) {
        if (v === null) delete bind[k];
        else bind[k] = structuredCopy(v);
      }
      if (Object.keys(bind).length) n.bind = bind;
      else delete n.bind;
      return;
    }
    case 'on': {
      const n = target(idx, op.node);
      const on = { ...(n.on ?? {}) };
      for (const [k, h] of Object.entries(op.on)) {
        if (h === null) delete on[k];
        else on[k] = structuredCopy(h);
      }
      if (Object.keys(on).length) n.on = on;
      else delete n.on;
      return;
    }
    case 'text': {
      const n = target(idx, op.node);
      if (op.text === undefined) delete n.text;
      else n.text = structuredCopy(op.text);
      return;
    }
    case 'hide': {
      const n = target(idx, op.node);
      const props = { ...(n.props ?? {}) };
      if (op.hidden) props.hidden = true;
      else delete props.hidden;
      if (Object.keys(props).length) n.props = props;
      else delete n.props;
      return;
    }
    case 'art.put': {
      if (!(op.name in room.arts)) {
        if (createdBy(patch.id, op.name)) {
          if (idx.node.has(op.name)) throw new Fail('duplicate-id');
        } else if (op.name.startsWith('u.')) throw new Fail('missing-target');
        else throw new Fail('not-allowed');
      }
      if (room.icon === op.name && !fitsIcon(op.art)) throw new Fail('not-allowed');
      room.arts[op.name] = structuredCopy(op.art);
      return;
    }
    case 'art.remove': {
      if (!(op.name in room.arts)) throw new Fail('missing-target');
      if (room.icon === op.name) throw new Fail('not-allowed');
      delete room.arts[op.name];
      return;
    }
    case 'score.put': {
      const scores = room.scores ?? {};
      if (!(op.name in scores)) {
        if (createdBy(patch.id, op.name)) {
          if (idx.node.has(op.name) || op.name in room.arts) throw new Fail('duplicate-id');
        } else if (op.name.startsWith('u.')) throw new Fail('missing-target', `the room has no score "${op.name}"`);
        else throw new Fail('not-allowed', 'a new score is named new.1, new.2 …, like a new node');
      }
      if (typeof op.abc !== 'string') throw new Fail('not-allowed');
      room.scores = { ...scores, [op.name]: op.abc };
      return;
    }
    case 'score.remove': {
      if (!room.scores || !(op.name in room.scores)) throw new Fail('missing-target');
      if ([...idx.node.values()].some(n => n.type === 'music' && n.props?.score === op.name)) throw new Fail('not-allowed', 'a music wall still plays it; remove the wall first');
      const { [op.name]: _, ...rest } = room.scores;
      if (Object.keys(rest).length) room.scores = rest;
      else delete room.scores;
      return;
    }
    case 'wall.place':
    case 'wall.lift': {
      const text = room.scores?.[op.score];
      if (text === undefined) throw new Fail('missing-target', `the room has no score "${op.score}"`);
      const done = applyHand(text, op);
      if (!done.ok) throw new Fail(done.reason === 'not-found' ? 'missing-target' : 'not-allowed', done.message);
      room.scores = { ...room.scores, [op.score]: done.text };
      return;
    }
    case 'page.add': {
      if (!PAGE_NAME.test(op.name) || room.pages.some(p => p.name === op.name) || op.node.type !== 'page') throw new Fail('not-allowed');
      const tree = structuredCopy(op.node);
      const walk = (n: TreeNode) => {
        if (idx.node.has(n.id) || room.arts[n.id]) throw new Fail('duplicate-id');
        if (!createdBy(patch.id, n.id)) throw new Fail('not-allowed');
        checkProps(rules, n.type, Object.keys(n.props ?? {}));
        idx.node.set(n.id, n);
        n.children?.forEach(walk);
      };
      walk(tree);
      const at = op.after === undefined ? room.pages.length : room.pages.findIndex(p => p.name === op.after) + 1;
      if (at === 0) throw new Fail('missing-target');
      room.pages.splice(at, 0, { name: op.name, tree });
      return;
    }
    case 'page.remove': {
      const at = room.pages.findIndex(p => p.name === op.name);
      if (at < 0) throw new Fail('missing-target');
      if (at === 0) throw new Fail('not-allowed');
      room.pages.splice(at, 1);
      return;
    }
    case 'page.rename': {
      const page = room.pages.find(p => p.name === op.name);
      if (!page) throw new Fail('missing-target');
      if (!PAGE_NAME.test(op.to) || room.pages.some(p => p.name === op.to)) throw new Fail('not-allowed');
      page.name = op.to;
      return;
    }
    case 'room.set': {
      if (room.title === undefined) throw new Fail('not-allowed');
      if (op.title !== undefined) {
        const title = op.title.trim();
        if (!title || [...title].length > TITLE_CHARS) throw new Fail('not-allowed');
        room.title = title;
      }
      if (op.icon === null) delete room.icon;
      else if (op.icon !== undefined) {
        const art = room.arts[op.icon];
        if (!art) throw new Fail('missing-target');
        if (!fitsIcon(art)) throw new Fail('not-allowed');
        room.icon = op.icon;
      }
      return;
    }
    case 'type.put': {
      if (room.script === undefined) throw new Fail('not-allowed');
      room.types = { ...room.types, [op.name]: structuredCopy(op.type) };
      return;
    }
    case 'type.drop': {
      if (room.script === undefined) throw new Fail('not-allowed');
      if (room.types && Object.hasOwn(room.types, op.name)) {
        const { [op.name]: _, ...rest } = room.types;
        if (Object.keys(rest).length) room.types = rest;
        else delete room.types;
      }
      return;
    }
    case 'script': {
      if (room.script === undefined) throw new Fail('not-allowed');
      room.script = op.script;
      if (op.data) room.data = structuredCopy(op.data);
      else delete room.data;
      return;
    }
  }
}

function structuredCopy<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

/**
 * Applies patches in order, each all or nothing, to a copy of the base. Any
 * other field of the document is carried over unchanged.
 */
export function applyOverlay<D extends RoomUi>(
  base: D,
  patches: readonly StructuralPatch[],
  rules: OverlayRules = {},
): { tree: D; results: PatchResult[] } {
  let tree = structuredCopy(base);
  const results: PatchResult[] = [];
  for (const patch of patches) {
    const work = structuredCopy(tree);
    let failed: PatchResult | null = null;
    for (let i = 0; i < patch.ops.length; i++) {
      try {
        apply(work, patch, patch.ops[i], rules);
      } catch (e) {
        if (!(e instanceof Fail)) throw e;
        failed = { id: patch.id, ok: false, op: i, reason: e.reason, ...(e.detail && { detail: e.detail }) };
        break;
      }
    }
    if (failed) results.push(failed);
    else {
      tree = work;
      results.push({ id: patch.id, ok: true });
    }
  }
  return { tree, results };
}
