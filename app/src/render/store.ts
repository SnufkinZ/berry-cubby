/**
 * Node store (docs/ui/design_renderer.md §5.1–5.2): render nodes by id, with a
 * subscription per node so a patch re-renders only what it touches. Snapshots
 * and patches are validated and applied as one unit. Also holds each input's
 * local text until the logic layer acknowledges it.
 */
import type { Art } from '../blocks/types';
import type { NodeId, PageInstanceId, RenderNode } from '../protocol/index.ts';

import { patchTree, snapshotTree, type PatchData, type ProtocolTree, type Roots, type SnapshotData } from '../protocol/tree';

export interface InputView {
  /** The latest local text. */
  local: string;
  /** A sent change has not been acknowledged yet. */
  pending: boolean;
}

type Listener = () => void;

export type ApplyResult = { ok: true } | { ok: false; reason: string; missingArt?: true };

function sameRoots(a: Roots, b: Roots): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

/** A stable snapshot of one page, even when another page in the room changes. */
export function pageNodesSnapshot(getTree: () => ProtocolTree | undefined, root: NodeId) {
  let source: ProtocolTree | undefined;
  let page: ReadonlyMap<NodeId, RenderNode> | undefined;
  return () => {
    const tree = getTree();
    if (source === tree) return page;
    source = tree;
    if (!tree?.nodes.has(root)) {
      page = undefined;
      return page;
    }
    let unchanged = page !== undefined;
    for (const [id, node] of page ?? []) {
      if (tree.nodes.get(id) === node) continue;
      unchanged = false;
      break;
    }
    if (unchanged) return page;
    const nodes = new Map<NodeId, RenderNode>();
    const pending = [root];
    for (const id of pending) {
      const node = tree.nodes.get(id);
      if (!node || nodes.has(id)) continue;
      nodes.set(id, node);
      for (const child of node.children ?? []) pending.push(child);
    }
    page = nodes;
    return page;
  };
}

export class NodeStore {
  private tree?: ProtocolTree;
  private pageListeners = new Set<Listener>();
  getTree = () => this.tree;
  subscribeTree = (listener: Listener) => {
    this.pageListeners.add(listener);
    return () => { this.pageListeners.delete(listener); };
  };
  private arts = new Map<string, Art>();

  get blocks(): boolean { return this.tree?.blocks === true; }
  getArt(hash: string): Art | undefined { return this.arts.get(hash); }
  receiveArt(arts: Record<string, Art>) {
    for (const [hash, art] of Object.entries(arts)) this.arts.set(hash, art);
  }
  clearArtCache() { this.arts.clear(); }
  private missingArt(nodes: Iterable<RenderNode>): string | undefined {
    for (const node of nodes) {
      for (const hash of [node.art, node.skin]) {
        if (hash !== undefined && !this.arts.has(hash)) return hash;
      }
    }
  }
  private nodeListeners = new Map<NodeId, Set<Listener>>();
  private rootListeners = new Set<Listener>();
  private inputs = new Map<NodeId, { local: string; sent: number; acked: number; view: InputView }>();

  get ready(): boolean {
    return this.tree !== undefined;
  }

  reset() {
    const touched = this.tree?.nodes.keys() ?? [];
    this.tree = undefined;
    this.inputs.clear();
    this.clearArtCache();
    this.notify(touched, true);
  }

  getNode = (id: NodeId): RenderNode | undefined => this.tree?.nodes.get(id);
  /** The root node of a page instance, if it is open. */
  getRoot = (instance: PageInstanceId): NodeId | null => this.tree?.roots[instance] ?? null;

  subscribeNode(id: NodeId, l: Listener): () => void {
    let set = this.nodeListeners.get(id);
    if (!set) this.nodeListeners.set(id, (set = new Set()));
    set.add(l);
    return () => set.delete(l);
  }

  subscribeRoot = (l: Listener): (() => void) => {
    this.rootListeners.add(l);
    return () => this.rootListeners.delete(l);
  };

  private notify(ids: Iterable<NodeId>, rootChanged: boolean) {
    for (const listener of this.pageListeners) listener();
    for (const id of ids) for (const l of [...(this.nodeListeners.get(id) ?? [])]) l();
    if (rootChanged) for (const l of [...this.rootListeners]) l();
  }

  applySnapshot(m: SnapshotData): ApplyResult {
    const result = snapshotTree(m);
    if (!result.ok) return result;
    const next = result.tree;
    const missing = next.blocks && this.missingArt(next.nodes.values());
    if (missing !== undefined) return { ok: false, reason: 'missing art ' + missing, missingArt: true };
    const touched = new Set([...(this.tree?.nodes.keys() ?? []), ...next.nodes.keys()]);
    const rootChanged = this.tree?.blocks !== next.blocks || !sameRoots(this.tree?.roots ?? {}, next.roots);
    this.tree = next;
    for (const id of this.inputs.keys()) if (!next.nodes.has(id)) this.inputs.delete(id);
    this.applyAcks(m.acks, touched);
    this.notify(touched, rootChanged);
    return { ok: true };
  }

  applyPatch(m: PatchData): ApplyResult {
    const result = patchTree(this.tree, m);
    if (!result.ok) return result;
    const missing = result.tree.blocks && this.missingArt(result.tree.nodes.values());
    if (missing !== undefined) return { ok: false, reason: 'missing art ' + missing, missingArt: true };
    const rootChanged = !sameRoots(this.tree?.roots ?? {}, result.tree.roots);
    this.tree = result.tree;
    const touched = new Set<NodeId>([...m.remove, ...m.upsert.map((n) => n.id)]);
    this.applyAcks(m.acks, touched);
    for (const id of m.remove) this.inputs.delete(id);
    this.notify(touched, rootChanged);
    return { ok: true };
  }

  private applyAcks(acks: Record<NodeId, number> | undefined, touched: Set<NodeId>) {
    for (const [id, seq] of Object.entries(acks ?? {})) {
      const s = this.inputs.get(id);
      if (s && seq > s.acked) {
        s.acked = seq;
        s.view = { local: s.local, pending: s.sent > s.acked };
        touched.add(id);
      }
    }
  }

  /** Records text the user typed (shown at once) and the sequence number it was sent with. */
  localInput(id: NodeId, value: string, seq: number) {
    const s = this.inputs.get(id) ?? { local: '', sent: 0, acked: 0, view: { local: '', pending: false } };
    s.local = value;
    s.sent = seq;
    s.view = { local: value, pending: s.sent > s.acked };
    this.inputs.set(id, s);
    this.notify([id], false);
  }

  getInputView = (id: NodeId): InputView | undefined => this.inputs.get(id)?.view;
}
