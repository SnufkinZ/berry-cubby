/** Synchronous room state machine. Only the engine invokes its lifecycle methods. */
import { limits } from '../limits';
import type { GuestData } from './data';
import { computed as vueComputed, effectScope, ReactiveEffect, isRef, reactive, ref, shallowRef, unref, type ComputedRef, type EffectScope, type Ref } from '@vue/reactivity';

import type {
  ChromeInsets,
  Json,
  LogicMessage,
  NavigateRequest,
  NodeId,
  PageInstance,
  Params,
  Problem,
  RenderMessage,
  RenderNode,
} from '../../protocol/index.ts';
import type { CompiledPage } from '../../template/compile.ts';
import { EVENT_VALUE } from '../../template/ast.ts';
import { evaluate, EvalError, HELPER_IMPLS, readProperty } from '../../logic/evaluate.ts';
import type { SkyReading } from '../../blocks/skyClock.ts';
import { CHROME, SKY, pageUsesChrome, pageUsesSky } from '../../template/skyBindings.ts';
import { withLine } from './line.ts';
import { pageBindings } from './skyPage.ts';
import { expandTree, type Expansion, type NodeHandlers, type RoomExpansion } from '../../logic/expand.ts';

/** The navigation part of the `room` API (design_navigation §4.3). Every call is a request. */
export interface RoomNavigation {
  push(page: string, params?: Params): void;
  sheet(page: string, params?: Params): void;
  back(): void;
  go(room: string, target?: { page?: string } & Params): void;
}

type DataApi = GuestData['api'];
export interface ScriptApi extends DataApi {
  room: RoomNavigation;
  /** Her room's music (design_music §4.6): carried out after the turn commits. */
  music: { play(name: string, options?: { loop?: boolean }): void; stop(): void; show(name: string): void; readonly playing: Readonly<Ref<string | null>> };
  useState<T>(name: string, initial: T): Ref<T>;
  computed<T>(getter: () => T): Readonly<Ref<T>>;
  watch<T>(source: Ref<T> | (() => T), cb: (value: T, old: T) => void, options?: { deep?: boolean }): () => void;
  t: typeof HELPER_IMPLS.t;
  fmt: typeof HELPER_IMPLS.fmt;
}

export interface CompiledRoom {
  blocks?: true;
  arts?: Record<string, string>;
  id: string;
  /** In template order; the first is the root page. */
  pages: CompiledPage[];
  setup(api: ScriptApi, props: Record<string, Json>): Record<string, unknown>;
}

function scoreName(name: unknown): string {
  if (typeof name !== 'string' || !name || name.length > 100) throw new Error('music: a score name is a short string');
  return name;
}

/** Most rounds of watchers one message may trigger before it is stopped. */
const WATCH_DEPTH_LIMIT = limits.watcherRounds;

type Runner<T> = () => T;
const EMPTY_CHROME: Readonly<ChromeInsets> = Object.freeze({ top: 0, bottom: 0 });
type OpenPage = { instance: PageInstance; chrome: Ref<Readonly<ChromeInsets>> };
type GuestMessage = RenderMessage | { type: 'data' | 'sky' | 'music' };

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


function sameNode(a: RenderNode, b: RenderNode): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Keep references captured by setup attached to the restored state. */
function copyState(saved: unknown, targets: WeakMap<object, object>): unknown {
  if (!saved || typeof saved !== 'object') return saved;
  const live = saved instanceof Date ? new Date(saved.getTime()) : Array.isArray(saved) ? [] : Object.create(Object.getPrototypeOf(saved));
  targets.set(saved, live);
  for (const [key, child] of Object.entries(saved)) {
    Object.defineProperty(live, key, { value: copyState(child, targets), enumerable: true, writable: true, configurable: true });
  }
  return live;
}

function restoreValue(saved: unknown, targets: WeakMap<object, object>): unknown {
  if (!saved || typeof saved !== 'object') return saved;
  // Each checkpoint path owns the object created for it before setup. If setup
  // cross-links two paths, restoring one cannot overwrite the other's contents.
  const live = reactive(targets.get(saved)!);
  if (live instanceof Date && saved instanceof Date) {
    if (!Object.is(live.getTime(), saved.getTime())) live.setTime(saved.getTime());
    return live;
  }
  for (const key of Object.keys(live)) if (!Object.hasOwn(saved, key)) Reflect.deleteProperty(live, key);
  for (const [key, value] of Object.entries(saved)) {
    const restored = restoreValue(value, targets);
    if (!Object.hasOwn(live, key) && key === '__proto__')
      Object.defineProperty(live, key, { value: restored, configurable: true, enumerable: true, writable: true });
    else if (!Object.hasOwn(live, key) || !Object.is(Reflect.get(live, key), restored)) Reflect.set(live, key, restored);
  }
  if (Array.isArray(live) && Array.isArray(saved)) live.length = saved.length;
  return live;
}

export class GuestRoom {
  readonly out: LogicMessage[] = [];
  readonly state = new Map<string, Ref<unknown>>();
  private rev = 0;
  private watchers: { runner: Runner<unknown>; cb: (v: unknown, o: unknown) => void; old: unknown; dirty: boolean; deep: boolean }[] = [];
  /** Owns every effect the room creates, so closing stops them all. */
  private scope: EffectScope = effectScope(true);
  private renderRunner: Runner<RoomExpansion> | null = null;
  /** The open page instances, as last sent by the render side; read by the render effect. */
  private openPages = shallowRef<OpenPage[]>([]);
  /** Whether the first snapshot was sent (after the first `pages`). */
  private described = false;
  /** The instance whose handler is running, for navigation requests. */
  private currentInstance = '';
  /** Navigation requests of the message being handled; sent after its patch. */
  private pendingNav: NavigateRequest[] = [];
  private navigationOverflow = false;
  private renderDirty = true;
  private bindings: Record<string, unknown> = {};
  private last: RoomExpansion | null = null;
  private readonly sky = shallowRef<SkyReading>({ hour: 0, daylight: 0 });
  /** The score this room started that plays, waits or is paused (design_music §4.6). */
  private readonly playingNow = shallowRef<string | null>(null);
  private readonly skyTrees: Set<CompiledPage['tree']>;
  private readonly chromeTrees: Set<CompiledPage['tree']>;
  private readonly pageViews = new WeakMap<OpenPage, ComputedRef<Expansion>>();
  /** The latest input sequence handled per field; snapshots carry it. */
  private handledInputs: Record<NodeId, number> = {};

  private restored: Record<string, unknown>;
  private targets = new WeakMap<object, object>();
  constructor(private room: CompiledRoom, private saved: Record<string, unknown>, acks: Record<string, number>, private data: GuestData) {
    this.skyTrees = new Set(room.blocks ? room.pages.filter(p => pageUsesSky(p.tree)).map(p => p.tree) : []);
    this.chromeTrees = new Set(room.blocks ? room.pages.filter(p => pageUsesChrome(p.tree)).map(p => p.tree) : []);
    this.restored = copyState(saved, this.targets) as Record<string, unknown>;
    this.handledInputs = { ...acks };
  }

  private emit(m: LogicMessage) { this.out.push(m); }
  private problem(p: Problem): never { throw new Error(p.code + ': ' + p.detail); }
  // ── script API ─────────────────────────────────────────────────────────
  private api(): ScriptApi {
    return {
      ...this.data.api,
      useState: <T,>(name: string, initial: T) => {
        if (!this.state.has(name)) this.state.set(name, ref(Object.hasOwn(this.restored, name) ? this.restored[name] : initial) as Ref<unknown>);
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
      music: {
        play: (name, options) => this.navigate({ action: 'music', music: { do: 'play', name: scoreName(name), ...(options?.loop && { loop: true }) } }),
        stop: () => this.navigate({ action: 'music', music: { do: 'stop' } }),
        show: (name) => this.navigate({ action: 'music', music: { do: 'show', name: scoreName(name) } }),
        playing: vueComputed(() => this.playingNow.value),
      },
      t: HELPER_IMPLS.t,
      fmt: HELPER_IMPLS.fmt,
    };
  }

  private navigate(r: Omit<NavigateRequest, 'type' | 'from'>) {
    if (this.pendingNav.length >= limits.navigation) {
      this.navigationOverflow = true;
      throw new Error('navigation limit');
    }
    this.pendingNav.push({ type: 'navigate', from: this.currentInstance, ...r });
  }

  private flushNav() {
    const out = this.pendingNav;
    this.pendingNav = [];
    for (const r of out) this.emit(r);
  }


  start(props: Record<string, Json>) {
    this.bindings = this.scope.run(() => this.room.setup(this.api(), props)) ?? {};
    this.renderRunner = this.scope.run(() => lazyEffect(() => this.expandPages(this.room), () => {
      this.renderDirty = true;
    }))!;
    this.pendingNav = [];
  }

  restore() {
    for (const [name, v] of Object.entries(this.saved)) {
      const slot = this.state.get(name);
      const restored = restoreValue(v, this.targets);
      if (slot) slot.value = restored;
      else this.state.set(name, ref(restored));
    }
    this.targets = new WeakMap();
    this.saved = Object.create(null);
    this.restored = Object.create(null);
    for (const w of this.watchers) { w.dirty = false; w.old = w.runner(); }
  }

  private acks: Record<string, number> = {};
  private watcherRounds = 0;
  setPlaying(name?: string | null) {
    if (name !== undefined && name !== this.playingNow.value) this.playingNow.value = name;
  }

  setSky(sky?: SkyReading) {
    if (!sky || (sky.hour === this.sky.value.hour && sky.daylight === this.sky.value.daylight)) return;
    this.sky.value = Object.freeze(sky);
  }

  begin(msg: GuestMessage) {
    this.watcherRounds = 0;
    this.currentInstance = '';
    this.acks = {};
    if (msg.type === 'pages') this.setPages(msg.open);
    else if ((msg.type === 'event' || msg.type === 'input') && this.described) this.handle(msg, this.acks);
  }

  finish(msg?: GuestMessage) {
    if (this.navigationOverflow) throw new Error('navigation limit');
    if (msg?.type === 'resync' || (msg?.type === 'pages' && !this.described)) this.snapshot();
    else if (msg && this.described) this.patch(this.acks, msg.type === 'pages');
    if (msg) this.flushNav();
    else this.pendingNav = [];
    this.currentInstance = '';
  }

  exportAcks() { return { ...this.handledInputs }; }

  /** Expands every open page instance, each with its params and id prefix. */
  private expandPages(room: CompiledRoom): RoomExpansion {
    const nodes = new Map<NodeId, RenderNode>();
    const handlers = new Map<NodeId, NodeHandlers>();
    const roots: Record<string, NodeId> = {};
    for (const open of this.openPages.value) {
      const inst = open.instance;
      const page = room.pages.find((p) => p.name === inst.page);
      if (!page) continue; // reported when the list arrived
      const x = this.expandPage(page, open);
      for (const [id, n] of x.nodes) nodes.set(id, n);
      for (const [id, h] of x.handlers) handlers.set(id, h);
      roots[inst.instance] = x.root;
    }
    return { roots, nodes, handlers };
  }

  private expandPage(page: CompiledPage, open: OpenPage) {
    const inst = open.instance;
    const options = {
      arts: this.room.blocks ? this.room.arts ?? {} : undefined,
      instance: inst.instance,
      locals: { params: Object.freeze({ ...inst.params }) },
    };
    if (!this.skyTrees.size && !this.chromeTrees.size)
      return expandTree(page.tree, this.bindings, HELPER_IMPLS, options);
    let view = this.pageViews.get(open);
    if (!view) {
      const sky = this.sky;
      const cached = this.skyTrees.has(page.tree) || this.chromeTrees.has(page.tree) ? pageBindings({
        get [SKY]() { return sky.value; },
        get [CHROME]() { return open.chrome.value; },
      }) : undefined;
      view = vueComputed(() => {
        cached?.start();
        const pageView = expandTree(page.tree, this.bindings, HELPER_IMPLS, { ...options, evaluateBinding: cached?.evaluate });
        cached?.finish();
        return pageView;
      });
      this.pageViews.set(open, view);
    }
    return view.value;
  }

  private setPages(open: PageInstance[]) {
    const room = this.room!;
    const seen = new Set<string>();
    const previous = this.openPages.value;
    const byId = new Map(previous.map(entry => [entry.instance.instance, entry]));
    const valid: OpenPage[] = [];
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
      const old = byId.get(p.instance);
      const chrome = p.chrome ?? EMPTY_CHROME;
      if (old && old.instance.page === p.page && Object.keys(old.instance.params).length === Object.keys(p.params).length &&
        Object.entries(p.params).every(([name, value]) => Object.hasOwn(old.instance.params, name) && old.instance.params[name] === value)) {
        const current = old.chrome.value;
        if (current.top !== chrome.top || current.bottom !== chrome.bottom)
          old.chrome.value = Object.freeze({ ...chrome });
        valid.push(old);
      } else {
        valid.push({ instance: p, chrome: shallowRef(Object.freeze({ ...chrome })) });
      }
    }
    if (valid.length !== previous.length || valid.some((page, i) => previous[i] !== page))
      this.openPages.value = valid;
  }

  private render(): RoomExpansion | null {
    if (!this.renderRunner) return null;
    this.data.beginRender();
    try {
      const x = this.renderRunner();
      this.renderDirty = false;
      return x;
    } catch (e) {
      this.renderDirty = false;
      this.problem({ code: 'render_failed', detail: withLine(e) });
      return null;
    } finally { this.data.endRender(); }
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
      ...(this.room.blocks && { blocks: this.room.blocks }),
      rev: this.rev,
      roots: { ...x.roots },
      nodes: [...x.nodes.values()],
      ...(Object.keys(acks).length ? { acks } : {}),
    });
  }


  /** Returns false if the handler failed. */
  private handle(msg: Extract<RenderMessage, { type: 'event' | 'input' }>, acks: Record<NodeId, number>): boolean {
    const h = this.last?.handlers.get(msg.node);
    if (msg.type === 'input') {
      acks[msg.node] = msg.seq;
      this.handledInputs[msg.node] = Math.max(this.handledInputs[msg.node] ?? 0, msg.seq);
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
      this.problem({ node: msg.node, code: 'handler_failed', detail: withLine(e) });
      return false;
    }
  }

  private call(h: { f: string; args: import('../../template/ast.ts').Expr[] | null }, value: unknown, locals: Record<string, unknown>) {
    const env = { locals: { ...locals, [EVENT_VALUE]: value }, bindings: this.bindings, helpers: HELPER_IMPLS };
    const fn = unref(this.bindings[h.f]);
    if (typeof fn !== 'function') throw new EvalError(`"${h.f}" is not a function`);
    const args = h.args ? h.args.map((a) => evaluate(a, env)) : value === undefined ? [] : [value];
    fn(...args);
  }

  private assign(target: import('../../template/ast.ts').Expr, value: string, locals: Record<string, unknown>) {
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
  flushWatchers(): boolean {
    for (;;) {
      const dirty = this.watchers.filter((w) => w.dirty);
      if (!dirty.length) return true;
      if (++this.watcherRounds > WATCH_DEPTH_LIMIT) {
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
          this.problem({ code: 'watch_failed', detail: withLine(e) });
          return false;
        }
      }
    }
  }

  private patch(acks: Record<NodeId, number>, alwaysReply: boolean) {
    const hasAcks = Object.keys(acks).length > 0;
    if (!this.renderDirty && !hasAcks && !alwaysReply) return;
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
      for (const id of prev.nodes.keys()) if (!next.nodes.has(id)) { remove.push(id); delete this.handledInputs[id]; }
      const before = Object.entries(prev.roots);
      if (before.length !== Object.keys(next.roots).length || before.some(([k, v]) => next.roots[k] !== v)) {
        roots = { ...next.roots };
      }
      this.last = next;
    }
    if (!upsert.length && !remove.length && roots === undefined && !hasAcks && !alwaysReply) return;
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
