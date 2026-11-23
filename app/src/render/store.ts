/**
 * Node store (docs/ui/design_renderer.md §5.1–5.2): render nodes by id, with a
 * subscription per node so a patch re-renders only what it touches. Snapshots
 * and patches are validated and applied as one unit. Also holds each input's
 * local text until the logic layer acknowledges it.
 */
import type { NodeId, PageInstanceId, RenderNode } from '../protocol/index.ts';

export interface InputView {
  /** The latest local text. */
  local: string;
  /** A sent change has not been acknowledged yet. */
  pending: boolean;
}

type Listener = () => void;

export type ApplyResult = { ok: true } | { ok: false; reason: string };

type Roots = Record<PageInstanceId, NodeId>;

function validate(nodes: Map<NodeId, RenderNode>, roots: Roots): ApplyResult {
  const rootIds = new Set(Object.values(roots));
  for (const [inst, root] of Object.entries(roots)) {
    if (!nodes.has(root)) return { ok: false, reason: `root "${root}" of "${inst}" is missing` };
  }
  const parentOf = new Map<NodeId, NodeId>();
  for (const n of nodes.values()) {
    for (const c of n.children ?? []) {
      if (!nodes.has(c)) return { ok: false, reason: `"${n.id}" names a missing child "${c}"` };
      if (parentOf.has(c)) return { ok: false, reason: `"${c}" has two parents` };
      if (rootIds.has(c)) return { ok: false, reason: `the root "${c}" cannot be a child` };
      parentOf.set(c, n.id);
    }
  }
  return { ok: true };
}

function sameRoots(a: Roots, b: Roots): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

function duplicates(list: RenderNode[]): string | null {
  const seen = new Set<NodeId>();
  for (const n of list) {
    if (seen.has(n.id)) return n.id;
    seen.add(n.id);
  }
  return null;
}

export class NodeStore {
  private nodes = new Map<NodeId, RenderNode>();
  private roots: Roots = {};
  private rev: number | null = null;
  private nodeListeners = new Map<NodeId, Set<Listener>>();
  private rootListeners = new Set<Listener>();
  private inputs = new Map<NodeId, { local: string; sent: number; acked: number; view: InputView }>();

  get ready(): boolean {
    return this.rev !== null;
  }

  getNode = (id: NodeId): RenderNode | undefined => this.nodes.get(id);
  /** The root node of a page instance, if it is open. */
  getRoot = (instance: PageInstanceId): NodeId | null => this.roots[instance] ?? null;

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
    for (const id of ids) for (const l of [...(this.nodeListeners.get(id) ?? [])]) l();
    if (rootChanged) for (const l of [...this.rootListeners]) l();
  }

  applySnapshot(m: { rev: number; roots: Roots; nodes: RenderNode[]; acks?: Record<NodeId, number> }): ApplyResult {
    const dup = duplicates(m.nodes);
    if (dup) return { ok: false, reason: `duplicate id "${dup}"` };
    const next = new Map(m.nodes.map((n) => [n.id, n]));
    const v = validate(next, m.roots);
    if (!v.ok) return v;
    const touched = new Set([...this.nodes.keys(), ...next.keys()]);
    const rootChanged = !sameRoots(this.roots, m.roots);
    this.nodes = next;
    this.roots = { ...m.roots };
    this.rev = m.rev;
    for (const id of [...this.inputs.keys()]) if (!next.has(id)) this.inputs.delete(id);
    this.applyAcks(m.acks, touched);
    this.notify(touched, rootChanged);
    return { ok: true };
  }

  applyPatch(m: { rev: number; upsert: RenderNode[]; remove: NodeId[]; roots?: Roots; acks?: Record<NodeId, number> }): ApplyResult {
    if (this.rev === null) return { ok: false, reason: 'patch before snapshot' };
    if (m.rev !== this.rev + 1) return { ok: false, reason: `expected rev ${this.rev + 1}, got ${m.rev}` };
    const dup = duplicates(m.upsert);
    if (dup) return { ok: false, reason: `duplicate id "${dup}"` };
    const next = new Map(this.nodes);
    for (const id of m.remove) next.delete(id);
    for (const n of m.upsert) next.set(n.id, n);
    const roots = m.roots ?? this.roots;
    const v = validate(next, roots);
    if (!v.ok) return v;
    const rootChanged = !sameRoots(roots, this.roots);
    this.nodes = next;
    this.roots = { ...roots };
    this.rev = m.rev;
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
