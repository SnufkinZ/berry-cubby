/**
 * Her home and what keeps its places ready (docs/ui/design_world_engine.md §4.1, §5.1): the place in
 * front is live; the others are prepared without visiting them, and go live when the user gets
 * there. A tap before the live room has answered is held for it. It outlives the page.
 */
import { skyAt } from '../blocks/shaderBuffers';
import type { Art, ShaderPack, StylePack } from '../blocks/types';
import { deviceStore } from '../data/sqlite';
import type { Preparation } from '../engine/host/layer';
import type { TypeName } from '../data/schema';
import type { RoomPackage } from '../engine/types';
import { appClock } from '../time/appClock';
import type { Params, Problem, RenderNode, TapValue } from '../protocol';
import type { RoomSession } from '../render/session';
import { STARTED } from '../render/speed';
import { pageNodesSnapshot } from '../render/store';
import { formatProp } from '../render/blocks/pageText';
import { pageUsesSky } from '../template/skyBindings';
import { measurer } from '../view/measure';
import { Place, withoutInstance, type Surroundings } from './place';
import { worldClock } from './sky';

/** The measure host is mounted with the app; it may still be coming back from the background. */
const MEASURE_WAIT_MS = 5000;
/** Taps kept for a room that is still opening. */
const HELD_MOST = 20;

/** A room as the shell keeps it, and the page of it that stands here. */
export interface Living { session: RoomSession; instance: string }
interface Kept {
  place: Place; living: Living | null; held: { id: string; at: TapValue }[]; preparing: number;
  /** How often what it shows may have been outdated, and whether it may be now. */
  doubts: number; doubtful: boolean; /** That is being found out. */ asking: boolean;
  /** The ids of the types the page was prepared from, and the day; null while that is not known. */
  reads: ReadonlySet<TypeName> | null; day: string;
  /** The live room has shown something here, or cannot. */
  arrived: Promise<void>;
  /** What the live room is shown with last. */
  now: Promise<unknown>;
  /** Ends the wait for the first picture. */
  over: () => void;
  /** Ends following the live room. */
  leave: () => void;
  /** Shows what the live room says now; `anew`: also when that is nothing else. */
  take: (anew: boolean) => Promise<unknown>;
}

/** What her home is made of: the shell's rooms, or a test's. */
export interface Rooms {
  pack: StylePack;
  shader: ShaderPack;
  logic: Preparation;
  /** The room as it is now, and the page of it that stands in her home. */
  packageOf(room: string): { pkg: RoomPackage; page: string; params?: Params };
  art(room: string, hash: string): Art | undefined;
  /** Another art stands in for one of the room's now: a wall of music shows its page. */
  instead?(room: string, hash: string): Art | undefined;
  /** The user is there: `live` follows. */
  open(room: string): void;
  /** Something she built there waits to be seen, so the old page stays until it is (block world §5.10.1). */
  building?(room: string): boolean;
  /** Tap areas that do something beside what her script says. */
  taps?(room: string, node: string): boolean;
  /** A tap that is not for her script. True when it was taken. */
  tapped?(room: string, node: RenderNode): boolean;
  /** The pieces on show, as the live page names them. */
  shown?(room: string, pieces: readonly unknown[]): void;
}

/** How long preparing took. */
export interface Readiness { place: string; ms: number; longestTurn: number; how: 'prepared' | 'live' | 'failed'; /** Its picture was kept from before. */ kept?: boolean; why?: string }

/** How her home first came up in this run of the app: how long its cover was seen, and what was there by then. */
export interface Opening { /** From the start of the app's code until it was uncovered, in ms. */ sinceStart: number; wait: number; lacking: number; places: readonly Readiness[] }
let first: Opening | null = null;
export const firstOpening = () => first;

/** Places outlive the page and the row they stand in: a room she adds changes the row, not the others. */
const places = new Map<string, Place>();
let ours: Home | null = null;
/** The home of this app session, for this row of rooms. `shelved`: its pictures are kept on the device, and looked for there. */
export const homeOf = (ids: readonly string[], around: Omit<Surroundings, 'hour'>, rooms: Rooms, shelved = true): Home => {
  if (ours?.places.map((p) => p.id).join('\n') !== ids.join('\n')) {
    ours?.close();
    ours = new Home(ids, around, rooms, places);
    for (const place of ours.places) { place.casts = true; place.shelved = shelved; }
  }
  return ours;
};
/** Everything of it goes, so that the next is made from nothing or from what the device kept: for the speed test. */
export function forgetHome() {
  ours?.close();
  ours = null;
  forgetPlaces([]);
}
/** The places of rooms that are no longer in the row go, with all that was drawn of them. */
export function forgetPlaces(rooms: readonly string[]) {
  for (const [id, place] of places) {
    if (rooms.includes(id)) continue;
    places.delete(id);
    place.retire();
  }
}

export class Home {
  readonly places: Place[];
  readonly readiness: Readiness[] = [];
  /** Ms from opening the page to its places uncovered; null while nothing was, or nothing had to be. */
  opened: number | null = null;
  private readonly kept: Kept[];
  private around: Surroundings;
  private started = performance.now();
  private closed = false;
  private stop: (() => void)[] = [];
  private begun = false;
  /** Every place has had its turn for a first picture; and the light is on. */
  private all = false;
  private light = false;
  /** Somebody looks at it. The light does not move on while nobody does. */
  private seen = true;
  /** Places that cannot be shown as a picture: nobody has to wait for them. */
  readonly failures = new Set<number>();
  private onFailure: (i: number) => void = () => undefined;
  private onDoubt: (i: number, doubt: boolean, turn: number) => void = () => undefined;
  private report: (room: string, p: Problem) => void = () => undefined;
  /** Every place first gets its picture; what comes after that waits until all have theirs. */
  private free: () => void = () => undefined;
  private readonly firstOver = new Promise<void>((go) => { this.free = go; });

  constructor(ids: readonly string[], around: Omit<Surroundings, 'hour'>, private rooms: Rooms, known: Map<string, Place> = new Map()) {
    this.around = { ...around, hour: worldClock.read() };
    this.places = ids.map((id) => {
      const place = known.get(id) ?? new Place(id, rooms.pack, rooms.shader, () => measurer(MEASURE_WAIT_MS));
      known.set(id, place);
      place.before = () => this.firstOver;
      place.taps = (node) => !!rooms.taps?.(id, node);
      place.fault = (e) => this.failed(id, e);
      place.owner = this;
      return place;
    });
    this.kept = this.places.map((place) => ({
      place, living: null, held: [], preparing: 0, doubts: 0, doubtful: false, asking: false, reads: null, day: '', arrived: Promise.resolve(), now: Promise.resolve(),
      over: () => undefined, leave: () => undefined, take: () => Promise.resolve(),
    }));
    this.places.forEach((place, i) => this.stop.push(place.subscribe(() => {
      const { shown } = place, { living } = this.kept[i];
      if (!shown || !living || !place.pieces || lastTold.get(place) === place.pieces) return;
      lastTold.set(place, place.pieces);
      rooms.shown?.(place.id, place.pieces.map((p) => ({ ...p, id: named(p.id, living.instance), ...(p.node && { node: `${living.instance}/${p.node}` }) })));
    })));
  }

  /** The place in front first; then the others, one at a time, while the user is at home already. */
  async start(front: number): Promise<void> {
    if (this.begun) return;
    this.begun = true;
    this.stop.push(worldClock.subscribe(() => {
      if (this.seen) this.surround({ hour: worldClock.read() });
      this.newDay();
    }));
    // Only what a page was read from can outdate it. The others hear nothing of the change.
    const records = (types: ReadonlySet<TypeName>) => this.kept.forEach((k, i) => {
      const { concerns } = this.rooms.logic;
      if (k.living ? !concerns || concerns(k.place.id, types) : !k.reads || [...k.reads].some((t) => types.has(t))) void this.doubt(i);
    });
    deviceStore.listeners.add(records);
    this.stop.push(() => void deviceStore.listeners.delete(records));
    await this.visit(front);
    // The nearest first: that is where the user gets to first.
    const order = this.kept.map((_, i) => i).sort((a, b) => Math.abs(a - front) - Math.abs(b - front));
    for (const i of order) if (!this.kept[i].living && !this.closed) await this.prepare(i);
    this.all = true;
    // On a page the light comes on before anything else is made.
    if (this.light || !this.places.some((p) => p.watched)) this.free();
  }
  /** Made ready without anyone coming: a page the user may open next (§5.1). */
  ahead(): Promise<void> {
    return this.prepare(0);
  }
  /** The types of the records it was prepared from; null while nobody can say. */
  readsOf(i: number): ReadonlySet<TypeName> | null {
    return this.kept[i].reads;
  }
  /** The places have been uncovered, `ms` after the page was opened. */
  uncovered(ms: number) {
    this.opened = ms;
    first ??= { sinceStart: performance.now() - STARTED, wait: ms, lacking: this.places.filter((p) => !p.shown).length, places: [...this.readiness] };
  }
  /** The light is on. Their pressed looks and layers are made as soon as every place has its first picture. */
  goOn() {
    this.light = true;
    if (this.all) this.free();
  }
  /** A page shows it, and wants to hear of what goes wrong and of what may be outdated. Returns how to end that. */
  look(report: (room: string, p: Problem) => void, onFailure: (i: number) => void, onDoubt: (i: number, doubt: boolean, turn: number) => void = () => undefined): () => void {
    this.report = report;
    this.onFailure = onFailure;
    this.onDoubt = onDoubt;
    this.failures.forEach(onFailure);
    this.kept.forEach((k, i) => onDoubt(i, k.doubtful, k.doubts));
    this.seen = true;
    if (this.begun) {
      this.surround({ hour: worldClock.read() });
      this.newDay();
      this.refresh();
    }
    return () => {
      if (this.report !== report) return;
      this.report = this.onFailure = this.onDoubt = () => undefined;
      this.seen = false;
    };
  }

  /** Another language, or another size of the text or the screen: pages that are laid out for the old one are laid out again. */
  refresh() {
    for (const p of this.places) p.refresh().catch((e: unknown) => this.failed(p.id, e));
  }

  close() {
    this.closed = true;
    this.free();
    this.stop.forEach((f) => f());
    for (const k of this.kept) {
      k.preparing++;
      k.doubts++;
      k.leave();
      k.over();
    }
  }

  surround(next: Partial<Surroundings>) {
    this.around = { ...this.around, ...next };
    for (const { place } of this.kept) place.surround(this.around);
  }
  private failed(room: string, e: unknown) {
    const i = this.places.findIndex((p) => p.id === room);
    // With a region that scrolls by itself it is shown as a live page; nothing went wrong.
    if (!this.places[i].unfit && !this.failures.has(i)) this.report(room, { code: 'draw_failed', detail: e instanceof Error ? e.message : String(e) });
    this.without(i, this.places[i].outdated);
  }

  /** Pages may say what day it is. A live room is asked when the user does something; one that nobody was in is prepared anew. */
  private newDay() {
    const day = today();
    this.kept.forEach((k, i) => { if (!k.living && k.day && k.day !== day) void this.doubt(i); });
  }

  /** `outdated`: what is on show is no longer what is there. Otherwise a picture that is right stays, whatever could not be made after it. */
  private without(i: number, outdated: boolean) {
    const { place } = this.kept[i];
    if (place.shown && !place.unfit && !outdated) return;
    this.failures.add(i);
    this.onFailure(i);
    this.kept[i].over();
  }

  /**
   * What a place shows may be outdated. That is known once its room has dealt with the change; until
   * then nobody comes upon the old page (§5.1.1), and never when the new one cannot be drawn: then it
   * is a live page. `anew`: the room or its art was changed.
   */
  private async doubt(i: number, anew = false): Promise<void> {
    const k = this.kept[i], mine = ++k.doubts;
    if (!k.place.shown) {
      if (!k.living) void this.prepare(i);
      return;
    }
    k.doubtful = k.asking = true;
    this.onDoubt(i, true, mine);
    if (k.living) {
      await this.rooms.logic.idle?.();
      void k.take(anew);
    } else await this.prepare(i);
    // The user may have come meanwhile: then it is the live room that says what is there.
    if (k.living) await k.arrived;
    for (let last; last !== k.now;) await (last = k.now);
    await k.place.untilSeen();
    if (mine !== k.doubts) return;
    k.asking = false;
    if (!this.failures.has(i)) this.sure(i);
  }
  private sure(i: number) {
    const k = this.kept[i];
    if (!k.doubtful) return;
    k.doubtful = false;
    this.onDoubt(i, false, k.doubts);
  }

  private arts(room: string) {
    const { instead } = this.rooms;
    return { art: (hash: string) => this.rooms.art(room, hash), ...(instead && { instead: (hash: string) => instead(room, hash) }) };
  }

  /** The page as nobody has seen it yet. Commits, writes and publishes nothing. */
  private async prepare(i: number): Promise<void> {
    const k = this.kept[i], id = k.place.id, mine = ++k.preparing;
    const stopped = () => this.closed || mine !== k.preparing || !!k.living || k.place.owner !== this;
    if (this.rooms.building?.(id)) return;
    k.day = today();
    const start = performance.now();
    let longestTurn = 0;
    const result = await this.expand(id, stopped, (ms) => { longestTurn = Math.max(longestTurn, ms); });
    if (stopped()) return;
    if (!result.ok) {
      // It opens when the user gets there, as a miss.
      if (result.reason === 'stopped') return this.prepare(i);
      this.readiness.push({ place: id, ms: performance.now() - start, longestTurn, how: 'failed', why: `${result.reason}: ${result.detail}` });
      this.without(i, true);
      return;
    }
    k.reads = result.reads;
    const shown = await k.place.show({ ...withoutInstance(result.root, result.nodes), ...this.arts(id) }, this.around)
      .catch((e: unknown) => this.failed(id, e));
    // Ready is what can be shown: with its images filled.
    if (shown) await k.place.untilFilled();
    if (shown && !stopped()) this.readiness.push({ place: id, ms: performance.now() - this.started, longestTurn, how: 'prepared', kept: k.place.fromShelf });
  }
  /** For the speed test: prepares a place all over again, until its last image is filled. Changes nothing the user has. False when it was given up. */
  async rehearse(i: number, stopped: () => boolean): Promise<boolean> {
    const { place } = this.kept[i], { ok } = await this.expand(place.id, stopped);
    if (!ok || stopped()) return false;
    await place.again();
    await place.untilFilled();
    return !stopped();
  }
  private async expand(id: string, stopped: () => boolean, turn?: (ms: number) => void): ReturnType<Preparation['prepare']> {
    try {
      const { pkg, page, params = {} } = this.rooms.packageOf(id), hour = worldClock.read();
      const tree = pkg.pages.find((p) => p.name === page)!.tree;
      return await this.rooms.logic.prepare({
        pkg, instance: { page, params, chrome: this.chrome() }, stopped, turn,
        ...(pageUsesSky(tree) && { sky: { hour, daylight: skyAt(this.rooms.shader, hour).daylight } }),
      });
    } catch (e) {
      return { ok: false, reason: 'error', detail: e instanceof Error ? e.message : String(e) };
    }
  }
  private chrome() {
    return { top: this.around.chromeTop, bottom: this.around.chromeBottom };
  }

  /** She or the user changed the room itself: the page of before is not come upon any more, unless what she built waits to be seen. */
  changed(room: string) {
    const i = this.places.findIndex((p) => p.id === room);
    if (i >= 0 && this.begun && !this.rooms.building?.(room)) void this.doubt(i, true);
  }
  /** What stands in for its art did, or what waited to be seen has been. */
  again(room: string) {
    const i = this.places.findIndex((p) => p.id === room), k = this.kept[i];
    if (!k || !this.begun) return;
    if (k.living) void k.take(true);
    else void this.prepare(i);
  }

  /** The user is in this place: it goes live, once. Resolves when it is on show, or cannot be. */
  visit(i: number): Promise<void> {
    const k = this.kept[i];
    if (!k || this.closed) return Promise.resolve();
    if (k.living) return k.arrived;
    return new Promise((resolve) => {
      const before = k.over;
      k.over = () => {
        before();
        resolve();
      };
      this.rooms.open(k.place.id);
    });
  }

  /** The room is open: the place follows it from now on. */
  live(room: string, living: Living) {
    const i = this.places.findIndex((p) => p.id === room), k = this.kept[i];
    if (!k || this.closed || (k.living?.session === living.session && k.living.instance === living.instance)) return;
    k.leave();
    k.living = living;
    k.arrived = new Promise((there) => {
      const before = k.over;
      k.over = () => {
        before();
        there();
      };
    });
    const { session, instance } = living;
    let nodes: ReturnType<typeof pageNodesSnapshot> | undefined, last: unknown, first = true;
    const take = (anew: boolean): Promise<unknown> => {
      const root = session.store.getRoot(instance);
      if (!root || this.closed || k.living !== living || !session.store.blocks) return k.now;
      nodes ??= pageNodesSnapshot(session.store.getTree, root);
      const tree = nodes();
      if (!tree || (tree === last && !anew) || this.rooms.building?.(room)) return k.now;
      last = tree;
      const now = (k.now = k.place.show({ ...withoutInstance(root, tree), ...this.arts(room) }, this.around).then((shown) => {
        if (!shown) return;
        // What failed before is there after all.
        if (this.failures.delete(i)) {
          this.onFailure(-1);
          void k.place.untilSeen().then(() => { if (!k.asking && !this.failures.has(i)) this.sure(i); });
        }
        if (!first) return;
        first = false;
        if (!this.readiness.some((r) => r.place === room && r.how !== 'failed')) this.readiness.push({ place: room, ms: performance.now() - this.started, longestTurn: 0, how: 'live', kept: k.place.fromShelf });
        k.over();
      }).catch((e: unknown) => {
        this.failed(room, e);
        // Nobody waits for it any longer, whatever is there.
        k.over();
      }));
      this.deliver(k);
      return now;
    };
    k.take = take;
    const ends = [session.store.subscribeTree(() => void take(false)), session.subscribeStatus(() => {
      if (session.isSuspended()) k.over();
    })];
    k.leave = () => ends.forEach((end) => end());
    void take(false);
    // The user has seen the old page; what she builds plays from there.
    if (this.rooms.building?.(room)) k.over();
  }

  tap(i: number, id: string, at: TapValue) {
    const k = this.kept[i];
    if (!k) return;
    k.held = [...k.held, { id, at }].slice(-HELD_MOST);
    if (!k.living) void this.visit(i);
    this.deliver(k);
  }
  /** Sends the held taps once the live tree is there: each to the same node, if it is there and enabled; otherwise it is dropped. */
  private deliver(k: Kept) {
    if (!k.living || !k.held.length) return;
    const { session, instance } = k.living;
    if (!session.store.getRoot(instance)) return;
    const taps = k.held;
    k.held = [];
    for (const { id, at } of taps) {
      const node = session.store.getNode(`${instance}/${id}`);
      if (node && !node.props.disabled) this.send(k, node, at);
    }
  }
  private send(k: Kept, node: RenderNode, at: TapValue) {
    const { session, instance } = k.living!, { channel } = session, does = (event: string) => !!node.events?.includes(event as never);
    switch (node.type) {
      case 'tap-area':
        if (does('tap')) channel.event(node.id, 'tap', at);
        else this.rooms.tapped?.(k.place.id, node);
        return;
      case 'checkbox':
      case 'switch':
        if (does('change')) channel.event(node.id, 'change', !(node.props.checked || node.props.on));
        return;
      case 'portal':
        if (does('click')) channel.event(node.id, 'click');
        else void measurer(MEASURE_WAIT_MS).then((m) => session.openPortal(instance, formatProp(node.props.room, m.context().format), formatProp(node.props.page, m.context().format)));
        return;
      default:
        if (does('click')) channel.event(node.id, 'click');
    }
  }
}

const today = () => appClock.date().toDateString();
const lastTold = new WeakMap<Place, object>();
/** A piece's id as the live page gives it. */
const named = (id: string, instance: string) => (id === '/backdrop' ? id : id.startsWith('/art/') ? `/art/${instance}/${id.slice(5)}` : `${instance}/${id}`);
