/**
 * One place (docs/ui/design_world_engine.md §4.1): from its render nodes to what
 * can be shown at once: the still picture, the text in its ink, the controls a
 * finger can reach, where she stands, and the pressed picture of every control,
 * made ahead (§4.5). It keeps all of that for as long as the app runs.
 */
import type { SkPicture } from '@shopify/react-native-skia';

import { blockPt, blockPx, columnBlocks, minHitBlocks } from '../blocks/grid';
import { frameInks } from '../blocks/centreLight';
import type { Art, ShaderPack, StylePack } from '../blocks/types';
import type { RenderNode } from '../protocol';
import type { CanvasPiece, TextFrame } from '../render/blocks/BlockCanvas';
import { follows, motionLinks } from '../render/blocks/follow';
import { isBlockControl, layoutPage, skinFor, type PageBox, type Size } from '../render/blocks/pageLayout';
import { sceneFor } from '../render/blocks/pageScene';
import { labelBlocks, pageLabel, type Label } from '../render/blocks/pageText';
import type { LabelProbe, Measurer } from '../view/measure';
import { breathe, changedArea, makePainter, readCells, type Drawn, type Page, type Painter, type Rect } from './painter';
import { kept, lump, note, sameJson } from './products';

export interface Control extends Rect {
  id: string;
  /** Later wins among equal rank. */
  rank: number;
  /** Ours to darken and to sink; a tap area's look is hers. */
  ours: boolean;
  /** Answers at contact and not when the finger lifts: a thing that is struck. */
  struck: boolean;
  /** Where a `tap` counts its blocks from. */
  origin: { x: number; y: number };
}
export interface Words extends TextFrame {
  ink: string;
  /** Controls whose press moves it. */
  movedBy: string[];
}
/** What a press shows: the part of the page that differs, and a shade in the control's own shape. */
export interface PressedLook {
  picture: SkPicture | null;
  area: Rect;
  shade: { bytes: Uint8Array; at: Rect } | null;
  offset: { x: number; y: number };
}
type KeptLook = PressedLook & { stamp: string };
export interface Shown {
  /** Blocks. */
  w: number;
  h: number;
  B: number;
  /** Physical pixels a block, so the still image lies on the screen's own grid. */
  px: number;
  picture: SkPicture;
  words: Words[];
  controls: Control[];
  nodes: ReadonlyMap<string, RenderNode>;
  boxes: PageBox[];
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
}
/** Rows of blocks: the screen's height, and what the shell covers above and below. */
export interface Surroundings { hour: number; saving: boolean; rows: number; chromeTop: number; chromeBottom: number }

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

/** A piece without its art, which its hash stands for. */
const pieceKey = (p: CanvasPiece) => JSON.stringify([p.id, p.hash, p.x, p.y, p.size, p.depth, p.light, p.clip, p.variant?.value, [...(p.variant?.states ?? [])]]);
const samePieces = (a: CanvasPiece[], b: CanvasPiece[]) => a.length === b.length && a.every((p, i) => pieceKey(p) === pieceKey(b[i]));

const SHADE = [70, 25, 35, 26] as const;
/** A thing under a finger sinks where the sheet has a pressed state; without one it only darkens. */
const NO_OFFSET = { x: 0, y: 0 };

export class Place {
  shown: Shown | null = null;
  /** Counts every change of what is shown, looks included. */
  version = 0;
  /** By control; a control without one only darkens. */
  readonly looks = new Map<string, KeptLook>();
  /** Off, no pressed picture is made ahead: each part can be measured without the others (§7.3). */
  pressedAhead = true;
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
  private around: Surroundings | null = null;
  private painter: Painter | null = null;
  private painterFor = '';
  private laid: { key: string; nodes: Source['nodes']; out: Laid } | null = null;
  private readonly nodes = kept(sameJsonMap);
  private readonly pieces = kept(samePieces);

  constructor(readonly id: string, private pack: StylePack, private shader: ShaderPack,
    private measurer: () => Promise<Measurer>, private struck: (node: string) => boolean = () => false,
    private fault: (e: unknown) => void = () => undefined) {}

  /** What its pictures take on the graphics side, pressed ones included. */
  imageBytes(): number {
    if (!this.shown) return 0;
    const { w, h, px } = this.shown;
    const cells = [...this.looks.values()].reduce((sum, look) => sum + (look.picture ? look.area.w * look.area.h : 0), w * h);
    return cells * px * px * 4;
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private tell() {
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
    } else if (this.idle && this.lit !== now.hour) this.begin(true);
  }
  /** Makes everything of the tree on show once more, as if nothing were kept: preparing, for the engine's test. */
  async again(): Promise<void> {
    if (!this.source || !this.around) return;
    this.painter = this.drawn = this.laid = null;
    this.looks.clear();
    await this.start(false);
    await this.behind;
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
    const { root, nodes, art } = this.source!;
    const { saving, rows, chromeTop, chromeBottom } = this.around!;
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
    const layoutKey = JSON.stringify([column, minHit, chromeTop, ctx.fontScale, ctx.language, ctx.rtl, ctx.zoom]);
    const again = this.laid?.nodes === nodes && this.laid.key === layoutKey;
    const start = performance.now();
    const out = again ? this.laid!.out : await layOut(measurer, this.pack, this.source!, column, minHit, chromeTop, B, stopped);
    note('layout', !again, performance.now() - start);
    if (!out || stopped()) return false;
    this.laid = { key: layoutKey, nodes, out };

    const { boxes, labels } = out;
    const { links } = motionLinks(root, nodes);
    const h = Math.max(rows, boxes[0].h + chromeBottom), w = boxes[0].w;
    const sceneWith = (pressed?: string) => lump('scene', () =>
      sceneFor(boxes, nodes, this.pack, art, (n) => labels.get(n.id), pressed, undefined, h, w, false, links));
    const scene = sceneWith();
    // She is drawn once for the whole home (§5.6), so her place in the picture stays empty.
    const page: Page = { pieces: this.pieces(withoutHer(scene.pieces)), w, h, hour, saving };
    if (!this.drawn) await painter.warm(page, stopped);
    else if (relight) await breathe();
    if (stopped()) return false;
    const drawn = lump('picture', () => painter.draw(page));
    painter.keep([this.drawn?.scene, drawn.scene]);
    if (relight) await breathe();
    if (stopped()) return false;

    const sky = painter.sky(hour);
    const shown = lump('words', (): Shown => {
      const controls = controlsOf(boxes, nodes, scene.pieces, minHit, this.struck, (p) => painter.raster(p, saving));
      const words = scene.texts.map((t): Words => {
        const colour = this.pack.text[t.colour] ?? this.pack.text[this.pack.page.text];
        const ink = frameInks(colour, undefined, t.lit, t.x + t.w / 2, t.y + t.h / 2, drawn.scene ? [drawn.scene] : [], this.shader, sky).fill[0];
        return { ...t, ink, movedBy: controls.filter((c) => c.ours && (c.id === t.node || follows(t.node, c.id, links))).map((c) => c.id) };
      });
      const me = boxes.find((b) => nodes.get(b.id)?.type === 'me');
      return { w, h, B, px, picture: drawn.picture, words, controls, nodes, boxes, her: me ? { x: me.x, y: me.y, w: me.w, h: me.h } : null, sky };
    });
    const looks = (have: ReadonlyMap<string, unknown>, each: (id: string, look: KeptLook) => void) =>
      this.pressed(shown, drawn, page, sceneWith, scene.pieces, have, stopped, each);
    const publish = () => {
      this.drawn = drawn;
      this.shown = shown;
      this.lit = hour;
      painter.keep([drawn.scene]);
      this.tell();
    };
    if (relight) {
      const fresh = new Map<string, KeptLook>();
      if (this.pressedAhead && !(await looks(fresh, (id, look) => fresh.set(id, look)))) return false;
      this.looks.clear();
      fresh.forEach((look, id) => this.looks.set(id, look));
      publish();
      this.behind = this.finish(null, stopped);
      return true;
    }
    // A look whose surroundings are no longer what it was made from is wrong; the control only darkens until the new one is there.
    for (const [id, look] of this.looks) {
      const control = shown.controls.find((c) => c.id === id);
      if (!control || look.stamp !== stampOf(drawn, look.area, control)) this.looks.delete(id);
    }
    publish();
    this.behind = this.finish(() => looks(this.looks, (id, look) => {
      this.looks.set(id, look);
      this.tell();
    }), stopped);
    return true;
  }

  /** What comes after a picture is on show: its pressed looks, then the light, if that moved on meanwhile. */
  private async finish(looks: (() => Promise<boolean>) | null, stopped: () => boolean) {
    try {
      if (looks && this.pressedAhead) await looks();
    } catch (e) {
      this.fault(e);
    }
    if (stopped()) return;
    this.idle = true;
    if (this.lit !== this.around!.hour) this.begin(true);
  }

  /** The pressed look of each control that has none, one at a time. False when something newer is wanted. */
  private async pressed(shown: Shown, drawn: Drawn, page: Page, sceneWith: (pressed: string) => ReturnType<typeof sceneFor>, pieces: CanvasPiece[],
    have: ReadonlyMap<string, unknown>, stopped: () => boolean, each: (id: string, look: KeptLook) => void): Promise<boolean> {
    const painter = this.painter!, { B } = shown;
    let resting: Uint8Array | null | undefined;
    for (const control of shown.controls.filter((c) => (c.ours || c.struck) && !have.has(c.id))) {
      await breathe();
      if (stopped()) return false;
      const scene = sceneWith(control.id);
      const piece = pieces.find((p) => p.id === control.id);
      const offset = piece?.art.states?.pressed?.offset ?? NO_OFFSET;
      let picture: SkPicture | null = null, area: Rect = { x: control.x, y: control.y, w: control.w, h: control.h };
      if (offset.x || offset.y || piece?.art.states?.pressed?.sheets) {
        resting ??= lump('read', () => readCells(drawn.picture, page.w, page.h, B));
        await breathe();
        if (stopped()) return false;
        const other = lump('pressed', () => painter.also({ ...page, pieces: withoutHer(scene.pieces) }));
        await breathe();
        if (stopped()) return false;
        const cells = resting && lump('read', () => readCells(other.picture, page.w, page.h, B));
        const differs = resting && cells && lump('read', () => changedArea(resting!, cells, page.w, page.h));
        if (differs) {
          picture = other.picture;
          area = differs;
        }
      }
      const shade = piece && control.ours ? shadeOf(painter.raster(piece, page.saving), piece) : null;
      each(control.id, { picture, area, shade, offset: picture ? offset : NO_OFFSET, stamp: stampOf(drawn, area, control) });
      painter.keep([this.drawn?.scene, drawn.scene]);
    }
    return true;
  }
}

function sameJsonMap(a: Source['nodes'], b: Source['nodes']) {
  return a.size === b.size && [...a].every(([id, node]) => b.has(id) && sameJson(node, b.get(id)));
}
const withoutHer = (pieces: CanvasPiece[]) => pieces.filter((p) => p.kind !== 'me');
const stampOf = (drawn: Drawn, area: Rect, control: Control) => JSON.stringify([control.x, control.y, control.w, control.h, drawn.stamp(area)]);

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
function controlsOf(boxes: PageBox[], nodes: ReadonlyMap<string, RenderNode>, pieces: CanvasPiece[], minHit: number, struck: (id: string) => boolean,
  raster: (p: CanvasPiece) => { w: number; h: number; offset: { x: number; y: number } }): Control[] {
  const out: Control[] = [];
  for (const box of boxes) {
    const node = nodes.get(box.id)!;
    const ours = isBlockControl(node.type);
    if (node.props.disabled || (!ours && !(node.type === 'tap-area' && node.events?.includes('tap')))) continue;
    const piece = pieces.find((p) => p.id === box.id);
    const r = piece ? raster(piece) : { w: box.w, h: box.h, offset: { x: 0, y: 0 } };
    const x = box.x + r.offset.x, y = box.y + r.offset.y;
    const slop = ours ? Math.max(0, Math.ceil((minHit - Math.min(r.w, r.h)) / 2)) : 0;
    out.push({ id: box.id, x: x - slop, y: y - slop, w: r.w + 2 * slop, h: r.h + 2 * slop, rank: 1, ours, struck: struck(box.id), origin: { x, y } });
  }
  return out;
}

/** The control's own shape in one see-through dark colour, a pixel a block. */
function shadeOf(raster: { w: number; h: number; cells: readonly unknown[]; offset: { x: number; y: number } }, piece: CanvasPiece): PressedLook['shade'] {
  const bytes = new Uint8Array(raster.w * raster.h * 4);
  raster.cells.forEach((cell, i) => {
    if (cell) bytes.set(SHADE, 4 * i);
  });
  return { bytes, at: { x: piece.x + raster.offset.x, y: piece.y + raster.offset.y, w: raster.w, h: raster.h } };
}
