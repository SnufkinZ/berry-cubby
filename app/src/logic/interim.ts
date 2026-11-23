/**
 * Interim logic layer (docs/ui/design_renderer.md §5.5): runs rooms compiled
 * into the app, speaking protocol v0, until the isolated engine exists. It
 * has no way to accept source text, a tree from the network or a module path
 * at run time: the only rooms it knows are the ones passed in at build time.
 *
 * Reuses @vue/reactivity's primitives, not the Vue runtime; scheduling is
 * defined here. Per render message: run the handler (or write the model),
 * run changed watchers until quiet (depth-limited), then send one patch.
 *
 * Pages (docs/ui/design_navigation.md §4.4): nothing is sent before the
 * render side's first `pages`, which is answered by the first snapshot
 * covering the open instances; later `pages` are answered by patches. A
 * script's navigation calls become `navigate` requests, sent after the
 * message's patch and dropped if the message fails.
 */
import { computed as vueComputed, effectScope, ReactiveEffect, isRef, ref, shallowRef, toRaw, unref, type EffectScope, type Ref } from '@vue/reactivity';

import type {
  Json,
  LogicConnection,
  LogicLayer,
  LogicMessage,
  NavigateRequest,
  NodeId,
  PageInstance,
  Params,
  Problem,
  RenderMessage,
  RenderNode,
  RoomRef,
} from '../protocol/index.ts';
import type { CompiledPage } from '../template/compile.ts';
import { EVENT_VALUE } from '../template/ast.ts';
import { evaluate, EvalError, HELPER_IMPLS, readProperty } from './evaluate.ts';
import { expandTree, type NodeHandlers, type RoomExpansion } from './expand.ts';

/** The navigation part of the `room` API (design_navigation §4.3). Every call is a request. */
export interface RoomNavigation {
  push(page: string, params?: Params): void;
  sheet(page: string, params?: Params): void;
  back(): void;
  go(room: string, target?: { page?: string } & Params): void;
}

export interface ScriptApi {
  room: RoomNavigation;
  useState<T>(name: string, initial: T): Ref<T>;
  computed<T>(getter: () => T): Readonly<Ref<T>>;
  watch<T>(source: Ref<T> | (() => T), cb: (value: T, old: T) => void, options?: { deep?: boolean }): () => void;
  t: typeof HELPER_IMPLS.t;
  fmt: typeof HELPER_IMPLS.fmt;
}

export interface CompiledRoom {
  id: string;
  /** In template order; the first is the root page. */
  pages: CompiledPage[];
  setup(api: ScriptApi, props: Record<string, Json>): Record<string, unknown>;
}

/** Most rounds of watchers one message may trigger before it is stopped. */
export const WATCH_DEPTH_LIMIT = 20;

type Runner<T> = () => T;

/** A tracked function that marks itself dirty instead of re-running. */
function lazyEffect<T>(fn: () => T, onDirty: () => void): Runner<T> {
  const e = new ReactiveEffect(fn);
  e.scheduler = onDirty;
  return () => e.run();
}

function traverse(v: unknown, seen = new Set<unknown>()): unknown {
  v = unref(v);
  if (!v || typeof v !== 'object' || seen.has(v)) return v;
  seen.add(v);
  for (const k of Object.keys(v as object)) traverse((v as Record<string, unknown>)[k], seen);
  return v;
}

/** A deep copy of plain state (arrays, objects, dates), without reactive proxies. */
function cloneRaw(v: unknown): unknown {
  v = toRaw(v);
  if (Array.isArray(v)) return v.map(cloneRaw);
  if (v instanceof Date) return new Date(v.getTime());
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = cloneRaw(x);
    return o;
  }
  return v;
}

function sameNode(a: RenderNode, b: RenderNode): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

class RoomInstance implements LogicConnection {
  private listeners = new Set<(m: LogicMessage) => void>();
  private outbox: LogicMessage[] = [];
  private inbox: RenderMessage[] = [];
  private draining = false;
  private closed = false;
  private rev = 0;
  private state = new Map<string, Ref<unknown>>();
  private watchers: { runner: Runner<unknown>; cb: (v: unknown, o: unknown) => void; old: unknown; dirty: boolean; deep: boolean }[] = [];
  /** Owns every effect the room creates, so closing stops them all. */
  private scope: EffectScope = effectScope(true);
  private renderRunner: Runner<RoomExpansion> | null = null;
  /** The open page instances, as last sent by the render side; read by the render effect. */
  private openPages = shallowRef<PageInstance[]>([]);
  /** Whether the first snapshot was sent (after the first `pages`). */
  private described = false;
  /** The instance whose handler is running, for navigation requests. */
  private currentInstance = '';
  /** Navigation requests of the message being handled; sent after its patch. */
  private pendingNav: NavigateRequest[] = [];
  private renderDirty = true;
  private bindings: Record<string, unknown> = {};
  private last: RoomExpansion | null = null;
  /** The latest input sequence handled per field; snapshots carry it. */
  private handledInputs: Record<NodeId, number> = {};
  private room: CompiledRoom | undefined;

  constructor(room: CompiledRoom | undefined, ref: RoomRef, props: Record<string, Json>) {
    this.room = room;
    queueMicrotask(() => this.start(ref, props));
  }

  // ── connection ─────────────────────────────────────────────────────────
  send(msg: RenderMessage): void {
    if (this.closed) return;
    this.inbox.push(msg);
    if (!this.draining) {
      this.draining = true;
      queueMicrotask(() => this.drain());
    }
  }

  subscribe(listener: (m: LogicMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    this.closed = true;
    this.listeners.clear();
    this.scope.stop();
  }

  private emit(m: LogicMessage) {
    this.outbox.push(m);
    queueMicrotask(() => {
      const next = this.outbox.shift();
      if (!next || this.closed) return;
      for (const l of [...this.listeners]) l(next);
    });
  }

  private problem(p: Problem) {
    this.emit({ type: 'problem', problem: p });
  }

  // ── script API ─────────────────────────────────────────────────────────
  private api(): ScriptApi {
    return {
      useState: <T,>(name: string, initial: T) => {
        if (!this.state.has(name)) this.state.set(name, ref(initial) as Ref<unknown>);
        return this.state.get(name) as Ref<T>;
      },
      computed: <T,>(getter: () => T) => vueComputed(getter),
      watch: <T,>(source: Ref<T> | (() => T), cb: (value: T, old: T) => void, options?: { deep?: boolean }) => {
        const deep = !!options?.deep;
        const getter = isRef(source) ? () => source.value : (source as () => T);
        const w = {
          runner: lazyEffect<unknown>(() => (deep ? traverse(getter()) : getter()), () => {
            w.dirty = true;
          }),
          cb: cb as (v: unknown, o: unknown) => void,
          old: undefined as unknown,
          dirty: false,
          deep,
        };
        w.old = w.runner();
        this.watchers.push(w);
        return () => {
          this.watchers = this.watchers.filter((x) => x !== w);
        };
      },
      room: {
        push: (page, params = {}) => this.navigate({ action: 'push', page, params }),
        sheet: (page, params = {}) => this.navigate({ action: 'sheet', page, params }),
        back: () => this.navigate({ action: 'back' }),
        go: (room, target = {}) => {
          const { page, ...params } = target;
          this.navigate({ action: 'go', room, ...(page !== undefined ? { page } : {}), params: params as Params });
        },
      },
      t: HELPER_IMPLS.t,
      fmt: HELPER_IMPLS.fmt,
    };
  }

  private navigate(r: Omit<NavigateRequest, 'type' | 'from'>) {
    this.pendingNav.push({ type: 'navigate', from: this.currentInstance, ...r });
  }

  private flushNav() {
    const out = this.pendingNav;
    this.pendingNav = [];
    for (const r of out) this.emit(r);
  }

  // ── lifecycle ──────────────────────────────────────────────────────────
  private start(ref: RoomRef, props: Record<string, Json>) {
    if (this.closed) return;
    const room = this.room;
    if (!room) {
      this.problem({ code: 'unknown_room', detail: `no bundled room "${ref.id}"` });
      return;
    }
    try {
      this.bindings = this.scope.run(() => room.setup(this.api(), props)) ?? {};
    } catch (e) {
      this.problem({ code: 'setup_failed', detail: (e as Error).message });
      return;
    }
    this.renderRunner = this.scope.run(
      () =>
        lazyEffect(
          () => this.expandPages(room),
          () => {
            this.renderDirty = true;
          },
        ),
    )!;
    // Navigation calls made while setting up answer nothing the user did.
    this.pendingNav = [];
  }

  /** Expands every open page instance, each with its params and id prefix. */
  private expandPages(room: CompiledRoom): RoomExpansion {
    const nodes = new Map<NodeId, RenderNode>();
    const handlers = new Map<NodeId, NodeHandlers>();
    const roots: Record<string, NodeId> = {};
    for (const inst of this.openPages.value) {
      const page = room.pages.find((p) => p.name === inst.page);
      if (!page) continue; // reported when the list arrived
      const x = expandTree(page.tree, this.bindings, HELPER_IMPLS, {
        instance: inst.instance,
        locals: { params: Object.freeze({ ...inst.params }) },
      });
      for (const [id, n] of x.nodes) nodes.set(id, n);
      for (const [id, h] of x.handlers) handlers.set(id, h);
      roots[inst.instance] = x.root;
    }
    return { roots, nodes, handlers };
  }

  private setPages(open: PageInstance[]) {
    const room = this.room!;
    const seen = new Set<string>();
    const valid: PageInstance[] = [];
    for (const p of open) {
      if (seen.has(p.instance)) {
        this.problem({ code: 'bad_pages', detail: `instance "${p.instance}" is listed twice` });
        continue;
      }
      seen.add(p.instance);
      if (!room.pages.some((x) => x.name === p.page)) {
        this.problem({ code: 'unknown_page', detail: `no page "${p.page}" in room "${room.id}"` });
        continue;
      }
      valid.push(p);
    }
    this.openPages.value = valid;
  }

  private render(): RoomExpansion | null {
    if (!this.renderRunner) return null;
    try {
      const x = this.renderRunner();
      this.renderDirty = false;
      return x;
    } catch (e) {
      this.renderDirty = false;
      this.problem({ code: 'render_failed', detail: (e as Error).message });
      return null;
    }
  }

  private snapshot() {
    const x = this.render() ?? this.last;
    if (!x) return;
    this.last = x;
    this.described = true;
    const acks: Record<NodeId, number> = {};
    for (const [id, seq] of Object.entries(this.handledInputs)) if (x.nodes.has(id)) acks[id] = seq;
    this.emit({
      type: 'snapshot',
      protocol: 0,
      rev: this.rev,
      roots: { ...x.roots },
      nodes: [...x.nodes.values()],
      ...(Object.keys(acks).length ? { acks } : {}),
    });
  }

  private drain() {
    while (this.inbox.length && !this.closed) {
      const msg = this.inbox.shift()!;
      if (!this.renderRunner) continue; // the room failed to start; already reported
      if (msg.type === 'pages') {
        this.setPages(msg.open);
        if (!this.described) this.snapshot();
        else this.patch({});
        continue;
      }
      if (!this.described) continue; // nothing is on screen before the first pages
      if (msg.type === 'resync') {
        if (this.renderDirty) this.flushWatchers();
        this.snapshot();
        continue;
      }
      // One message is all or nothing: if its handler or a watcher fails, state
      // goes back to how it was before the message, and the screen keeps the
      // last good description.
      const checkpoint = this.checkpoint();
      const acks: Record<NodeId, number> = {};
      const ok = this.handle(msg, acks) && this.flushWatchers();
      if (!ok) {
        this.restore(checkpoint);
        this.pendingNav = [];
      }
      this.patch(acks);
      this.flushNav();
    }
    this.draining = false;
  }

  private checkpoint(): Map<string, unknown> {
    return new Map([...this.state].map(([name, r]) => [name, cloneRaw(r.value)]));
  }

  private restore(checkpoint: Map<string, unknown>) {
    for (const [name, v] of checkpoint) this.state.get(name)!.value = v;
    // Re-baseline watchers without calling them: the message never happened.
    for (const w of this.watchers) {
      w.dirty = false;
      try {
        w.old = w.runner();
      } catch {
        // already reported
      }
    }
  }

  /** Returns false if the handler failed. */
  private handle(msg: Extract<RenderMessage, { type: 'event' | 'input' }>, acks: Record<NodeId, number>): boolean {
    const h = this.last?.handlers.get(msg.node);
    if (msg.type === 'input') {
      acks[msg.node] = msg.seq;
      this.handledInputs[msg.node] = msg.seq;
    }
    if (!h) return true; // the node no longer exists
    this.currentInstance = h.instance;
    try {
      if (msg.type === 'input') {
        if (h.model) this.assign(h.model, msg.value, h.locals);
        if (h.on.input) this.call(h.on.input, msg.value, h.locals);
        return true;
      }
      const handler = h.on[msg.event];
      if (handler) this.call(handler, msg.value, h.locals);
      return true;
    } catch (e) {
      this.problem({ node: msg.node, code: 'handler_failed', detail: (e as Error).message });
      return false;
    } finally {
      this.currentInstance = '';
    }
  }

  private call(h: { f: string; args: import('../template/ast.ts').Expr[] | null }, value: unknown, locals: Record<string, unknown>) {
    const env = { locals: { ...locals, [EVENT_VALUE]: value }, bindings: this.bindings, helpers: HELPER_IMPLS };
    const fn = unref(this.bindings[h.f]);
    if (typeof fn !== 'function') throw new EvalError(`"${h.f}" is not a function`);
    const args = h.args ? h.args.map((a) => evaluate(a, env)) : value === undefined ? [] : [value];
    fn(...args);
  }

  private assign(target: import('../template/ast.ts').Expr, value: string, locals: Record<string, unknown>) {
    const env = { locals, bindings: this.bindings, helpers: HELPER_IMPLS };
    if (target.t === 'id') {
      const b = this.bindings[target.n];
      if (!isRef(b)) throw new EvalError(`"${target.n}" is not a state value`);
      (b as Ref<unknown>).value = value;
      return;
    }
    if (target.t === 'mem') {
      const o = evaluate(target.o, env);
      const k = evaluate(target.p, env);
      readProperty(o, k); // rejects forbidden names
      if (!o || typeof o !== 'object') throw new EvalError('v-model target is not an object');
      (o as Record<string, unknown>)[String(k)] = value;
    }
  }

  /** Returns false if a watcher failed (reading its source or in its callback) or the chain ran away. */
  private flushWatchers(): boolean {
    for (let depth = 0; ; depth++) {
      const dirty = this.watchers.filter((w) => w.dirty);
      if (!dirty.length) return true;
      if (depth >= WATCH_DEPTH_LIMIT) {
        for (const w of dirty) w.dirty = false;
        this.problem({ code: 'watch_depth', detail: `watchers kept changing state after ${WATCH_DEPTH_LIMIT} rounds` });
        return false;
      }
      for (const w of dirty) {
        w.dirty = false;
        try {
          const v = w.runner();
          if (w.deep || !Object.is(v, w.old)) {
            const old = w.old;
            w.old = v;
            w.cb(unref(v), unref(old));
          }
        } catch (e) {
          this.problem({ code: 'watch_failed', detail: (e as Error).message });
          return false;
        }
      }
    }
  }

  private patch(acks: Record<NodeId, number>) {
    const hasAcks = Object.keys(acks).length > 0;
    if (!this.renderDirty && !hasAcks) return;
    const prev = this.last;
    const next = this.renderDirty ? this.render() : null;
    const upsert: RenderNode[] = [];
    const remove: NodeId[] = [];
    let roots: Record<string, NodeId> | undefined;
    if (next && prev) {
      for (const [id, n] of next.nodes) {
        const p = prev.nodes.get(id);
        if (!p || !sameNode(p, n)) upsert.push(n);
      }
      for (const id of prev.nodes.keys()) if (!next.nodes.has(id)) remove.push(id);
      const before = Object.entries(prev.roots);
      if (before.length !== Object.keys(next.roots).length || before.some(([k, v]) => next.roots[k] !== v)) {
        roots = { ...next.roots };
      }
      this.last = next;
    }
    if (!upsert.length && !remove.length && roots === undefined && !hasAcks) return;
    this.rev += 1;
    this.emit({
      type: 'patch',
      rev: this.rev,
      upsert,
      remove,
      ...(roots !== undefined ? { roots } : {}),
      ...(hasAcks ? { acks } : {}),
    });
  }
}

/** A logic layer for the given bundled rooms only. */
export function createInterimLogicLayer(rooms: Record<string, CompiledRoom>): LogicLayer {
  return {
    open(room: RoomRef, props: Record<string, Json> = {}) {
      return new RoomInstance(Object.prototype.hasOwnProperty.call(rooms, room.id) ? rooms[room.id] : undefined, room, props);
    },
  };
}
