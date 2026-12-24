import { validEventValue } from '../../protocol';
import type { Art } from '../../blocks/types';
import type { Json, LogicConnection, LogicLayer, LogicMessage, NavigateRequest, NodeId, PageInstance, RenderMessage, RenderNode } from '../../protocol';
import { hashObject } from '../../history/objects';
import { patchTree, snapshotTree, type ProtocolTree } from '../../protocol/tree';
import { guest } from '../generated/guest';
import { dataLimits } from '../../protocol/persistence';
import { limits } from '../limits';
import type { Checkpoint, EngineCore, Failure, Result, RoomPackage, Turn } from '../types';
import { DataError, type TypeName, type Write } from '../../data/schema';
import { StaleRoomState, type DataStore } from '../../data/store';
import { WARM_CABIN_SHADER } from '../../blocks/packs/warmCabinShader';
import { skyAt } from '../../blocks/shaderBuffers';
import { skyClock, type SkyClock, type SkyReading } from '../../blocks/skyClock';
import { pageUsesSky } from '../../template/skyBindings';
import { Subscriptions } from './subscriptions';
import { appClock } from '../../time/appClock';

type Snapshot = Extract<LogicMessage, { type: 'snapshot' }>;
type Schedule = (job: () => Promise<void>) => void;
type Work = { msg: RenderMessage | { type: 'data' } | { type: 'sky' } | { type: 'music' }; scheduled: boolean };
/** What plays, for `music.playing` in a room's code (design_music §4.6). */
export interface MusicFeed {
  read(room: string): string | null;
  subscribe(listener: () => void): () => void;
}
type State = 'opening' | 'recovering' | 'active' | 'suspended' | 'closed';
export interface RoomPackageSource {
  readArt?(hash: string): Art;
  resolve(blueprint: RoomPackage): RoomPackage;
  subscribe(room: string, changed: () => void): () => void;
}
class Fault extends Error {
  constructor(readonly reason: string, detail: string) { super(detail); }
}

class Connection implements LogicConnection {
  private state: State = 'opening';
  private generation = 0;
  private runtime?: number;
  private checkpoint?: Checkpoint;
  private pages?: PageInstance[];
  private described?: PageInstance[];
  private pending = new Set<Work>();
  private mirror?: ProtocolTree;
  private sentArt = new Set<string>();
  private packageRefs = new Set<string>();
  private coreGeneration = 0;
  private settled = new Map<string, number>();
  private failures: number[] = [];
  private listeners = new Set<(m: LogicMessage) => void>();
  private seed = (Math.random() * 0x100000000) >>> 0;
  private openingScheduled = false;
  private restarting = false;
  private subscriptions?: Subscriptions;
  private readDisk = false;
  private revision?: number;
  private upgrade = false;
  private scriptKey = '';
  /** The stored state, and the states still to try, while a changed script opens (data layer §5.3). */
  private trying?: { saved: Checkpoint; script: string; rest: (Checkpoint | undefined)[] };
  private refreshQueued = false;
  private queryTurns = 0;
  private limitReported = false;
  private replacementPending = false;
  private reloading = false;
  private skyPages = new Set<string>();
  private unsubscribeSky?: () => void;
  private skyQueued = false;
  private skyHour?: number;
  private usesMusic = false;
  private unsubscribeMusic?: () => void;
  private musicQueued = false;
  private playingSent?: string | null;
  private readonly blueprint?: RoomPackage;
  private readonly unsubscribeHead?: () => void;

  constructor(private pkg: RoomPackage | undefined, private props: Record<string, Json>,
    private core: EngineCore, private schedule: Schedule, private forget: () => void, private store: DataStore | undefined,
    private source: RoomPackageSource | undefined, private clock: SkyClock, private music?: MusicFeed) {
    this.blueprint = pkg;
    if (source && pkg) this.unsubscribeHead = source.subscribe(pkg.id, () => this.headChanged());
    if (store && pkg) store.listeners.add(this.refresh);
    if (!pkg) queueMicrotask(() => {
      if (this.state === 'closed') return;
      this.problem('room_unavailable', 'Room package is unavailable');
      this.suspend('No room package');
    });
    else this.queueOpen(false);
  }

  /** Finish the in-flight turn, then rebuild before any still-queued user work. */
  private headChanged() {
    this.reloading = true;
    if (this.replacementPending || this.state === 'suspended') return;
    this.replacementPending = true;
    this.schedule(async () => {
      this.replacementPending = false;
      this.trying = undefined;
      if (this.state === 'closed' || this.state === 'suspended') return;
      this.invalidate();
      this.state = 'recovering';
      this.queueOpen(false);
    });
  }

  subscribe(fn: (m: LogicMessage) => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private emit(m: LogicMessage) {
    for (const l of [...this.listeners]) {
      try { l(m); } catch (error) { console.error('Room message listener failed', error); }
    }
  }
  /** Prepare against the candidate version before committing. Only publication updates sentArt. */
  private prepareArt(tree: ProtocolTree, snapshot: boolean): Record<string, Art> | undefined {
    if (tree.blocks !== this.pkg?.blocks) throw new Error('Room mode mismatch');
    if (!tree.blocks) return;
    const arts: Record<string, Art> = Object.create(null);
    for (const node of tree.nodes.values()) {
      for (const hash of [node.skin, node.art]) {
        if (hash === undefined) continue;
        if (!this.packageRefs.has(hash)) throw new Error('Art outside the opened room version: ' + hash);
        if (Object.hasOwn(arts, hash) || (!snapshot && this.sentArt.has(hash))) continue;
        const art = this.source?.readArt?.(hash);
        if (!art) throw new Error('Missing room art: ' + hash);
        arts[hash] = art;
      }
    }
    return Object.keys(arts).length ? arts : undefined;
  }
  private publishArt(arts: Record<string, Art> | undefined) {
    if (!arts) return;
    for (const hash of Object.keys(arts)) this.sentArt.add(hash);
    this.emit({ type: 'art', arts });
  }
  private problem(code: string, detail: string) {
    this.emit({ type: 'problem', problem: { code, detail: detail.slice(0, 400) } });
  }
  private settle(msg: Work['msg']) {
    if (msg.type === 'input')
      this.settled.set(msg.node, Math.max(this.settled.get(msg.node) ?? 0, msg.seq));
  }
  private discardQueue() {
    this.pending.forEach(work => this.settle(work.msg));
    this.pending.clear();
  }
  private invalidate(lost = false) {
    this.generation++;
    this.openingScheduled = false;
    if (!lost && this.runtime !== undefined) this.core.destroy(this.runtime);
    this.runtime = undefined;
    this.described = undefined;
    this.subscriptions = undefined;
    this.resetQueryTurns();
    this.refreshQueued = false;
    this.unsubscribeSky?.();
    this.unsubscribeSky = undefined;
    this.skyHour = undefined;
    this.skyQueued = false;
    this.unsubscribeMusic?.();
    this.unsubscribeMusic = undefined;
    this.musicQueued = false;
    this.playingSent = undefined;
    for (const w of this.pending) if (w.msg.type === 'data' || w.msg.type === 'sky' || w.msg.type === 'music') this.pending.delete(w);
  }
  private suspend(detail: string) {
    this.invalidate();
    this.discardQueue();
    this.state = 'suspended';
    this.problem('room_suspended', detail);
  }
  close() {
    this.unsubscribeHead?.();
    this.store?.listeners.delete(this.refresh);
    this.state = 'closed';
    this.invalidate();
    this.pending.clear();
    this.listeners.clear();
    this.settled.clear();
    this.checkpoint = this.pages = undefined;
    this.failures = [];
    this.mirror = undefined;
    this.forget();
  }
  retry = () => {
    if (this.state !== 'suspended' || !this.pkg || !this.pages) return;
    this.state = 'recovering';
    this.restarting = false;
    this.queueOpen(true);
  };
  coreLost() {
    if (this.state === 'closed' || this.state === 'suspended') return;
    this.invalidate(true);
    this.coreGeneration++;
    this.discardQueue();
    this.openingScheduled = false;
    this.state = 'recovering';
    this.reportFault(new Fault('crash', 'The engine restarted'), 'core');
    if (this.restarting) { this.suspend('Engine restart failed'); return; }
    this.restarting = true;
    if (this.pages) this.queueOpen(false);
  }

  send(msg: RenderMessage) {
    if (this.state === 'closed') return;
    if (msg.type === 'event') {
      if (!validEventValue(msg.event, msg.value)) {
        this.problem('invalid_event', 'Invalid value for ' + msg.event);
        return;
      }
      // Queue a copy so the sender cannot mutate a validated payload.
      msg = msg.event === 'tap' && typeof msg.value === 'object'
        ? { ...msg, event: 'tap', value: { ...msg.value } }
        : { ...msg };
    }
    if (msg.type === 'pages') this.pages = msg.open;
    if (this.state === 'suspended' || !this.pkg) { this.settle(msg); return; }
    if (this.state !== 'active' && msg.type === 'pages') {
      this.queueOpen(false);
      return;
    }
    if (!this.pages) return;
    if (this.pending.size >= limits.queue) {
      this.settle(msg);
      this.suspend('Room message queue exceeded its limit');
      return;
    }
    const work = { msg, scheduled: false };
    this.pending.add(work);
    if (this.state === 'active') this.scheduleWork(work);
  }
  private scheduleWork(work: Work) {
    if (work.scheduled) return;
    work.scheduled = true;
    const { msg } = work;
    this.schedule(async () => {
      work.scheduled = false;
      if (!this.pending.has(work) || this.state !== 'active' || this.replacementPending) return;
      const generation = this.generation;
      try {
        const user = msg.type === 'event' || msg.type === 'input';
        if (user) this.resetQueryTurns();
        if (msg.type === 'pages' && msg.open === this.described) return;
        const now = appClock.iso();
        const idBase = msg.type === 'sky' || msg.type === 'music' ? undefined : this.store?.idBase();
        let input: Turn;
        if (msg.type === 'data') {
          this.refreshQueued = false;
          const fromWrite = this.subscriptions!.pendingWrite;
          const data = this.subscriptions!.read();
          if (!Object.keys(data).length) return;
          if (!fromWrite) this.queryTurns++;
          input = { kind: 'data', data, now, idBase, budgetMs: limits.messageMs };
        } else if (msg.type === 'sky') {
          this.skyQueued = false;
          const sky = this.readSky(this.described);
          if (!sky || sky.hour === this.skyHour) return;
          input = { kind: 'sky', sky, now, budgetMs: limits.messageMs };
        } else if (msg.type === 'music') {
          this.musicQueued = false;
          if (this.readPlaying() === this.playingSent) return;
          input = { kind: 'music', now, budgetMs: limits.messageMs };
        } else {
          const sky = msg.type === 'pages' ? this.readSky(msg.open) : undefined;
          input = { kind: 'message', msg, now, idBase, budgetMs: limits.messageMs, ...(sky && { sky }) };
        }
        const result = await this.turn(this.runtime!, input);
        if (generation !== this.generation) return;
        if (result.out.length > 1) throw new Error('Expected at most one render message');
        const render = result.out[0];
        let mirror = this.mirror;
        if (render) {
          const valid = render.type === 'snapshot' ? snapshotTree(render) :
            render.type === 'patch' ? patchTree(this.mirror, render) : undefined;
          if (!valid?.ok) throw new Error('Invalid render result');
          mirror = valid.tree;
        }
        const arts = render && mirror ? this.prepareArt(mirror, render.type === 'snapshot') : undefined;
        this.subscriptions?.validate(result.subscriptions);
        this.revision = this.store?.commit(this.pkg!, result.checkpoint, this.checkpoint, result.writes ?? [], now, idBase ?? '', user, this.revision, { key: this.scriptKey });
        this.subscriptions?.adopt(result.subscriptions);
        this.mirror = mirror;
        this.checkpoint = result.checkpoint;
        if (input.sky) this.skyHour = input.sky.hour;
        if (msg.type === 'pages') {
          this.described = msg.open;
          this.listenToSky();
        }
        this.publishArt(arts);
        for (const m of [...result.out, ...result.navigate]) {
          if (generation !== this.generation) break;
          if (m.type === 'patch') m.remove.forEach(id => this.settled.delete(id));
          this.emit(m);
        }
        if (result.writes?.length && this.store) {
          const types = this.store.typeIds(this.pkg, result.writes.map(w => w.type));
          this.store.listeners.forEach(listener => listener(types));
        }
        this.queueRefresh();
      } catch (e) {
        if (generation !== this.generation) return;
        this.settle(msg);
        this.reportFault(e, msg.type);
        if (generation !== this.generation) return;
        if (e instanceof DataError && e.code === 'data_unavailable') { this.suspend(e.message); return; }
        const now = Date.now();
        this.failures = this.failures.filter(t => now - t < limits.failureWindowMs);
        this.failures.push(now);
        if (this.failures.length >= limits.failures) this.suspend('Repeated room failures');
        else {
          this.invalidate();
          this.state = 'recovering';
          this.queueOpen(false);
        }
      } finally { this.pending.delete(work); }
    });
  }

  private wantsSky(pages?: PageInstance[]) {
    return this.skyPages.size > 0 && !!pages?.some(p => this.skyPages.has(p.page));
  }

  private readSky(pages?: PageInstance[]) {
    if (!this.wantsSky(pages)) return;
    const hour = this.clock.read();
    return { hour, daylight: skyAt(WARM_CABIN_SHADER, hour).daylight };
  }

  private queueSky = () => {
    if (this.state !== 'active' || this.skyQueued || this.clock.read() === this.skyHour) return;
    this.skyQueued = true;
    const work: Work = { msg: { type: 'sky' }, scheduled: false };
    this.pending.add(work);
    this.scheduleWork(work);
  };

  private readPlaying() {
    return this.music?.read(this.pkg!.id) ?? null;
  }

  private queueMusic = () => {
    if (this.state !== 'active' || this.musicQueued || this.readPlaying() === this.playingSent) return;
    this.musicQueued = true;
    const work: Work = { msg: { type: 'music' }, scheduled: false };
    this.pending.add(work);
    this.scheduleWork(work);
  };

  private listenToSky() {
    if (!this.wantsSky(this.described)) {
      this.unsubscribeSky?.();
      this.unsubscribeSky = undefined;
      return;
    }
    this.unsubscribeSky ??= this.clock.subscribe(this.queueSky);
    this.queueSky();
  }

  private resetQueryTurns() {
    this.queryTurns = 0;
    this.limitReported = false;
  }
  /** Whether a change to records of these types can change what the room shows. Unknown while it opens. */
  concerns(types: ReadonlySet<TypeName>): boolean {
    if (this.state === 'closed' || this.state === 'suspended') return false;
    return !this.subscriptions || this.state !== 'active' || [...this.subscriptions.types()].some(t => types.has(t));
  }
  get room() { return this.pkg?.id; }
  private refresh = (types: Set<TypeName>) => {
    if (!this.subscriptions?.invalidate(types)) return;
    this.resetQueryTurns();
    this.queueRefresh();
  };
  private queueRefresh() {
    if (this.state !== 'active' || !this.subscriptions) return;
    if (!this.subscriptions.pending) { this.resetQueryTurns(); return; }
    if (this.refreshQueued) return;
    if (this.queryTurns >= dataLimits.dataTurns) {
      if (!this.limitReported) {
        this.limitReported = true;
        this.problem('data_limit', 'Query kept changing during refresh. Waiting for user input or a relevant write.');
      }
      return;
    }
    this.refreshQueued = true;
    const work: Work = { msg: { type: 'data' }, scheduled: false };
    this.pending.add(work);
    this.scheduleWork(work);
  }

  private async turn(rt: number, turn: Turn) {
    const msg: Turn = this.usesMusic ? { ...turn, playing: this.readPlaying() } : turn;
    const result: Result = JSON.parse(await this.core.run(rt, JSON.stringify(msg)));
    if (this.usesMusic) this.playingSent = msg.playing;
    if (!result.ok) {
      if (result.reason === 'data_limit') throw new DataError('data_limit', result.detail);
      throw new Fault(result.reason, result.detail);
    }
    if (!this.store && (result.writes?.length || result.subscriptions?.length))
      throw new DataError('data_unavailable', 'No data store configured');
    return result;
  }
  private reportFault(e: unknown, turn: string) {
    if (e instanceof StaleRoomState) this.readDisk = false;
    const reason = e instanceof Error ? e.message : 'Room failed';
    this.problem(e instanceof DataError ? e.code : 'engine_' + (e instanceof Fault ? e.reason : 'error'),
      `${turn} [${this.pkg?.id} @ ${this.pkg?.hash}] ${reason}`);
  }
  /** A candidate keeps its generation until publication, even when it yields the engine to a neighbor. */
  private stage(generation: number, turn: string, step: () => Promise<void>) {
    this.schedule(async () => {
      if (generation !== this.generation || this.replacementPending) return;
      try { await step(); }
      catch (error) {
        if (generation !== this.generation || this.replacementPending) return;
        if (error instanceof StaleRoomState) {
          this.readDisk = false;
          this.invalidate();
          this.state = 'recovering';
          this.queueOpen(true);
          return;
        }
        if (this.trying?.rest.length && !(error instanceof DataError)) {
          this.checkpoint = this.trying.rest.shift();
          this.invalidate();
          this.state = 'recovering';
          this.queueOpen(false);
          return;
        }
        if (this.trying) {
          this.checkpoint = this.trying.saved;
          this.trying = undefined;
          this.readDisk = false;
        }
        this.reportFault(error, this.reloading ? 'head reload: ' + turn : turn);
        if (generation === this.generation) this.suspend('Room could not open its committed pages');
      }
    });
  }

  private queueOpen(retry: boolean) {
    if (this.openingScheduled) return;
    this.openingScheduled = true;
    const generation = this.generation;
    const epoch = this.coreGeneration;
    this.stage(generation, 'load', async () => {
      if (this.runtime === undefined) {
        if (this.store) {
          if (this.store.prepare) {
            try { await this.store.prepare(); }
            catch (e) { throw new DataError('data_unavailable', e instanceof Error ? e.message : 'Could not open storage'); }
            if (generation !== this.generation) return;
          }
          if (this.source) this.pkg = this.source.resolve(this.blueprint!);
          this.scriptKey = hashObject(this.pkg!.script);
          if (!this.trying && (!this.readDisk || this.reloading)) {
            const saved = this.store.load(this.pkg!.id);
            const acks = this.checkpoint?.acks ?? {};
            this.checkpoint = saved ? { ...saved.checkpoint, acks } : undefined;
            this.revision = saved?.revision ?? 0;
            this.upgrade = !!saved && saved.hash !== this.pkg!.hash;
            this.readDisk = true;
            if (saved && this.upgrade && saved.script !== this.scriptKey) {
              const aside = this.store.aside(this.pkg!.id, this.scriptKey);
              const states = [...(aside ? [{ ...aside, acks }] : []), this.checkpoint, undefined];
              this.trying = { saved: this.checkpoint!, script: saved.script, rest: states.slice(1) };
              this.checkpoint = states[0];
            }
          }
          this.subscriptions = new Subscriptions(this.store, this.pkg!);
        }
        this.skyPages = new Set(this.pkg!.blocks ? this.pkg!.pages.filter(p => pageUsesSky(p.tree)).map(p => p.name) : []);
        this.usesMusic = !!this.music && /\bmusic\b/.test(this.pkg!.script);
        this.packageRefs = new Set(Object.values(this.pkg!.arts ?? {}));
        const id = await this.core.create(limits);
        if (generation !== this.generation) {
          if (epoch === this.coreGeneration) this.core.destroy(id);
          return;
        }
        this.runtime = id;
        const loaded = await this.turn(id, { kind: 'load', guest, pkg: this.pkg!, props: this.props, checkpoint: this.checkpoint,
          idBase: this.store?.idBase(), now: appClock.iso(), seed: this.seed, budgetMs: limits.loadMs });
        if (generation !== this.generation) return;
        if (loaded.out.length || loaded.navigate.length || loaded.writes?.length) throw new Error('Unexpected load effects');
        this.subscriptions?.validate(loaded.subscriptions);
        this.subscriptions?.adopt(loaded.subscriptions);
      }
      if (this.pages) this.replayPages(generation, retry, true);
      else this.openingScheduled = false;
    });
  }

  private replayPages(generation: number, retry: boolean, first: boolean, expanded?: PageInstance[]) {
    this.stage(generation, 'page replay', async () => {
      const pages = this.pages!;
      const resync = expanded === pages;
      const msg: RenderMessage = resync ? { type: 'resync' } : { type: 'pages', open: pages };
      const sky = this.readSky(pages);
      const result = await this.turn(this.runtime!, { kind: 'message', msg, reconstructing: true, ...(sky && { sky }),
        data: this.subscriptions?.read(), idBase: this.store?.idBase(), now: appClock.iso(), budgetMs: limits.messageMs });
      if (generation !== this.generation || this.replacementPending) return;
      if (result.navigate.length || result.writes?.length) throw new Error('Unexpected effects during page replay');
      this.subscriptions?.validate(result.subscriptions);
      this.subscriptions?.adopt(result.subscriptions);
      if (first || resync) {
        if (result.out.length !== 1 || result.out[0].type !== 'snapshot') throw new Error('Missing candidate snapshot');
      }
      if (pages !== this.pages || (!first && !resync)) this.replayPages(generation, retry, false, pages);
      else {
        this.skyHour = sky?.hour;
        this.publish(result, pages, retry);
      }
    });
  }

  private publish(result: Extract<Result,{ok:true}>, pages: PageInstance[], retry: boolean) {
    const cp = this.checkpoint;
    const snapshot = result.out[0] as Snapshot | undefined;
    if (result.navigate.length || result.out.length !== 1 || snapshot?.type !== 'snapshot' ||
        snapshot.protocol !== 0 || Object.keys(snapshot.roots).length !== pages.length ||
        pages.some(p => !Object.hasOwn(snapshot.roots, p.instance)))
      throw new Error('Invalid initial page snapshot');
    if (cp && !this.upgrade && (JSON.stringify(cp.state) !== JSON.stringify(result.checkpoint.state) ||
        JSON.stringify(cp.dates) !== JSON.stringify(result.checkpoint.dates) || cp.random !== result.checkpoint.random))
      throw new Error('Reconstruction changed the committed state');
    const present = new Set(snapshot.nodes.map(n => n.id));
    for (const [field, seq] of this.settled) {
      if (!present.has(field)) { this.settled.delete(field); continue; }
      snapshot.acks ??= {};
      snapshot.acks[field] = Math.max(seq, snapshot.acks[field] ?? 0);
    }
    if (this.settled.size && new TextEncoder().encode(JSON.stringify({ out: [snapshot], navigate: [] })).length > limits.effectsBytes)
      throw new Fault('output', 'Recovery snapshot exceeds output limit');
    const valid = snapshotTree(snapshot);
    if (!valid.ok) throw new Error('Invalid recovery tree');
    const arts = this.prepareArt(valid.tree, true);
    this.revision = this.store?.commit(this.pkg!, result.checkpoint, this.upgrade ? undefined : cp, [], '', '', false, this.revision,
      { key: this.scriptKey, ...(this.trying && cp !== this.trying.saved && { aside: { script: this.trying.script, checkpoint: this.trying.saved } }) });
    if (this.trying && !cp) this.problem('state_set_aside', 'The room started afresh; its earlier state is kept for the script that wrote it');
    this.trying = undefined;
    this.upgrade = false;
    this.mirror = valid.tree;
    // This snapshot covers every page update received before publication.
    for (const work of this.pending) if (work.msg.type === 'pages') this.pending.delete(work);
    this.described = pages;
    this.checkpoint = result.checkpoint;
    this.openingScheduled = false;
    this.state = 'active';
    this.listenToSky();
    if (this.usesMusic) this.unsubscribeMusic ??= this.music!.subscribe(this.queueMusic);
    this.reloading = false;
    this.restarting = false;
    if (retry) this.failures = [];
    this.pending.forEach(work => this.scheduleWork(work));
    this.publishArt(arts);
    this.emit(snapshot);
    this.queueRefresh();
  }
}

/** A page instance expanded from a candidate package (engine §4.3, trial expansion). */
export type TrialResult =
  | { ok: true; root: NodeId; nodes: ReadonlyMap<NodeId, RenderNode>; revision: string; after: TrialPage[]; navigate: NavigateRequest[];
    /** The ids of the types the page was read from. */ reads: ReadonlySet<TypeName> }
  | { ok: false; reason: Failure | 'data_unavailable' | 'data_limit' | 'stopped'; detail: string };
export interface TrialPage { root: NodeId; nodes: ReadonlyMap<NodeId, RenderNode> }
export type TrialInstance = Omit<PageInstance, 'instance'>;
/** One thing the user could do; its node is an id of the expansion. */
export type TrialAct = Extract<RenderMessage, { type: 'event' | 'input' }>;
export interface TrialExpansion {
  expand(r: { pkg: RoomPackage; instance: TrialInstance; sky?: SkyReading; acts?: readonly TrialAct[] }): Promise<TrialResult>;
  /** Loads a script with no pages in a scratch runtime and gives its state; nothing is kept (data layer §4.1.1, convert). */
  settle(script: string): Promise<{ ok: true; state: Record<string, unknown> } | { ok: false; detail: string }>;
}
/** The longest turn of a preparation, loading included: what a tap may have to wait for (world engine §5.1). */
export const PREPARE_TURN_MS = 50;
export interface Preparation {
  /**
   * A trial expansion for a page nobody has asked for yet (world engine §5.1). It runs turn by turn
   * behind every other job, so a room on screen waits for one short turn at most. `stopped` ends it
   * before its next turn, and so does a change to the room's state or to a record it may read.
   */
  prepare(r: { pkg: RoomPackage; instance: TrialInstance; sky?: SkyReading; stopped?: () => boolean; turn?: (ms: number) => void }): Promise<TrialResult>;
  /** Resolves once the live rooms have done everything they were asked before. */
  idle?(): Promise<void>;
  /** Whether what an open room shows is read from records of these types. */
  concerns?(room: string, types: ReadonlySet<TypeName>): boolean;
}

async function settleScript(core: EngineCore, script: string): Promise<Awaited<ReturnType<TrialExpansion['settle']>>> {
  let id: number | undefined;
  try {
    id = await core.create(limits);
    const pkg: RoomPackage = { format: 1, id: 'settle', hash: 'settle', pages: [], script };
    const turn: Turn = { kind: 'load', guest, pkg, props: {}, now: appClock.iso(), seed: 0, budgetMs: limits.loadMs };
    const result: Result = JSON.parse(await core.run(id, JSON.stringify(turn)));
    return result.ok ? { ok: true, state: result.checkpoint.state as Record<string, unknown> } : { ok: false, detail: `${result.reason}: ${result.detail}` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : 'failed' };
  } finally {
    if (id !== undefined) core.destroy(id);
  }
}

/** Runs a scratch runtime: load from the committed checkpoint, open one page, settle its queries, do the acts, discard. */
async function expandTrial(core: EngineCore, store: DataStore | undefined, pkg: RoomPackage,
  instance: TrialInstance, sky?: SkyReading, acts: readonly TrialAct[] = [], loadMs: number = limits.loadMs): Promise<TrialResult> {
  const fail = (e: unknown): TrialResult => e instanceof Fault ? { ok: false, reason: e.reason as Failure | 'stopped', detail: e.message }
    : e instanceof DataError ? { ok: false, reason: e.code === 'data_limit' || e.code === 'data_unavailable' ? e.code : 'error', detail: e.message }
    : { ok: false, reason: 'error', detail: e instanceof Error ? e.message : 'Trial expansion failed' };
  let id: number | undefined;
  try {
    await store?.prepare?.();
    const revision = store?.revisionKey(pkg.id) ?? '0.0';
    const saved = store?.load(pkg.id);
    const checkpoint = saved ? { ...saved.checkpoint, acks: {} } : undefined;
    const subscriptions = store && new Subscriptions(store, pkg);
    const run = async (turn: Turn) => {
      const result: Result = JSON.parse(await core.run(id!, JSON.stringify(turn)));
      if (!result.ok) {
        if (result.reason === 'data_limit') throw new DataError('data_limit', result.detail);
        throw new Fault(result.reason, result.detail);
      }
      if (!store && result.subscriptions?.length) throw new DataError('data_unavailable', 'No data store configured');
      subscriptions?.validate(result.subscriptions);
      subscriptions?.adopt(result.subscriptions);
      return result;
    };
    const now = () => appClock.iso();
    id = await core.create(limits);
    await run({ kind: 'load', guest, pkg, props: {}, checkpoint, now: now(), seed: checkpoint?.random ?? 0, budgetMs: loadMs });
    const opened = await run({ kind: 'message', msg: { type: 'pages', open: [{ instance: TRIAL_INSTANCE, ...instance }] },
      reconstructing: true, ...(sky && { sky }), data: subscriptions?.read(), now: now(), budgetMs: limits.messageMs });
    const first = opened.out[0];
    if (opened.out.length !== 1 || first.type !== 'snapshot') throw new Error('Missing trial snapshot');
    let tree = snapshotTree(first);
    for (let turns = 0; tree.ok && subscriptions?.pending; turns++) {
      if (turns >= dataLimits.dataTurns) throw new DataError('data_limit', 'Queries kept changing during the trial');
      const data = subscriptions.read();
      if (!Object.keys(data).length) break;
      const next = await run({ kind: 'data', data, now: now(), budgetMs: limits.messageMs });
      const render = next.out[0];
      if (render?.type === 'patch') tree = patchTree(tree.tree, render);
    }
    if (!tree.ok) throw new Error('Invalid trial render: ' + tree.reason);
    const page = (t: ProtocolTree): TrialPage => {
      const root = t.roots[TRIAL_INSTANCE];
      if (root === undefined) throw new Error('Trial page has no root');
      return { root, nodes: t.nodes };
    };
    let shown = tree.tree;
    const before = page(shown);
    const after: TrialPage[] = [];
    const turns: { writes: Write[]; now: string; prefix: string }[] = [];
    const navigate: NavigateRequest[] = [];
    const apply = (result: Extract<Result, { ok: true }>) => {
      for (const render of result.out)
        if (render.type === 'patch') {
          const next = patchTree(shown, render);
          if (!next.ok) throw new Error('Invalid trial render: ' + next.reason);
          shown = next.tree;
        }
    };
    for (const act of acts) {
      const at = now(), prefix = store?.idBase() ?? 'trial';
      let done = await run({ kind: 'message', msg: act, now: at, idBase: prefix, budgetMs: limits.messageMs });
      navigate.push(...done.navigate);
      apply(done);
      const writes = done.writes ?? [];
      turns.push({ writes, now: at, prefix });
      subscriptions?.invalidate(store!.typeIds(pkg, writes.map(w => w.type)));
      for (let rounds = 0; store && subscriptions; rounds++) {
        if (rounds > dataLimits.dataTurns) throw new DataError('data_limit', 'Queries kept changing during the trial');
        const data = store.rehearse(pkg, done.checkpoint, turns, () => subscriptions.read());
        if (!Object.keys(data).length) break;
        done = await run({ kind: 'data', data, now: now(), budgetMs: limits.messageMs });
        apply(done);
      }
      after.push(page(shown));
    }
    return { ok: true, ...before, revision, after, navigate, reads: subscriptions?.types() ?? new Set() };
  } catch (e) {
    return fail(e);
  } finally {
    if (id !== undefined) core.destroy(id);
  }
}
const TRIAL_INSTANCE = 'trial';

type Lane = (() => Promise<unknown>)[];
/** One job at a time. A job of the lower lane starts only when nothing else waits. */
function makeQueue() {
  const first: Lane = [], later: Lane = [];
  let running = false;
  async function drain() {
    for (let job = first.shift() ?? later.shift(); job; job = first.shift() ?? later.shift()) {
      try { await job(); } catch { /* A job reports its own failure. */ }
    }
    running = false;
  }
  const add = (lane: Lane) => (job: () => Promise<unknown>) => {
    lane.push(job);
    if (running) return;
    running = true;
    void Promise.resolve().then(drain);
  };
  return { now: add(first), later: add(later) };
}

/** The same core, every call of it a job of its own in the lower lane. */
function turnByTurn(core: EngineCore, later: Schedule, stopped: () => boolean, turn?: (ms: number) => void): EngineCore {
  const job = <T,>(run: () => Promise<T>) => new Promise<T>((resolve, reject) => later(async () => {
    if (stopped()) { reject(new Fault('stopped', 'Nobody waits for this any more')); return; }
    const start = performance.now();
    try { resolve(await run()); } catch (e) { reject(e); }
    turn?.(performance.now() - start);
  }));
  return { create: (l) => job(() => core.create(l)), run: (id, t) => job(() => core.run(id, t)), destroy: (id) => core.destroy(id) };
}

export function createEngine(core: EngineCore, bundled: Record<string, RoomPackage>,
  external?: { enabled(): boolean; resolve(id: string): RoomPackage | undefined }, store?: DataStore, source?: RoomPackageSource,
  clock: SkyClock = skyClock, music?: MusicFeed): LogicLayer & TrialExpansion & Preparation {
  const open = new Set<Connection>();
  const queue = makeQueue();
  const schedule: Schedule = queue.now;
  let unsubscribe: (() => void) | undefined;
  return {
    expand({ pkg, instance, sky, acts }) {
      return new Promise<TrialResult>(resolve => schedule(async () => resolve(await expandTrial(core, store, pkg, instance, sky, acts))));
    },
    async prepare({ pkg, instance, sky, stopped = () => false, turn }) {
      try { await store?.prepare?.(); } catch (e) {
        return { ok: false, reason: 'data_unavailable', detail: e instanceof Error ? e.message : 'Could not open storage' };
      }
      const before = store?.stateRevision(pkg.id);
      // Between two turns the user may have changed what it was read from. What the room may not read does not matter.
      let written = false;
      const heard = (types: Set<TypeName>) => {
        written ||= [...store!.typeIds(pkg, [...(pkg.data?.read ?? []), ...(pkg.data?.write ?? [])])].some(t => types.has(t));
      };
      const outdated = () => stopped() || written || store?.stateRevision(pkg.id) !== before;
      store?.listeners.add(heard);
      try {
        const result = await expandTrial(turnByTurn(core, queue.later, outdated, turn), store, pkg, instance, sky, [], PREPARE_TURN_MS);
        return result.ok && outdated() ? { ok: false, reason: 'stopped', detail: 'The state changed meanwhile' } : result;
      } finally {
        store?.listeners.delete(heard);
      }
    },
    idle: () => new Promise(resolve => queue.later(async () => resolve())),
    concerns: (room, types) => [...open].some(c => c.room === room && c.concerns(types)),
    settle(script) {
      return new Promise(resolve => schedule(async () => resolve(await settleScript(core, script))));
    },
    open(room, props = {}) {
      const pkg = Object.hasOwn(bundled, room.id) ? bundled[room.id] : external?.enabled() ? external.resolve(room.id) : undefined;
      if (!open.size) unsubscribe = core.onLoss?.(() => open.forEach(c => c.coreLost()));
      const c = new Connection(pkg, props, core, schedule, () => {
        open.delete(c);
        if (!open.size) { unsubscribe?.(); unsubscribe = undefined; }
      }, store, source, clock, music);
      open.add(c);
      return c;
    },
  };
}
