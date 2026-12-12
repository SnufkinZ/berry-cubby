/** Pure protocol transitions shared by the engine host and renderer. */
import type { LogicMessage, NodeId, PageInstanceId, RenderNode } from './index';
import { LIGHT_FIELDS } from '../blocks/lightSpec';

export type Roots = Record<PageInstanceId, NodeId>;
export interface ProtocolTree {
  blocks?: true;
  rev: number;
  nodes: ReadonlyMap<NodeId, RenderNode>;
  roots: Roots;
}
type ErrorResult = { ok: false; reason: string };
type TreeResult = { ok: true; tree: ProtocolTree } | ErrorResult;
export type SnapshotData = Omit<Extract<LogicMessage, { type: 'snapshot' }>, 'type' | 'protocol'>;
export type PatchData = Omit<Extract<LogicMessage, { type: 'patch' }>, 'type'>;

function invalidBlockFields(n: RenderNode, blocks?: true): boolean {
  if (!blocks) return n.art !== undefined || n.skin !== undefined || n.artValue !== undefined ||
    n.depth !== undefined || n.light !== undefined || n.follow !== undefined || n.cell?.anchor !== undefined || n.cell?.from !== undefined || n.props.clear !== undefined;
  for (const hash of [n.art, n.skin]) {
    if (hash !== undefined && (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) return true;
  }
  if (n.artValue !== undefined && !Number.isFinite(n.artValue)) return true;
  if (n.depth !== undefined && !['far', 'mid', 'near'].includes(n.depth)) return true;
  if (n.light !== undefined && (typeof n.light !== 'object' || n.light === null ||
    Object.entries(n.light).some(([k, v]) => k === 'shape' ? !['point', 'spot', 'area'].includes(v as string)
      : !(LIGHT_FIELDS as readonly string[]).includes(k) || !Number.isFinite(v)))) return true;
  if (n.follow !== undefined && (typeof n.follow !== 'string' || !n.follow)) return true;
  if (n.props.clear !== undefined && (n.type !== 'page' || n.props.clear !== 'chrome')) return true;
  const c = n.cell;
  if (!c) return false;
  return ![c.x, c.y, c.w, c.h].every(Number.isSafeInteger) || c.w < 1 || c.h < 1 ||
    (c.anchor !== undefined && !['start', 'center', 'end'].includes(c.anchor)) ||
    (c.from !== undefined && c.from !== 'page' && c.from !== 'chrome');
}

function validate(nodes: Map<NodeId, RenderNode>, roots: Roots, blocks?: true): { ok: true } | ErrorResult {
  const rootIds = new Set(Object.values(roots));
  for (const [inst, root] of Object.entries(roots)) {
    if (!nodes.has(root)) return { ok: false, reason: `root "${root}" of "${inst}" is missing` };
  }
  const parentOf = new Map<NodeId, NodeId>();
  for (const n of nodes.values()) {
    if (invalidBlockFields(n, blocks)) return { ok: false, reason: 'invalid block fields on ' + n.id };
    for (const c of n.children ?? []) {
      if (!nodes.has(c)) return { ok: false, reason: `"${n.id}" names a missing child "${c}"` };
      if (parentOf.has(c)) return { ok: false, reason: `"${c}" has two parents` };
      if (rootIds.has(c)) return { ok: false, reason: `the root "${c}" cannot be a child` };
      parentOf.set(c, n.id);
    }
  }
  for (const n of nodes.values()) {
    if (n.cell?.from !== undefined && nodes.get(parentOf.get(n.id) ?? '')?.type !== 'canvas')
      return { ok: false, reason: 'invalid canvas origin on ' + n.id };
  }
  return { ok: true };
}

function duplicates(list: RenderNode[]): string | null {
  const seen = new Set<NodeId>();
  for (const n of list) {
    if (seen.has(n.id)) return n.id;
    seen.add(n.id);
  }
  return null;
}

function finish(rev: number, nodes: Map<NodeId, RenderNode>, roots: Roots, blocks?: true): TreeResult {
  const valid = validate(nodes, roots, blocks);
  return valid.ok ? { ok: true, tree: { ...(blocks && { blocks }), rev, nodes, roots: { ...roots } } } : valid;
}

export function snapshotTree(message: SnapshotData): TreeResult {
  if (message.blocks !== undefined && message.blocks !== true) return { ok: false, reason: 'invalid room mode' };
  const duplicate = duplicates(message.nodes);
  if (duplicate !== null) return { ok: false, reason: `duplicate id "${duplicate}"` };
  return finish(message.rev, new Map(message.nodes.map(node => [node.id, node])), message.roots, message.blocks);
}

export function patchTree(previous: ProtocolTree | undefined, message: PatchData): TreeResult {
  if (!previous) return { ok: false, reason: 'patch before snapshot' };
  if (message.rev !== previous.rev + 1)
    return { ok: false, reason: `expected rev ${previous.rev + 1}, got ${message.rev}` };
  const duplicate = duplicates(message.upsert);
  if (duplicate !== null) return { ok: false, reason: `duplicate id "${duplicate}"` };
  const nodes = new Map(previous.nodes);
  for (const id of message.remove) nodes.delete(id);
  for (const node of message.upsert) nodes.set(node.id, node);
  return finish(message.rev, nodes, message.roots ?? previous.roots, previous.blocks);
}
