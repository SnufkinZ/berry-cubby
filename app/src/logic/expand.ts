/**
 * Expands a stored component tree into a render description
 * (docs/ui/design_renderer.md §4.2, §5.5): resolves v-if chains and v-for,
 * evaluates bindings and text, and records each node's handlers for events.
 */
import { unref } from '@vue/reactivity';

import type { NodeId, PropValue, RenderNode, Segment } from '../protocol/index.ts';
import { LIGHT_FIELDS, lightFromProps } from '../blocks/lightSpec.ts';
import type { Expr, Handler, TreeNode } from '../template/ast.ts';
import { evaluate, EvalError, isSegmentObject, toSegments, type Env } from './evaluate.ts';

export interface NodeHandlers {
  on: Record<string, Handler>;
  model?: Expr;
  locals: Record<string, unknown>;
  /** The page instance the node belongs to. */
  instance: string;
}

export interface Expansion {
  root: NodeId;
  nodes: Map<NodeId, RenderNode>;
  handlers: Map<NodeId, NodeHandlers>;
}

/** The expansion of a room's open page instances. */
export interface RoomExpansion {
  roots: Record<string, NodeId>;
  nodes: Map<NodeId, RenderNode>;
  handlers: Map<NodeId, NodeHandlers>;
}

export interface ExpandOptions {
  /** Present for block rooms; stored names become wire-level object hashes. */
  arts?: Record<string, string>;
  /** The page instance; its id prefixes every node id (`p2/total`). Empty for none. */
  instance?: string;
  /** Names in scope for the whole tree, such as the page's `params`. */
  locals?: Record<string, unknown>;
  evaluateBinding?: (expr: Expr, env: Env, scope: string) => unknown;
}

function propValue(v: unknown): PropValue | undefined {
  v = unref(v);
  if (v === undefined) return undefined;
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date || isSegmentObject(v)) return toSegments(v);
  if (Array.isArray(v) && v.every((x) => typeof x === 'string' || isSegmentObject(x))) return v as Segment[];
  throw new EvalError('this value cannot be passed to a component');
}

export function expandTree(
  tree: TreeNode,
  bindings: Record<string, unknown>,
  helpers: Record<string, unknown>,
  { instance = '', locals: rootLocals = {}, arts, evaluateBinding = evaluate }: ExpandOptions = {},
): Expansion {
  const prefix = instance ? `${instance}/` : '';
  const nodes = new Map<NodeId, RenderNode>();
  const handlers = new Map<NodeId, NodeHandlers>();
  const followers: { node: RenderNode; target: string; suffix: string }[] = [];
  const enclosing = new Map<string, string>();
  const env = (locals: Record<string, unknown>): Env => ({ locals, bindings, helpers });

  function build(n: TreeNode, locals: Record<string, unknown>, suffix: string): NodeId {
    const id = prefix + n.id + suffix;
    if (nodes.has(id)) throw new EvalError(`duplicate node id "${id}"`);
    const e = env(locals);
    const props: Record<string, PropValue> = {};
    for (const [k, v] of Object.entries(n.props ?? {})) props[k] = v as PropValue;
    for (const [k, x] of Object.entries(n.bind ?? {})) {
      let v: PropValue | undefined;
      try {
        v = propValue(evaluateBinding(x, e, suffix));
      } catch (err) {
        throw new EvalError(`${id} :${k}: ${(err as Error).message}`, { cause: err });
      }
      if (v !== undefined) props[k] = v;
    }
    const node: RenderNode = { id, type: n.type, props };
    if (arts) {
      for (const key of ['art', 'skin'] as const) {
        const name = props[key];
        if (name != null) {
          if (typeof name !== 'string' || !Object.hasOwn(arts, name)) throw new EvalError(id + ': unknown ' + key + ' ' + name);
          node[key] = arts[name];
        }
        delete props[key];
      }
      if (props.artValue != null) {
        if (typeof props.artValue !== 'number' || !Number.isFinite(props.artValue)) throw new EvalError(id + ': invalid artValue');
        node.artValue = props.artValue;
      }
      delete props.artValue;
      if (props.depth != null) {
        const depth = props.depth;
        if (depth !== 'far' && depth !== 'mid' && depth !== 'near') throw new EvalError(id + ': invalid depth');
        node.depth = depth;
      }
      delete props.depth;
      const light = lightFromProps(props);
      if (light) node.light = light;
      for (const key of ['light', ...LIGHT_FIELDS.map(f => `light-${f}`)]) delete props[key];
      if (typeof props.follow === 'string' && props.follow) followers.push({ node, target: props.follow, suffix });
      delete props.follow;
    }
    if (n.model) {
      const v = unref(evaluateBinding(n.model, e, suffix));
      props.value = v === null || v === undefined ? '' : String(v);
    }
    if (n.text) {
      const segs: Segment[] = [];
      for (const part of n.text) {
        if (typeof part === 'string') segs.push(part);
        else {
          try {
            segs.push(...toSegments(evaluateBinding(part.e, e, suffix)));
          } catch (err) {
            throw new EvalError(`${id} text: ${(err as Error).message}`, { cause: err });
          }
        }
      }
      node.text = segs;
    }
    const events = [...Object.keys(n.on ?? {})];
    if (n.model && !events.includes('input')) events.push('input');
    if (events.length) {
      node.events = events;
      handlers.set(id, { on: n.on ?? {}, ...(n.model ? { model: n.model } : {}), locals, instance });
    }
    if (n.cell) node.cell = { ...n.cell };
    if (n.children) node.children = children(n.children, locals, suffix);
    nodes.set(id, node);
    return id;
  }

  /** Hide: the node and what is in it are left out (building system §14). */
  function isHidden(n: TreeNode, locals: Record<string, unknown>, suffix: string): boolean {
    return n.bind?.hidden ? !!unref(evaluateBinding(n.bind.hidden, env(locals), suffix)) : n.props?.hidden === true;
  }

  function children(list: TreeNode[], locals: Record<string, unknown>, suffix: string): NodeId[] {
    const out: NodeId[] = [];
    let chainTaken = false; // an earlier branch of the current v-if chain was rendered
    for (const c of list) {
      if (c.for) {
        out.push(...repeat(c, locals, suffix));
        chainTaken = false;
        continue;
      }
      let show = true;
      if (c.if !== undefined) {
        show = !!evaluateBinding(c.if, env(locals), suffix);
        chainTaken = show;
      } else if (c.elseIf !== undefined) {
        show = !chainTaken && !!evaluateBinding(c.elseIf, env(locals), suffix);
        chainTaken = chainTaken || show;
      } else if (c.else) {
        show = !chainTaken;
        chainTaken = false;
      } else {
        chainTaken = false;
      }
      if (show && !isHidden(c, locals, suffix)) out.push(build(c, locals, suffix));
    }
    return out;
  }

  function repeat(c: TreeNode, locals: Record<string, unknown>, suffix: string): NodeId[] {
    const f = c.for!;
    const src = unref(evaluateBinding(f.in, env(locals), suffix));
    const items: unknown[] =
      typeof src === 'number' ? Array.from({ length: Math.max(0, Math.floor(src)) }, (_, i) => i + 1) : Array.isArray(src) ? src : [];
    if (!Array.isArray(src) && typeof src !== 'number' && src !== null && src !== undefined) {
      throw new EvalError(`${c.id}: v-for needs a list`);
    }
    const out: NodeId[] = [];
    const seen = new Set<string>();
    items.forEach((item, index) => {
      const inner = { ...locals, [f.each]: item, ...(f.index ? { [f.index]: index } : {}) };
      const key = String(unref(evaluateBinding(f.key, env(inner), JSON.stringify([suffix, index]))));
      if (seen.has(key)) throw new EvalError(`${c.id}: duplicate v-for key "${key}"`);
      seen.add(key);
      if (c.if !== undefined && !evaluateBinding(c.if, env(inner), `${suffix}#${key}`)) return;
      const childSuffix = `${suffix}#${key}`;
      if (isHidden(c, inner, childSuffix)) return;
      enclosing.set(childSuffix, suffix);
      out.push(build(c, inner, childSuffix));
    });
    return out;
  }

  const root = build(tree, rootLocals, '');
  for (const { node, target, suffix } of followers) {
    for (let scope: string | undefined = suffix; scope !== undefined; scope = enclosing.get(scope)) {
      const id = prefix + target + scope;
      if (nodes.has(id)) {
        node.follow = id;
        break;
      }
    }
  }
  return { root, nodes, handlers };
}
