/**
 * The places of the prototype and what keeps them ready
 * (docs/ui/design_world_engine.md §4.1, §5.1, §7.3): the place in front is live;
 * the others are prepared without visiting them, and go live when the user gets
 * there. A tap before the live room has answered is held for it.
 */
import { CALM_CABIN, CALM_CABIN_SHADER } from '../blocks/packs/calmCabin';
import { skyAt } from '../blocks/shaderBuffers';
import type { Art } from '../blocks/types';
import { deviceStore } from '../data/sqlite';
import { createEngine, type Preparation, type RoomPackageSource } from '../engine/host/layer';
import { platform } from '../engine/platform';
import type { RoomBlueprint, RoomPackage } from '../engine/types';
import type { LogicLayer, Problem, TapValue } from '../protocol';
import { RoomSession } from '../render/session';
import { pageNodesSnapshot } from '../render/store';
import { pageUsesSky } from '../template/skyBindings';
import { measurer } from '../view/measure';
import { Place, withoutInstance, type Surroundings } from './place';
import { worldClock } from './sky';
import { rooms } from './rooms/generated';

const blueprints: Record<string, RoomBlueprint> = rooms;
const arts = new Map<string, Art>(Object.values(blueprints).flatMap((b) => Object.entries(b.artObjects ?? {})));
const PAGE = 'main';
/** Things that sound and answer at contact. */
const STRUCK: Record<string, string[]> = { 'world-today': ['fish'] };
/** The measure host is mounted with the app; it may still be coming back from the background. */
const MEASURE_WAIT_MS = 5000;

// The prototype's rooms are not in the room catalog, so they open from their blueprints.
const source: RoomPackageSource = {
  readArt: (hash) => arts.get(hash)!,
  resolve: (blueprint) => blueprint,
  subscribe: () => () => undefined,
};
/** The guest gets hashes; the art itself stays with the host. */
const packages: Record<string, RoomPackage> = Object.fromEntries(Object.entries(blueprints).map(([id, { artObjects: _art, ...pkg }]) => [id, pkg]));

export interface PrototypeLogic { logic: LogicLayer & Preparation }
let shared: PrototypeLogic['logic'] | null = null;
const prototypeLogic = () => (shared ??= createEngine(platform, packages, undefined, deviceStore, source, worldClock));

/** Taps kept for a room that is still opening. */
const HELD_MOST = 20;
interface Held { id: string; at: TapValue }
interface Kept { place: Place; session: RoomSession | null; held: Held[]; preparing: number; /** Ends the wait for the first picture. */ over: () => void }

/** How long preparing took, for the engine's panel. */
export interface Readiness { place: string; ms: number; longestTurn: number; how: 'prepared' | 'live' | 'failed'; why?: string }

/** The home of this app session. It is made once, and outlives the page. */
let ours: Home | null = null;
export const homeOf = (ids: readonly string[], around: Omit<Surroundings, 'hour'>): Home => {
  if (!ours) {
    ours = new Home(ids, around);
    for (const place of ours.places) place.casts = true;
  }
  return ours;
};
/** Everything of it goes, so that the next is made from nothing: for the engine's test. */
export function forgetHome() {
  ours?.close();
  ours = null;
}

export class Home {
  readonly places: Place[];
  readonly readiness: Readiness[] = [];
  /** Places the user reached before they were ready (§5.3). */
  misses = 0;
  /** Ms from opening the page to its places uncovered; null while nothing was, or nothing had to be. */
  opened: number | null = null;
  private readonly kept: Kept[];
  private around: Surroundings;
  private started = performance.now();
  private closed = false;
  private stop: (() => void)[] = [];
  private begun = false;
  /** Somebody looks at it. The light does not move on while nobody does. */
  private seen = true;
  /** Places that cannot be shown: nobody has to wait for them. */
  readonly failures = new Set<number>();
  private onFailure: (i: number) => void = () => undefined;
  private report: (room: string, p: Problem) => void = () => undefined;
  /** Every place first gets its picture; what comes after that waits until all have theirs. */
  private free: () => void = () => undefined;
  private readonly firstOver = new Promise<void>((go) => { this.free = go; });

  constructor(ids: readonly string[], around: Omit<Surroundings, 'hour'>, private logic: LogicLayer & Preparation = prototypeLogic()) {
    this.around = { ...around, hour: worldClock.read() };
    this.places = ids.map((id) => new Place(id, CALM_CABIN, CALM_CABIN_SHADER, () => measurer(MEASURE_WAIT_MS), (node) => STRUCK[id]?.includes(node) ?? false,
      (e) => this.failed(id, e)));
    for (const place of this.places) place.before = () => this.firstOver;
    this.kept = this.places.map((place) => ({ place, session: null, held: [], preparing: 0, over: () => undefined }));
  }

  /** The place in front first; then the others, one at a time. */
  async start(front: number): Promise<void> {
    if (this.begun) return;
    this.begun = true;
    this.stop.push(worldClock.subscribe(() => {
      if (this.seen) this.surround({ hour: worldClock.read() });
    }));
    const records = () => this.kept.forEach((k, i) => {
      if (!k.session) void this.prepare(i);
    });
    deviceStore.listeners.add(records);
    this.stop.push(() => void deviceStore.listeners.delete(records));
    await this.visit(front);
    for (const [i, k] of this.kept.entries()) if (!k.session && !this.closed) await this.prepare(i);
    // On a page the first pictures are uncovered before anything else is made.
    if (!this.places.some((p) => p.watched)) this.free();
  }
  /** The places have been uncovered, `ms` after the page was opened. */
  uncovered(ms: number) {
    this.opened = ms;
  }
  /** Now their pressed looks and layers can be made. */
  goOn() {
    this.free();
  }
  /** A page shows it, and wants to hear of what goes wrong. Returns how to end that. */
  look(report: (room: string, p: Problem) => void, onFailure: (i: number) => void): () => void {
    this.report = report;
    this.onFailure = onFailure;
    this.failures.forEach(onFailure);
    this.seen = true;
    if (this.begun) {
      this.surround({ hour: worldClock.read() });
      this.places.forEach((p) => p.refresh().catch((e: unknown) => this.failed(p.id, e)));
    }
    return () => {
      if (this.report !== report) return;
      this.report = this.onFailure = () => undefined;
      this.seen = false;
    };
  }

  close() {
    this.closed = true;
    this.free();
    this.stop.forEach((f) => f());
    for (const k of this.kept) {
      k.preparing++;
      k.session?.close();
      k.over();
    }
  }

  surround(next: Partial<Surroundings>) {
    this.around = { ...this.around, ...next };
    for (const { place } of this.kept) place.surround(this.around);
  }
  private failed(room: string, e: unknown) {
    this.report(room, { code: 'draw_failed', detail: e instanceof Error ? e.message : String(e) });
    this.without(this.places.findIndex((p) => p.id === room));
  }

  private without(i: number) {
    if (this.kept[i].place.shown) return;
    this.failures.add(i);
    this.onFailure(i);
  }

  /** The page as nobody has seen it yet. Commits, writes and publishes nothing. */
  private async prepare(i: number): Promise<void> {
    const k = this.kept[i], id = k.place.id, mine = ++k.preparing;
    const stopped = () => this.closed || mine !== k.preparing || !!k.session;
    const start = performance.now();
    let longestTurn = 0;
    const result = await this.expand(id, stopped, (ms) => { longestTurn = Math.max(longestTurn, ms); });
    if (stopped()) return;
    if (!result.ok) {
      // It opens when the user gets there, as a miss.
      if (result.reason === 'stopped') return this.prepare(i);
      this.readiness.push({ place: id, ms: performance.now() - start, longestTurn, how: 'failed', why: `${result.reason}: ${result.detail}` });
      this.without(i);
      return;
    }
    const shown = await k.place.show({ ...withoutInstance(result.root, result.nodes), art: (h) => arts.get(h) }, this.around)
      .catch((e: unknown) => this.failed(id, e));
    // Ready is what can be shown: with its images filled.
    if (shown) await k.place.untilFilled();
    if (shown && !stopped()) this.readiness.push({ place: id, ms: performance.now() - this.started, longestTurn, how: 'prepared' });
  }
  private expand(id: string, stopped: () => boolean, turn?: (ms: number) => void) {
    const pkg = packages[id], hour = worldClock.read();
    const tree = pkg.pages.find((p) => p.name === PAGE)!.tree;
    return this.logic.prepare({
      pkg, instance: { page: PAGE, params: {}, chrome: this.chrome() }, stopped, turn,
      ...(pageUsesSky(tree) && { sky: { hour, daylight: skyAt(CALM_CABIN_SHADER, hour).daylight } }),
    });
  }
  /** For the engine's test: prepares a place all over again, until its last image is filled. The time that took after the pictures were worked out, or null. */
  async rehearse(i: number, stopped: () => boolean): Promise<number | null> {
    const { place } = this.kept[i];
    const { ok } = await this.expand(place.id, stopped);
    if (!ok || stopped()) return null;
    await place.again();
    const start = performance.now();
    await place.untilFilled();
    return performance.now() - start;
  }
  /** For the engine's test: how long a tap takes to change its page's tree; null when it does not. */
  echo(i: number, id: string, longest = 3000): Promise<number | null> {
    const { session } = this.kept[i];
    if (!session?.store.getRoot('p1')) return Promise.resolve(null);
    return new Promise((resolve) => {
      const start = performance.now();
      const end = (ms: number | null) => {
        clearTimeout(timer);
        stop();
        resolve(ms);
      };
      const timer = setTimeout(() => end(null), longest);
      const stop = session.store.subscribeTree(() => end(performance.now() - start));
      this.tap(i, id, { x: 0, y: 0 });
    });
  }
  private chrome() {
    return { top: this.around.chromeTop, bottom: this.around.chromeBottom };
  }

  /** The user is in this place: it goes live, once. Resolves when it is on show, or cannot be. */
  visit(i: number): Promise<void> {
    const k = this.kept[i];
    if (!k || k.session || this.closed) return Promise.resolve();
    if (!k.place.shown && this.readiness.length) this.misses++;
    const id = k.place.id;
    const session = new RoomSession();
    k.session = session;
    session.setProblemListener((p) => {
      this.report(id, p);
      if (k.place.shown) return;
      this.without(i);
      k.over();
    });
    return new Promise((resolve) => {
      k.over = resolve;
      session.open(this.logic, id);
      session.setPages([{ instance: 'p1', page: PAGE, params: {}, chrome: this.chrome() }]);
      let nodes: ReturnType<typeof pageNodesSnapshot> | undefined, last: unknown, first = true;
      const take = () => {
        const root = session.store.getRoot('p1');
        if (!root || this.closed) return;
        nodes ??= pageNodesSnapshot(session.store.getTree, root);
        const tree = nodes();
        if (!tree || tree === last) return;
        last = tree;
        const live = withoutInstance(root, tree);
        void k.place.show({ ...live, art: (h) => session.store.getArt(h) ?? arts.get(h) }, this.around).then((shown) => {
          if (!first || !shown) return;
          first = false;
          if (!this.readiness.some((r) => r.place === id && r.how !== 'failed')) this.readiness.push({ place: id, ms: performance.now() - this.started, longestTurn: 0, how: 'live' });
          resolve();
        }).catch((e: unknown) => {
          this.failed(id, e);
          resolve();
        });
        this.deliver(k);
      };
      session.store.subscribeTree(take);
      take();
    });
  }

  tap(i: number, id: string, at: TapValue) {
    const k = this.kept[i];
    if (!k) return;
    k.held = [...k.held, { id, at }].slice(-HELD_MOST);
    if (!k.session) void this.visit(i);
    this.deliver(k);
  }
  /** Sends the held taps once the live tree is there: each to the same node, if it is there and enabled; otherwise it is dropped. */
  private deliver(k: Kept) {
    const session = k.session;
    if (!session?.store.getRoot('p1') || !k.held.length) return;
    const taps = k.held;
    k.held = [];
    for (const { id, at } of taps) {
      const node = session.store.getNode('p1/' + id);
      if (!node || node.props.disabled) continue;
      if (node.type === 'tap-area') {
        if (node.events?.includes('tap')) session.channel.event(node.id, 'tap', at);
      } else if (node.type === 'checkbox' || node.type === 'switch') {
        if (node.events?.includes('change')) session.channel.event(node.id, 'change', !(node.props.checked || node.props.on));
      } else if (node.events?.includes('click')) session.channel.event(node.id, 'click');
    }
  }
}
