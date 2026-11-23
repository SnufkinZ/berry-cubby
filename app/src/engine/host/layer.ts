import type { Json, LogicConnection, LogicLayer, LogicMessage, PageInstance, RenderMessage } from '../../protocol';
import { patchTree, snapshotTree, type ProtocolTree } from '../../protocol/tree';
import { guest } from '../generated/guest';
import { limits } from '../limits';
import type { Checkpoint, EngineCore, Result, RoomPackage, Turn } from '../types';

type Snapshot = Extract<LogicMessage, { type: 'snapshot' }>;
type Schedule = (job: () => Promise<void>) => void;
type Work = { msg: RenderMessage; scheduled: boolean };
type State = 'opening' | 'recovering' | 'active' | 'suspended' | 'closed';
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
  private coreGeneration = 0;
  private settled = new Map<string, number>();
  private failures: number[] = [];
  private listeners = new Set<(m: LogicMessage) => void>();
  private seed = (Math.random() * 0x100000000) >>> 0;
  private openingScheduled = false;
  private restarting = false;

  constructor(private pkg: RoomPackage | undefined, private props: Record<string, Json>,
    private core: EngineCore, private schedule: Schedule, private forget: () => void) {
    if (!pkg) queueMicrotask(() => {
      if (this.state === 'closed') return;
      this.problem('room_unavailable', 'Room package is unavailable');
      this.suspend('No room package');
    });
    else this.queueOpen(false);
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
  private problem(code: string, detail: string) {
    this.emit({ type: 'problem', problem: { code, detail: detail.slice(0, 400) } });
  }
  private settle(msg: RenderMessage) {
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
  }
  private suspend(detail: string) {
    this.invalidate();
    this.discardQueue();
    this.state = 'suspended';
    this.problem('room_suspended', detail);
  }
  close() {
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
      if (!this.pending.has(work) || this.state !== 'active') return;
      const generation = this.generation;
      try {
        if (msg.type === 'pages' && msg.open === this.described) return;
        const result = await this.turn(this.runtime!, { kind: 'message', msg, now: new Date().toISOString(), budgetMs: limits.messageMs });
        if (generation !== this.generation) return;
        if (result.out.length > 1) throw new Error('Expected at most one render message');
        const render = result.out[0];
        if (render) {
          const valid = render.type === 'snapshot' ? snapshotTree(render) :
            render.type === 'patch' ? patchTree(this.mirror, render) : undefined;
          if (!valid?.ok) throw new Error('Invalid render result');
          this.mirror = valid.tree;
        }
        this.checkpoint = result.checkpoint;
        if (msg.type === 'pages') this.described = msg.open;
        for (const m of [...result.out, ...result.navigate]) {
          if (generation !== this.generation) return;
          if (m.type === 'patch') m.remove.forEach(id => this.settled.delete(id));
          this.emit(m);
        }
      } catch (e) {
        if (generation !== this.generation) return;
        this.settle(msg);
        this.reportFault(e, msg.type);
        if (generation !== this.generation) return;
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

  private async turn(rt: number, msg: Turn) {
    const result: Result = JSON.parse(await this.core.run(rt, JSON.stringify(msg)));
    if (!result.ok) throw new Fault(result.reason, result.detail);
    return result;
  }
  private reportFault(e: unknown, turn: string) {
    const reason = e instanceof Error ? e.message : 'Room failed';
    this.problem('engine_' + (e instanceof Fault ? e.reason : 'error'),
      `${turn} [${this.pkg?.id} @ ${this.pkg?.hash}] ${reason}`);
  }
  /** A candidate keeps its generation until publication, even when it yields the engine to a neighbor. */
  private stage(generation: number, turn: string, step: () => Promise<void>) {
    this.schedule(async () => {
      if (generation !== this.generation) return;
      try { await step(); }
      catch (error) {
        if (generation !== this.generation) return;
        this.reportFault(error, turn);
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
        const id = await this.core.create(limits);
        if (generation !== this.generation) {
          if (epoch === this.coreGeneration) this.core.destroy(id);
          return;
        }
        this.runtime = id;
        const loaded = await this.turn(id, { kind: 'load', guest, pkg: this.pkg!, props: this.props, checkpoint: this.checkpoint,
          now: new Date().toISOString(), seed: this.seed, budgetMs: limits.loadMs });
        if (generation !== this.generation) return;
        if (loaded.out.length || loaded.navigate.length) throw new Error('Unexpected load effects');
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
      const result = await this.turn(this.runtime!, { kind: 'message', msg, reconstructing: true,
        now: new Date().toISOString(), budgetMs: limits.messageMs });
      if (generation !== this.generation) return;
      if (result.navigate.length) throw new Error('Unexpected navigation during page replay');
      if (first || resync) {
        if (result.out.length !== 1 || result.out[0].type !== 'snapshot') throw new Error('Missing candidate snapshot');
      }
      if (pages !== this.pages || (!first && !resync)) this.replayPages(generation, retry, false, pages);
      else this.publish(result, pages, retry);
    });
  }

  private publish(result: Extract<Result,{ok:true}>, pages: PageInstance[], retry: boolean) {
    const cp = this.checkpoint;
    const snapshot = result.out[0] as Snapshot | undefined;
    if (result.navigate.length || result.out.length !== 1 || snapshot?.type !== 'snapshot' ||
        snapshot.protocol !== 0 || Object.keys(snapshot.roots).length !== pages.length ||
        pages.some(p => !Object.hasOwn(snapshot.roots, p.instance)))
      throw new Error('Invalid initial page snapshot');
    if (cp && (JSON.stringify(cp.state) !== JSON.stringify(result.checkpoint.state) ||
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
    this.mirror = valid.tree;
    // This snapshot covers every page update received before publication.
    for (const work of this.pending) if (work.msg.type === 'pages') this.pending.delete(work);
    this.described = pages;
    this.checkpoint = result.checkpoint;
    this.openingScheduled = false;
    this.state = 'active';
    this.restarting = false;
    if (retry) this.failures = [];
    this.pending.forEach(work => this.scheduleWork(work));
    this.emit(snapshot);
  }
}

export function createEngine(core: EngineCore, bundled: Record<string, RoomPackage>,
  external?: { enabled(): boolean; resolve(id: string): RoomPackage | undefined }): LogicLayer {
  const open = new Set<Connection>();
  let tail = Promise.resolve();
  const schedule: Schedule = job => { tail = tail.then(job, job); };
  let unsubscribe: (() => void) | undefined;
  return {
    open(room, props = {}) {
      const pkg = Object.hasOwn(bundled, room.id) ? bundled[room.id] : external?.enabled() ? external.resolve(room.id) : undefined;
      if (!open.size) unsubscribe = core.onLoss?.(() => open.forEach(c => c.coreLost()));
      const c = new Connection(pkg, props, core, schedule, () => {
        open.delete(c);
        if (!open.size) { unsubscribe?.(); unsubscribe = undefined; }
      });
      open.add(c);
      return c;
    },
  };
}
