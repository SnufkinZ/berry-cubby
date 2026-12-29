/**
 * One place (docs/ui/design_world_engine.md §4.1): from its render nodes to what
 * can be shown at once: the still picture, the text in its ink, the controls a
 * finger can reach, where she stands, and the pressed picture of every control,
 * made ahead (§4.5). It keeps all of that for as long as the app runs.
 */
import { FilterMode, MipmapMode, createPicture, type SkImage, type SkPicture } from '@shopify/react-native-skia';

import { spawn } from '../blocks/effects';
import { blockPt, blockPx, columnBlocks, minHitBlocks } from '../blocks/grid';
import { localBlock, type HitPiece } from '../blocks/hit';
import type { Art, ShaderPack, StylePack } from '../blocks/types';
import type { RenderNode, TapValue } from '../protocol';
import type { CanvasPiece, TextFrame } from '../render/blocks/BlockCanvas';
import { follows, motionLinks } from '../render/blocks/follow';
import { isBlockControl, layoutPage, skinFor, type PageBox, type Size } from '../render/blocks/pageLayout';
import { sceneFor } from '../render/blocks/pageScene';
import { labelBlocks, pageLabel, type Label } from '../render/blocks/pageText';
import type { SceneMotion } from '../render/blocks/motion';
import { makeImage } from '../render/blocks/CanvasTiles';
import type { LabelContext, LabelProbe, Measurer } from '../view/measure';
import { castOf, drawn as drawnOn, dropCast, mainColour, snap, type Cast } from './cast';
import { glowOf, type Glow } from './herLight';
import { around as reach, FAR, maskOf, NEAR, split } from './layers';
import { flying, lit, movesBetween, overWith, type Moves } from './moves';
import { breathe, changedArea, makePainter, readCells, type Drawn, type Live, type Page, type Painter, type Rect } from './painter';
import { kept, lump, note, sameJson } from './products';
import * as shelf from './shelf';
import { lookOf, type Look } from './words';
import { drawVeil } from './veil';

export interface Control extends Rect {
  id: string;
  /** Later wins among equal rank. */
  rank: number;
  /** Ours to darken and to sink; a tap area's look is hers. */
  ours: boolean;
  /** Where a `tap` counts its blocks from. */
  origin: { x: number; y: number };
}
export interface Words extends TextFrame, Look {
  /** Controls whose press moves it. */
  movedBy: string[];
}
/** Something the user writes in: a native field over the picture. */
export interface Field { id: string; at: Rect; label: Label; ink: string }
/** What a press shows: the part of the page that differs, and a shade in the control's own shape. */
export interface PressedLook {
  picture: SkPicture | null;
  area: Rect;
  shade: { bytes: Uint8Array; at: Rect } | null;
  offset: { x: number; y: number };
  /** That part of the picture, drawn. */
  cast: Cast | null;
}
/**
 * What comes apart while the camera moves: the things in front, and the view behind the window.
 * Laid over each other at rest they are the still picture again.
 */
export interface Depth {
  stamp: string;
  /** The place without the things in front, and where that or their shadows make a difference. */
  near: { bare: SkPicture; at: Rect; mask: Mask; casts: { bare: Cast; things: Cast } | null } | null;
  /** The views by themselves, where each lies, and the cells they are seen through. */
  far: { view: SkPicture; views: Rect[]; at: Rect; mask: Mask; casts: { holes: SkImage; panes: Cast; views: Cast[] } | null } | null;
}
/** A pixel a cell. */
interface Mask { w: number; h: number; bytes: Uint8Array }
type KeptLook = PressedLook & { stamp: string };
export interface Shown {
  /** Everything that goes with the picture was made before it, so all of it is to appear at once. */
  whole: boolean;
  /** Blocks. */
  w: number;
  h: number;
  B: number;
  /** Physical pixels a block, so the still image lies on the screen's own grid. */
  px: number;
  picture: SkPicture;
  /** The picture, drawn; null when there is no memory for it. */
  cast: Cast | null;
  words: Words[];
  fields: Field[];
  controls: Control[];
  /** Controls that do nothing now, for screen readers. */
  idle: (Rect & { id: string })[];
  /** What happens over the picture as it comes: once. */
  moves: Moves | null;
  /** What a tap at a cell of the page says to the control under it. */
  tapped: (id: string, x: number, y: number) => TapValue;
  /** The pieces with their shapes, for a long press. */
  hits: () => HitPiece[];
  nodes: ReadonlyMap<string, RenderNode>;
  boxes: PageBox[];
  /** The dark shape of every control of ours: what a finger gets at once, before there is a pressed picture. */
  shades: ReadonlyMap<string, NonNullable<PressedLook['shade']>>;
  /** Where she stands here, or nowhere. */
  her: Rect | null;
  /** The light on her, there. */
  sky: ReturnType<Painter['sky']>;
}

/** What a place is made from. A new one replaces what is still being made of the last. */
export interface Source {
  root: string;
  nodes: ReadonlyMap<string, RenderNode>;
  art: (hash: string) => Art | undefined;
  /** Another art that stands in for one now, under the same hash: a wall of music on its page. */
  instead?: (hash: string) => Art | undefined;
}
/** Rows of blocks: the screen's height, and what the shell covers above and below. */
/** `depth`: near and far things come apart while the camera moves. */
/** `calm`: reduced motion. Nothing moves by itself, changes are not played. */
export interface Surroundings { hour: number; saving: boolean; depth: boolean; calm?: boolean; rows: number; chromeTop: number; chromeBottom: number }

/** Node ids without the page instance in front, so a prepared page and a live one name the same nodes (§4.1). */
export function withoutInstance(root: string, nodes: ReadonlyMap<string, RenderNode>): { root: string; nodes: Map<string, RenderNode> } {
  const strip = (id: string) => id.slice(id.indexOf('/') + 1);
  const out = new Map<string, RenderNode>();
  for (const n of nodes.values()) {
    const node: RenderNode = { ...n, id: strip(n.id) };
    if (n.children) node.children = n.children.map(strip);
    if (n.follow !== undefined) node.follow = strip(n.follow);
    out.set(node.id, node);
  }
  return { root: strip(root), nodes: out };
}

const STANDS_IN = '#';
const artIds = new WeakMap<Art, number>();
let nextArt = 1;
/** An art by its identity: a wall of music shows its pages under one hash. */
const artId = (art: Art) => {
  let id = artIds.get(art);
  if (id === undefined) artIds.set(art, (id = nextArt++));
  return id;
};
/** A piece without its art, which its hash stands for. */
const pieceKey = (p: CanvasPiece) => JSON.stringify([p.id, p.hash, artId(p.art), p.x, p.y, p.size, p.depth, p.light, p.clip, p.variant?.value, [...(p.variant?.states ?? [])]]);
/** The same on every start of the app, and whatever the nodes are called. */
const shelfKey = (p: CanvasPiece) => [p.hash, p.x, p.y, p.size, p.depth, p.light, p.clip, p.variant?.value, [...(p.variant?.states ?? [])]];
const samePieces = (a: CanvasPiece[], b: CanvasPiece[]) => a.length === b.length && a.every((p, i) => pieceKey(p) === pieceKey(b[i]));

/** A page that has stayed as it is so long is kept for the next start of the app. */
export const SHELVE_AFTER_MS = 4000;
const SHADE = [70, 25, 35, 26] as const;
/** A thing under a finger sinks where the sheet has a pressed state; without one it only darkens. */
const NO_OFFSET = { x: 0, y: 0 };

export class Place {
  shown: Shown | null = null;
  /** Counts every change of what is shown, looks included. */
  version = 0;
  /** By control; a control without one only darkens. */
  readonly looks = new Map<string, KeptLook>();
  /** Made after the looks; none while it is off, or not yet right again. */
  depth: Depth | null = null;
  /** Where the layers were last. What they are drawn on stays there while they are made anew: setting that up costs more than a frame. */
  layersAt: { near: Rect | null; far: Rect | null } | null = null;
  /** Off, no pressed picture is made ahead: each part can be measured without the others (§7.3). */
  pressedAhead = true;
  /** What it makes is also drawn (cast.ts), for somebody who shows it. */
  casts = false;
  /** The colour of its wall as it is lit now, once it is known. */
  wall: string | null = null;
  /** Where she will stand, as soon as that is known: long before there is a picture. */
  her: { x: number; y: number; /** The width of the page. */ of: number } | null = null;
  /** What moves by itself, once it is made. */
  live: Live | null = null;
  /** The light that falls on her here, wherever she is; none in power saving, or not yet. */
  glow: Glow | null = null;
  private liveStamp = '';
  /** The user looks at it: changes are played, effects fly. */
  private front = false;
  /** The field the user writes in. */
  private focused: string | undefined;
  /** It has something the still picture cannot do: regions that scroll by themselves. It is shown as a live page. */
  unfit = false;
  /** Pictures outlive the app. */
  shelved = false;
  /** Which tap areas do something beside what her script says. */
  taps: (node: string) => boolean = () => false;
  private kept = '';
  /** Its first picture was one kept on the device. */
  fromShelf = false;
  private plays = new Map<string, unknown>();
  private seed = 1;
  /** What the picture on show was made of, for playing what changes. */
  private side: { pieces: readonly CanvasPiece[]; motion: SceneMotion; picture: SkPicture } | null = null;
  /** What a picture is followed by waits for this: its pressed looks, its layers. */
  before: () => Promise<void> = () => Promise.resolve();
  /** The picture and what it was made from. */
  drawn: Drawn | null = null;
  private listeners = new Set<() => void>();
  private run = 0;
  private current: Promise<boolean> = Promise.resolve(false);
  /** The pressed looks and the light that follow a picture. */
  private behind: Promise<void> = Promise.resolve();
  /** Nothing is being made. */
  private idle = false;
  /** The hour the picture on show is lit for. */
  lit: number | null = null;
  private source: Source | null = null;
  /** What the picture on show was made from. */
  private of: Source | null = null;
  /** The home that says what is shown here: the last that took it. */
  owner: object | null = null;
  private around: Surroundings | null = null;
  private painter: Painter | null = null;
  private painterFor = '';
  private laid: { key: string; nodes: Source['nodes']; out: Laid } | null = null;
  private readonly nodes = kept(sameJsonMap);
  private readonly samePieces = kept(samePieces);
  /** What the picture on show was made of, her figure included. */
  pieces: readonly CanvasPiece[] | null = null;

  constructor(readonly id: string, private pack: StylePack, private shader: ShaderPack,
    private measurer: () => Promise<Measurer>, public fault: (e: unknown) => void = () => undefined) {}

  /** What its pictures take on the graphics side, pressed ones included. */
  imageBytes(): number {
    if (!this.shown) return 0;
    const { w, h, px } = this.shown;
    const size = (r: Rect) => r.w * r.h, { near, far } = this.depth ?? {};
    const cells = [...this.looks.values()].reduce((sum, look) => sum + (look.picture ? size(look.area) : 0), w * h) +
      (near ? 2 * size(near.at) : 0) + (far ? size(far.at) + far.views.reduce((sum, v) => sum + size(v), 0) : 0);
    return cells * px * px * 4;
  }

  /** Somebody shows it: only then are its pictures filled. */
  private watchers = 0;
  private filled = 0;
  private waiting: { version: number; go: () => void }[] = [];
  get watched() {
    return this.watchers > 0;
  }
  watch(): () => void {
    this.watchers++;
    return () => {
      this.watchers--;
      if (this.watchers) return;
      this.filledUp(Infinity);
      this.onView = null;
      this.noticed();
      this.farewell();
    };
  }
  /** Every image of the place as it was at `version` is there, ready to be shown. */
  filledUp(version: number) {
    this.filled = version === Infinity ? this.filled : Math.max(this.filled, version);
    const go = this.waiting.filter((w) => w.version <= version);
    this.waiting = this.waiting.filter((w) => w.version > version);
    go.forEach((w) => w.go());
  }
  /** Resolves when all images of the place as it is now are filled, or of a later state; at once when nobody shows it. */
  untilFilled(): Promise<void> {
    if (!this.watchers || this.filled >= this.version) return Promise.resolve();
    return new Promise((go) => this.waiting.push({ version: this.version, go }));
  }

  /** What is on the screen, its picture and its text together. */
  private onView: Shown | null = null;
  private lookers: (() => void)[] = [];
  /** A page has this on the screen now. */
  seen(shown: Shown) {
    this.onView = shown;
    if (shown === this.shown) this.noticed();
  }
  private noticed() {
    const go = this.lookers;
    this.lookers = [];
    go.forEach((f) => f());
  }
  /** Resolves when what is shown now, or something later, is on the screen; at once when nobody shows it. */
  untilSeen(): Promise<void> {
    if (!this.watchers || !this.shown || this.onView === this.shown) return Promise.resolve();
    return new Promise((go) => this.lookers.push(go));
  }
  /** What is on show was made from something else than what the place was last told to show. */
  get outdated() {
    return this.of !== this.source;
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  /** Drawn, and not on the way to the screen yet: what replaces it lets go of it. */
  private unsent = new Set<Cast>();
  private known = new WeakSet<Cast>();
  /** All that is drawn of it is on its way to the screen, which lets go of it from now on. */
  sent() {
    this.unsent.clear();
  }
  private tidy() {
    const now = new Set([this.shown?.cast, ...[...this.looks.values()].map((l) => l.cast), ...castsOf(this.depth)].filter((c) => !!c));
    for (const cast of this.unsent) if (!now.has(cast)) {
      dropCast(cast);
      this.unsent.delete(cast);
    }
    for (const cast of now) if (!this.known.has(cast)) {
      this.known.add(cast);
      this.unsent.add(cast);
    }
  }
  /** Nobody will show it again. */
  private gone = false;
  /** Lets go of what is drawn of it, once nobody shows it any more. */
  onGone: () => void = () => undefined;
  retire() {
    this.gone = true;
    this.run++;
    this.farewell();
  }
  private farewell() {
    if (!this.gone || this.watchers) return;
    this.shown = this.depth = this.live = null;
    this.looks.clear();
    this.tidy();
    this.painter?.keep([]);
    this.painter = this.drawn = this.laid = this.side = null;
    this.onGone();
  }

  private tell() {
    this.tidy();
    this.version++;
    this.listeners.forEach((l) => l());
  }

  /**
   * Shows this tree. True once it is on show, also when a change of the surroundings made its
   * picture start anew meanwhile; false when a later tree took over.
   */
  async show(source: Source, around: Surroundings): Promise<boolean> {
    // Equal nodes keep their old object, so a tree that says the same runs nothing below.
    const given = (this.source = { ...source, nodes: this.nodes(source.nodes) });
    this.around = around;
    let run = this.start(false);
    while (!(await run)) {
      if (this.source !== given || run === this.current) return false;
      run = this.current;
    }
    return true;
  }
  /**
   * What is around it changed. The old picture stays until the new one is whole. The light
   * alone moves on behind everything else, and arrives in the picture, the text and every
   * pressed look at once.
   */
  surround(around: Partial<Surroundings>): void {
    if (!this.source || !this.around) return;
    const old = this.around, now = (this.around = { ...old, ...around });
    const same = (['saving', 'rows', 'chromeTop', 'chromeBottom'] as const).every((k) => old[k] === now[k]);
    if (!same) {
      this.lit = null;
      this.begin(false);
    } else if (old.depth !== now.depth || !old.calm !== !now.calm) this.begin(false);
    else if (this.idle && this.lit !== now.hour) this.begin(true);
  }
  /** Everything that follows the picture on show is made. */
  settled(): Promise<void> {
    return this.current.then(() => this.behind, () => undefined);
  }
  /** The user has come, or left. */
  attend(front: boolean) {
    if (this.front === front) return;
    this.front = front;
    if (front && this.shown) this.play({ ...this.shown, moves: null });
  }
  /** The user writes in a field, or no longer does. */
  focus(id: string | undefined) {
    if (this.focused === id) return;
    this.focused = id;
    if (this.source && this.around) this.begin(false);
  }
  /** Effects of the page that are to play now, over what is shown. */
  private play(shown: Shown): boolean {
    const now = [...shown.nodes.values()].filter((n) => n.type === 'effect'), was = this.plays;
    this.plays = new Map(now.map((n) => [n.id, n.props.play]));
    const due = now.filter((n) => (was.has(n.id) ? was.get(n.id) !== n.props.play : n.props.play === 'appear'));
    if (!due.length) return false;
    const particles = due.flatMap((n) => {
      const box = shown.boxes.find((b) => b.id === n.id);
      return box ? spawn(this.pack, {
        type: String(n.props.type), at: { x: box.x, y: box.y }, now: 0, seed: this.seed++,
        blocks: typeof n.props.blocks === 'string' ? n.props.blocks.split(',').map((b) => b.trim()) : undefined,
        count: n.props.count === undefined ? undefined : Number(n.props.count),
        direction: n.props.direction === undefined ? undefined : Number(n.props.direction),
      }) : [];
    });
    if (!particles.length) return false;
    const more = flying(lit(particles, { scene: this.drawn?.scene, shader: this.shader, sky: shown.sky })), moves = shown.moves;
    this.shown = { ...shown, moves: moves ? { ...moves, particles: [...moves.particles, ...more.particles], span: Math.max(moves.span, more.span) } : more };
    this.tell();
    return true;
  }
  /** The language, the size of the text or of the screen may have changed. */
  async refresh(): Promise<void> {
    const key = this.laid?.key;
    if (key && keyOf((await this.measurer()).context(), this.around!.chromeTop) !== key && this.laid?.key === key) this.begin(false);
  }
  /** Makes everything of the tree on show once more, as if nothing were kept: preparing, for the engine's test. */
  async again(): Promise<void> {
    if (!this.source || !this.around) return;
    // The picture on show holds on to what it is drawn with.
    this.painter?.keep([]);
    this.painter = this.drawn = this.laid = this.depth = this.live = null;
    this.liveStamp = '';
    this.looks.clear();
    await this.start(false);
    await this.behind;
  }

  private part(depth: Depth | null) {
    this.depth = depth;
    if (!depth) return;
    const at = { near: depth.near?.at ?? null, far: depth.far?.at ?? null };
    if (!sameJson(at, this.layersAt)) this.layersAt = at;
  }

  private start(relight: boolean): Promise<boolean> {
    this.idle = false;
    const run: Promise<boolean> = this.make(relight).then((done) => {
      if (!done && run === this.current) this.idle = true;
      return done;
    }, (e: unknown) => {
      if (run === this.current) this.idle = true;
      throw e;
    });
    return (this.current = run);
  }
  /** For work nobody awaits. */
  private begin(relight: boolean) {
    this.start(relight).catch((e: unknown) => this.fault(e));
  }

  private async make(relight: boolean): Promise<boolean> {
    const mine = ++this.run;
    const stopped = () => mine !== this.run;
    const source = this.source!, { root, nodes, art, instead } = source;
    const { saving, rows, chromeTop, chromeBottom, depth, calm } = this.around!;
    // A change of hers or the user's is shown in the light that is there; it does not wait for the next.
    const hour = relight ? this.around!.hour : (this.lit ?? this.around!.hour);
    const measurer = await this.measurer();
    const ctx = measurer.context();
    const scale = ctx.density, B = blockPt(scale), px = blockPx(scale);
    const forPainter = String(px);
    if (!this.painter || this.painterFor !== forPainter) {
      this.painter = makePainter(this.pack, this.shader, B, px);
      this.painterFor = forPainter;
    }
    const painter = this.painter;
    const column = columnBlocks(ctx.column, scale).blocks, minHit = minHitBlocks(scale);
    const layoutKey = keyOf(ctx, chromeTop);
    const again = this.laid?.nodes === nodes && this.laid.key === layoutKey;
    const start = performance.now();
    const out = again ? this.laid!.out : await layOut(measurer, this.pack, this.source!, column, minHit, chromeTop, B, stopped);
    note('layout', !again, performance.now() - start);
    if (!out || stopped()) return false;
    this.laid = { key: layoutKey, nodes, out };

    const { boxes, labels } = out;
    this.unfit = boxes.some((b) => b.scrollHeight !== undefined && b.scrollHeight > b.content.h);
    if (this.unfit) {
      this.tell();
      throw new Error('A region of this page scrolls by itself');
    }
    const { links } = motionLinks(root, nodes);
    const h = Math.max(rows, boxes[0].h + chromeBottom), w = boxes[0].w;
    const sceneWith = (pressed?: string) => lump('scene', () => {
      const made = sceneFor(boxes, nodes, this.pack, (hash) => instead?.(hash) ?? art(hash), (n) => labels.get(n.id), pressed, this.focused, h, w, false, links);
      if (!instead) return made;
      // What is kept by hash must not take the one for the other.
      return { ...made, pieces: made.pieces.map((p) => (instead(p.hash) === p.art ? { ...p, hash: p.hash + STANDS_IN + artId(p.art) } : p)) };
    });
    const scene = sceneWith();
    // She is drawn once for the whole home (§5.6), so her place in the picture stays empty.
    const page: Page = { pieces: this.samePieces(withoutHer(scene.pieces)), w, h, hour, saving };
    const me = boxes.find((b) => nodes.get(b.id)?.type === 'me');
    if (!this.shown && me) {
      this.her = { x: me.x * B, y: me.y * B, of: w * B };
      this.listeners.forEach((l) => l());
    }
    const what = JSON.stringify([this.pack.id, this.shader.id, this.shader.version, w, h, px, page.pieces.map(shelfKey)]);
    const kind = (steps: number) => ({ room: this.id, what, saving, steps });
    const steps = saving ? 0 : Math.round(hour * 6);
    /** Everything about this page that needs no picture. */
    const about = (lookFor: (t: TextFrame) => Look | undefined): Omit<Shown, 'picture' | 'cast' | 'whole' | 'moves' | 'sky'> => {
      const controls = controlsOf(boxes, nodes, scene.pieces, minHit, this.taps, (p) => painter.raster(p, saving));
      const words = scene.texts.map((t): Words => ({
        ...t, ...lookFor(t) ?? { ink: this.pack.text[t.colour] ?? this.pack.text[this.pack.page.text], edge: t.outline ?? null, shows: null },
        movedBy: controls.filter((c) => c.ours && (c.id === t.node || follows(t.node, c.id, links))).map((c) => c.id),
      }));
      const shades = new Map(controls.filter((c) => c.ours).flatMap((c) => {
        const piece = scene.pieces.find((p) => p.id === c.id), shade = piece && shadeOf(painter.raster(piece, saving), piece);
        // The same one as long as it looks the same: it is on the graphics side already.
        const old = this.shown?.shades.get(c.id);
        return shade ? [[c.id, old && sameShade(old, shade) ? old : shade] as const] : [];
      }));
      let hits: HitPiece[] | undefined;
      const all = () => (hits ??= page.pieces.map((p) => ({ id: p.node ?? p.id, paintOnly: p.node !== undefined, kind: p.kind ?? 'art', x: p.x, y: p.y, raster: painter.raster(p, saving), clip: p.clip })));
      return {
        w, h, B, px, shades, words, controls, nodes, boxes, hits: all, her: me ? { x: me.x, y: me.y, w: me.w, h: me.h } : null,
        idle: boxes.filter((b) => isBlockControl(nodes.get(b.id)!.type) && nodes.get(b.id)!.props.disabled).map(({ id, x, y, w, h }) => ({ id, x, y, w, h })),
        fields: boxes.flatMap((b) => {
          const label = nodes.get(b.id)!.type === 'input' ? labels.get(b.id) : undefined;
          return label ? [{ id: b.id, at: b.content, label, ink: this.pack.text[label.colour] ?? this.pack.text[this.pack.page.text] }] : [];
        }),
        tapped: (id, x, y) => {
          const piece = [...scene.pieces].reverse().find((p) => (p.node ?? p.id) === id);
          return piece ? localBlock({ id, kind: 'tap-area', x: piece.x, y: piece.y, raster: painter.raster(piece, saving) }, x, y) : { x, y };
        },
      };
    };
    // Drawn once before, perhaps by an app that was closed since: it is shown, and made again behind it.
    if (!this.shown && this.casts && this.shelved) {
      const found = await shelf.find(kind(steps));
      if (stopped()) return false;
      if (found) {
        const { cast, looks: were } = found, sky = painter.sky(saving ? hour : found.steps / 6);
        this.shown = { ...about((t) => were[t.node]), whole: false, moves: null, sky, cast,
          picture: createPicture((canvas) => {
            canvas.scale(B / px, B / px);
            for (const { y, image } of cast.strips) canvas.drawImage(image, 0, y * px);
          }) };
        this.fromShelf = true;
        this.of = source;
        this.wall = found.wall ?? this.wall;
        this.lit = saving ? hour : found.steps / 6;
        this.kept = found.exact ? what + steps : '';
        this.tell();
        this.behind = this.before().then(() => { if (!stopped()) this.begin(false); });
        return true;
      }
    }
    if (!this.drawn) await painter.warm(page, stopped);
    else if (relight) await breathe();
    if (stopped()) return false;
    const drawn = lump('picture', () => painter.draw(page));
    painter.keep(this.scenes(drawn));
    if (relight) await breathe();
    if (stopped()) return false;

    // What was handed over once is on the graphics side, or on its way there; what came from the shelf is this very picture.
    const same = this.shown && (this.side?.picture === drawn.picture || (!this.side && this.kept === what + steps)) ? this.shown : null;
    const picture = same ? same.picture : drawn.picture;
    const side = { pieces: page.pieces, motion: scene.motion, picture: drawn.picture };
    let moves: Moves | null = null;
    if (this.front && !calm && !relight && this.side && this.shown && this.shown.w === w && !same)
      moves = await movesBetween(this.side, side, {
        w, h, B, px, pack: this.pack, lamp: { scene: drawn.scene, shader: this.shader, sky: painter.sky(hour) }, seed: this.seed++, stopped,
        raster: (p) => painter.raster(p, saving), without: (ids) => lump('pressed', () => painter.also({ ...page, pieces: page.pieces.filter((p) => !ids.has(p.id)) })).picture,
      });
    const cast = same ? same.cast : this.casts && !stopped() ? await castOf(drawn.picture, { x: 0, y: 0, w, h }, B, px, stopped) : null;
    if (stopped()) {
      overWith(moves);
      return false;
    }
    const colour = cast && cast !== this.shown?.cast ? lump('words', () => mainColour(cast)) : null;

    const sky = painter.sky(hour);
    const shown = lump('words', (): Shown => {
      const rest = about(() => undefined), order = new Map(page.pieces.map((p, i) => [p.node ?? p.id, i])), hits = rest.words.length ? rest.hits() : [];
      const light = { pack: this.pack, shader: this.shader, scene: drawn.scene, sky };
      return { ...rest, words: rest.words.map((t) => ({ ...t, ...lookOf(t, order.get(t.node) ?? -1, hits, w, h, light) })), whole: relight, picture, cast, moves, sky };
    });
    let cells: Uint8Array | null | undefined;
    const resting = () => (cells ??= lump('read', () => readCells(drawn.picture, w, h, B)));
    const living = async () => {
      const stamp = calm ? '' : drawn.stamp({ x: 0, y: 0, w, h });
      if (this.liveStamp === stamp) return;
      const live = calm ? null : await painter.live(page, drawn, stopped);
      if (stopped()) return;
      const other = live !== this.live;
      this.live = live;
      this.liveStamp = stamp;
      if (other) this.tell();
    };
    const shines = () => (drawn.scene ? glowOf(drawn.scene, this.shader, sky, stopped) : Promise.resolve(null));
    const shine = async () => {
      const glow = await shines();
      if (stopped()) return;
      this.glow = glow;
      // No picture of it changes.
      this.listeners.forEach((l) => l());
    };
    // Kept for the next start of the app once nothing has changed for a while: packing it takes this thread some time.
    const store = async () => {
      if (!this.shelved || !this.casts) return;
      setTimeout(() => {
        if (stopped()) return;
        const all = Object.fromEntries(shown.words.map(({ node, ink, edge, shows }) => [node, { ink, edge, shows }]));
        void shelf.keep(kind(steps), drawn.picture, { w, h, B, px }, all, this.wall, stopped);
      }, SHELVE_AFTER_MS);
    };
    const looks = (have: ReadonlyMap<string, unknown>, each: (id: string, look: KeptLook) => void) =>
      this.pressed(shown, drawn, page, sceneWith, scene.pieces, resting, have, stopped, each);
    const layers = () => this.apart(shown, drawn, page, resting, stopped);
    const publish = () => {
      this.drawn = drawn;
      this.shown = shown;
      this.of = source;
      this.side = side;
      this.pieces = scene.pieces;
      this.kept = '';
      // What moved by itself on the old picture would show that one.
      if (this.live && this.liveStamp !== drawn.stamp({ x: 0, y: 0, w, h })) {
        this.live = null;
        this.liveStamp = '';
      }
      this.wall = colour ?? this.wall;
      this.her = shown.her && { x: shown.her.x * B, y: shown.her.y * B, of: w * B };
      this.lit = hour;
      painter.keep(this.scenes(drawn));
      if (!this.front || !this.play(shown)) this.tell();
    };
    if (relight) {
      const fresh = new Map<string, KeptLook>();
      // Something newer is wanted: nobody will see these.
      const giveUp = (apart: Depth | null) => {
        for (const c of [same ? null : cast, ...[...fresh.values()].map((l) => l.cast), ...castsOf(apart)]) if (c) dropCast(c);
        apart?.far?.casts?.holes.dispose();
        return false;
      };
      if (this.pressedAhead && !(await looks(fresh, (id, look) => fresh.set(id, look)))) return giveUp(null);
      const apart = depth ? await layers() : null;
      const glow = stopped() ? null : await shines();
      if (stopped()) return giveUp(apart);
      this.glow = glow;
      this.part(apart);
      this.looks.clear();
      fresh.forEach((look, id) => this.looks.set(id, look));
      publish();
      this.behind = this.finish([living, store], stopped);
      return true;
    }
    // A look whose surroundings are no longer what it was made from is wrong; the control only darkens until the new one is there.
    for (const [id, look] of this.looks) {
      const control = shown.controls.find((c) => c.id === id);
      if (!control || look.stamp !== stampOf(drawn, look.area, control)) this.looks.delete(id);
    }
    if (!depth) this.layersAt = null;
    if (this.depth && (!depth || this.depth.stamp !== depthStamp(drawn, this.depth))) this.depth = null;
    publish();
    this.behind = this.finish([
      shine,
      living,
      async () => {
        if (this.pressedAhead) await looks(this.looks, (id, look) => {
          this.looks.set(id, look);
          this.tell();
        });
      },
      async () => {
        if (!depth || this.depth || stopped()) return;
        const apart = await layers();
        if (!apart || stopped()) return;
        this.part(apart);
        this.tell();
      },
      store,
    ], stopped);
    return true;
  }

  private scenes(drawn: Drawn) {
    return [this.drawn?.scene, drawn.scene, ...(this.live?.scenes ?? [])];
  }

  /** What comes after a picture is on show: its pressed looks, its layers, then the light, if that moved on meanwhile. */
  private async finish(rest: (() => Promise<void>)[], stopped: () => boolean) {
    try {
      if (rest.length) await this.before();
      for (const make of rest) await make();
    } catch (e) {
      this.fault(e);
    }
    if (stopped()) return;
    this.idle = true;
    if (this.lit !== this.around!.hour) this.begin(true);
  }

  /** The pressed look of each control that has none, one at a time. False when something newer is wanted. */
  private async pressed(shown: Shown, drawn: Drawn, page: Page, sceneWith: (pressed: string) => ReturnType<typeof sceneFor>, pieces: CanvasPiece[],
    resting: () => Uint8Array | null, have: ReadonlyMap<string, unknown>, stopped: () => boolean, each: (id: string, look: KeptLook) => void): Promise<boolean> {
    const painter = this.painter!, { B, px } = shown;
    for (const control of shown.controls.filter((c) => c.ours && !have.has(c.id))) {
      await breathe();
      if (stopped()) return false;
      const scene = sceneWith(control.id);
      const piece = pieces.find((p) => p.id === control.id);
      const offset = piece?.art.states?.pressed?.offset ?? NO_OFFSET;
      let picture: SkPicture | null = null, area: Rect = { x: control.x, y: control.y, w: control.w, h: control.h };
      if (offset.x || offset.y || piece?.art.states?.pressed?.sheets) {
        const still = resting();
        await breathe();
        if (stopped()) return false;
        const other = lump('pressed', () => painter.also({ ...page, pieces: withoutHer(scene.pieces) }));
        await breathe();
        if (stopped()) return false;
        const cells = still && lump('read', () => readCells(other.picture, page.w, page.h, B));
        const differs = still && cells && lump('read', () => changedArea(still, cells, page.w, page.h));
        if (differs) {
          picture = other.picture;
          area = differs;
        }
      }
      const cast = picture && this.casts ? await castOf(picture, area, B, px, stopped) : null;
      if (stopped()) return false;
      const shade = shown.shades.get(control.id) ?? null;
      each(control.id, { picture, area, shade, cast, offset: picture ? offset : NO_OFFSET, stamp: stampOf(drawn, area, control) });
      painter.keep(this.scenes(drawn));
    }
    return true;
  }

  /** The layers that come apart while the camera moves. Null when there are none, or something newer is wanted. */
  private async apart(shown: Shown, drawn: Drawn, page: Page, resting: () => Uint8Array | null, stopped: () => boolean): Promise<Depth | null> {
    const painter = this.painter!, { w, h } = page, { nodes, B, px } = shown;
    await breathe();
    if (stopped()) return null;
    // What moves by itself is drawn on its own, so it stays with the wall.
    const moves = (id: string) => page.pieces.some((p) => (p.node ?? p.id) === id && p.art.frames?.sheets.length);
    const led = new Set([...nodes.values()].flatMap((n) => (n.follow === undefined ? [] : [n.id, n.follow])));
    const s = lump('split', () => split(page.pieces, w, h, (p) => painter.raster(p, page.saving), (id) => !!nodes.get(id)?.children?.length || led.has(id) || moves(id),
      [...shown.words, ...shown.fields.map((f) => f.at), ...(this.live ? [this.live.at] : []), ...shown.controls.filter((c) => c.ours)]));
    const without = async (pieces: readonly CanvasPiece[]) => {
      await breathe();
      return stopped() ? null : lump('pressed', () => painter.also({ ...page, pieces }));
    };
    let near: Depth['near'] = null, far: Depth['far'] = null;
    if (s.near.size) {
      const bare = await without(page.pieces.filter((p) => !s.near.has(p.id)));
      await breathe();
      if (!bare || stopped()) return null;
      const still = resting(), cells = lump('read', () => readCells(bare.picture, w, h, B));
      const at = still && cells && lump('read', () => changedArea(still, cells, w, h));
      if (at) near = { bare: bare.picture, at, mask: maskOf(s.top, w, at, NEAR), casts: null };
    }
    const holes = reach(s.top, w, h, FAR);
    if (holes) {
      const view = await without([...page.pieces.filter((p) => p.pageBackdrop), ...s.far, ...s.panes]);
      if (!view) return null;
      far = { view: view.picture, views: s.views, at: holes, mask: maskOf(s.top, w, holes, FAR), casts: null };
    }
    // Without the memory for it the place stays in one piece.
    if (this.casts && !(await castLayers(drawn.picture, near, far, B, px, stopped))) return null;
    painter.keep(this.scenes(drawn));
    const made = { near, far };
    return near || far ? { ...made, stamp: depthStamp(drawn, made) } : null;
  }
}

/** Draws the layers: what lies under the near things, the things, the panes and the views. All of them, or none is left. */
async function castLayers(picture: SkPicture, near: Depth['near'], far: Depth['far'], B: number, px: number, stopped: () => boolean): Promise<boolean> {
  const made: Cast[] = [], mine = <T extends Cast | null>(cast: T): T => { if (cast) made.push(cast); return cast; };
  let holes: SkImage | null = null, whole = false;
  const used: (SkImage | null)[] = [], keep = <T extends SkImage | null>(image: T): T => (used.push(image), image);
  const draw = (at: Rect, how: Parameters<typeof drawnOn>[2]): Cast | null => {
    const on = drawnOn(at, px, how), out = on?.cast() ?? null;
    on?.done();
    return mine(out);
  };
  try {
    let wall: SkImage | null = null;
    if (near) {
      const { at } = near, full = keep(await snap(picture, at, B, px, stopped)), under = (wall = keep(await snap(near.bare, at, B, px, stopped)));
      const mask = keep(makeImage(near.mask));
      if (!full || !under || !mask) return false;
      const bare = mine(await castOf(near.bare, at, B, px, stopped));
      const things = draw(at, (c) => drawVeil(c, at, px, { image: full, at }, { image: under, at }, { image: mask, at }, false));
      if (!bare || !things || stopped()) return false;
      near.casts = { bare, things };
    }
    if (far) {
      const { at } = far, full = keep(await snap(picture, at, B, px, stopped)), seen = keep(await snap(far.view, at, B, px, stopped));
      const through = (holes = makeImage(far.mask));
      if (!full || !seen || !through) return false;
      await breathe();
      // The glass as it is without the things in front: what they throw on it, a lamp's light, goes with them.
      const lay = (c: Parameters<Parameters<typeof drawnOn>[2]>[0], image: SkImage, on: Rect) => c.drawImageOptions(image, (on.x - at.x) * px, (on.y - at.y) * px, FilterMode.Nearest, MipmapMode.None);
      const on = drawnOn(at, px, (c) => { lay(c, full, at); if (near && wall) lay(c, wall, near.at); }), glass = keep(on?.image() ?? null);
      on?.done();
      const panes = glass && draw(at, (c) => drawVeil(c, at, px, { image: glass, at }, { image: seen, at }, { image: through, at }, true));
      if (!panes) return false;
      const views: Cast[] = [];
      for (const v of far.views) {
        const cast = mine(await castOf(far.view, v, B, px, stopped));
        if (!cast) return false;
        views.push(cast);
      }
      far.casts = { holes: through, panes, views };
    }
    return (whole = !stopped());
  } finally {
    used.forEach((image) => image?.dispose());
    if (!whole) {
      made.forEach(dropCast);
      holes?.dispose();
    }
  }
}

function sameJsonMap(a: Source['nodes'], b: Source['nodes']) {
  return a.size === b.size && [...a].every(([id, node]) => b.has(id) && sameJson(node, b.get(id)));
}
const withoutHer = (pieces: CanvasPiece[]) => pieces.filter((p) => p.kind !== 'me');
const stampOf = (drawn: Drawn, area: Rect, control: Control) => JSON.stringify([control.x, control.y, control.w, control.h, drawn.stamp(area)]);

const castsOf = (depth: Depth | null) => [depth?.near?.casts?.bare, depth?.near?.casts?.things, depth?.far?.casts?.panes, ...(depth?.far?.casts?.views ?? [])];
const depthStamp = (drawn: Drawn, { near, far }: Pick<Depth, 'near' | 'far'>) =>
  JSON.stringify([near && [near.at, drawn.stamp(near.at)], far && [far.at, drawn.stamp(far.at)]]);

const wordings = new WeakMap<object, number>();
let nextWording = 1;
/** The same words and numbers are written by the same formatter: another language or region has another. */
const wordingOf = (format: LabelContext['format']) => {
  let id = wordings.get(format);
  if (id === undefined) wordings.set(format, (id = nextWording++));
  return id;
};
/** What a layout depends on besides its tree. */
function keyOf(ctx: LabelContext, chromeTop: number): string {
  return JSON.stringify([columnBlocks(ctx.column, ctx.density).blocks, minHitBlocks(ctx.density), chromeTop, ctx.fontScale, ctx.language, wordingOf(ctx.format), ctx.rtl, ctx.zoom]);
}

interface Laid { boxes: PageBox[]; labels: Map<string, Label> }

/** Lays the page out, measuring the labels it needs in batches; a size can change a width, so until nothing is missing. */
async function layOut(m: Measurer, pack: StylePack, { root, nodes, art }: Source, column: number, minHit: number, chromeTop: number, B: number, stopped: () => boolean): Promise<Laid | null> {
  const ctx = m.context();
  const labels = new Map<string, Label>();
  const sizes = new Map<string, Size>();
  for (let round = 0; round < 4; round++) {
    const missing = new Map<string, LabelProbe>();
    const boxes = lump('layout', () => layoutPage(root, nodes, column, minHit, ctx.rtl, (n) => skinFor(n, pack, art), (n, w) => {
      const label = pageLabel(n, pack, ctx.format, ctx.script, ctx.rtl, ctx.zoom);
      if (!label) return { w: 0, h: 0 };
      labels.set(n.id, label);
      const key = JSON.stringify([label.text, label.size, label.family, label.weight, label.maxLines, w]);
      const size = sizes.get(key);
      if (!size) missing.set(key, { label, maxWidth: w * B });
      return size ?? { w: 0, h: 0 };
    }, chromeTop));
    if (!missing.size) return { boxes, labels };
    const measured = await m.measure([...missing.values()]);
    if (stopped()) return null;
    [...missing.keys()].forEach((key, i) => sizes.set(key, labelBlocks(measured[i].width, measured[i].height, B)));
  }
  return null;
}

/** What a finger can reach, in the order it is stacked: controls at least the smallest hit box, tap areas as large as they are drawn. */
function controlsOf(boxes: PageBox[], nodes: ReadonlyMap<string, RenderNode>, pieces: CanvasPiece[], minHit: number, taps: (id: string) => boolean,
  raster: (p: CanvasPiece) => { w: number; h: number; offset: { x: number; y: number } }): Control[] {
  const out: Control[] = [];
  for (const box of boxes) {
    const node = nodes.get(box.id)!;
    const ours = isBlockControl(node.type);
    if (node.props.disabled || (!ours && !(node.type === 'tap-area' && (node.events?.includes('tap') || taps(box.id))))) continue;
    const piece = pieces.find((p) => p.id === box.id);
    const r = piece ? raster(piece) : { w: box.w, h: box.h, offset: { x: 0, y: 0 } };
    const x = box.x + r.offset.x, y = box.y + r.offset.y;
    const slop = ours ? Math.max(0, Math.ceil((minHit - Math.min(r.w, r.h)) / 2)) : 0;
    out.push({ id: box.id, x: x - slop, y: y - slop, w: r.w + 2 * slop, h: r.h + 2 * slop, rank: 1, ours, origin: { x, y } });
  }
  return out;
}

const sameShade = (a: NonNullable<PressedLook['shade']>, b: NonNullable<PressedLook['shade']>) =>
  sameJson(a.at, b.at) && a.bytes.every((v, i) => v === b.bytes[i]);
/** The control's own shape in one see-through dark colour, a pixel a block. */
function shadeOf(raster: { w: number; h: number; cells: readonly unknown[]; offset: { x: number; y: number } }, piece: CanvasPiece): NonNullable<PressedLook['shade']> {
  const bytes = new Uint8Array(raster.w * raster.h * 4);
  raster.cells.forEach((cell, i) => {
    if (cell) bytes.set(SHADE, 4 * i);
  });
  return { bytes, at: { x: piece.x + raster.offset.x, y: piece.y + raster.offset.y, w: raster.w, h: raster.h } };
}
