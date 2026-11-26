/**
 * Hit testing and text reveal (docs/ui/design_block_world.md §4.8, §5.5).
 * Pure: the canvas passes its pieces in tree order and a point in page
 * blocks; these functions say what the point hits and which text a long
 * press may reveal.
 */
import { contrast, MIN_CONTRAST } from './colour.ts';
import type { Raster } from './stageA.ts';
import type { RGB, StylePack } from './types.ts';

export type PieceKind = 'art' | 'control' | 'tap-area' | 'me';

export interface HitPiece {
  id: string;
  kind: PieceKind;
  /** An extra layer delegates unpainted cells to the same node's skin. */
  paintOnly?: boolean;
  /** Bounds of an explicitly skinned text frame for arrange-mode pickup. */
  frameGrip?: { w: number; h: number };
  raster: Raster;
  clip?: { x: number; y: number; w: number; h: number };
  /** The art's origin on the page, in blocks; the raster's offset is added. */
  x: number;
  y: number;
}

export interface TextBox {
  photo?: boolean;
  clip?: HitPiece['clip'];
  /** The node the frame belongs to: pressing its art reveals the frame. */
  node: string;
  /** The frame's box in page blocks. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Index of the frame's node in tree order, among the pieces; art drawn later covers it. */
  order: number;
  /** The text colour she chose. */
  colour: RGB;
}

/** Whether a piece has a block at the page cell (bx, by). */
export function covers(p: HitPiece, bx: number, by: number): boolean {
  const cx = bx - (p.x + p.raster.offset.x);
  const cy = by - (p.y + p.raster.offset.y);
  if (cx < 0 || cy < 0 || cx >= p.raster.w || cy >= p.raster.h) return false;
  return p.raster.cells[cy * p.raster.w + cx] !== null;
}

const RANK: Record<PieceKind, number> = { me: 2, control: 1, 'tap-area': 1, art: 0 };

/**
 * What a tap at (bx, by) reaches: `me` first, then controls and tap areas,
 * topmost first. Art passes taps through, so it is never returned. Controls
 * also take taps anywhere in their minimum hit box (`slop` blocks around).
 */
export function hitAt(pieces: readonly HitPiece[], bx: number, by: number, slop: Record<string, number> = {}): HitPiece | null {
  let best: HitPiece | null = null;
  for (const p of pieces) {
    if (p.kind === 'art' || (p.paintOnly && !covers(p, bx, by))) continue;
    if (p.clip && (bx < p.clip.x || by < p.clip.y || bx >= p.clip.x + p.clip.w || by >= p.clip.y + p.clip.h)) continue;
    const s = slop[p.id] ?? 0;
    const ox = p.x + p.raster.offset.x;
    const oy = p.y + p.raster.offset.y;
    const inBox = bx >= ox - s && by >= oy - s && bx < ox + p.raster.w + s && by < oy + p.raster.h + s;
    if (!inBox) continue;
    // later wins among equal rank: tree order is stacking order
    if (!best || RANK[p.kind] >= RANK[best.kind]) best = p;
  }
  return best;
}

/** The block coordinates of a point inside a tap area's art, for its `tap` event. */
export function localBlock(p: HitPiece, bx: number, by: number): { x: number; y: number; sheet?: number; block?: string } {
  const x = bx - (p.x + p.raster.offset.x);
  const y = by - (p.y + p.raster.offset.y);
  const c = x >= 0 && y >= 0 && x < p.raster.w && y < p.raster.h ? p.raster.cells[y * p.raster.w + x] : null;
  return c ? { x, y, sheet: c.sheet, block: c.ref } : { x, y };
}

/** Page cells where later art must paint over native text, including its reveal. */
export function coverCells(box: TextBox, pieces: readonly HitPiece[], w: number, h: number): number[] {
  const cells: number[] = [];
  const later = pieces.slice(box.order + 1).filter(p => {
    const left = p.x + p.raster.offset.x;
    const top = p.y + p.raster.offset.y;
    return left < box.x + box.w && top < box.y + box.h && left + p.raster.w > box.x && top + p.raster.h > box.y;
  });
  if (!later.length) return cells;
  for (let y = Math.max(0, box.y); y < Math.min(h, box.y + box.h); y++)
    for (let x = Math.max(0, box.x); x < Math.min(w, box.x + box.w); x++)
      if (later.some(p => covers(p, x, y))) cells.push(y * w + x);
  return cells;
}

/**
 * The frames a long press at (bx, by) selects: frames whose box
 * holds the point, and frames of the node whose art is under the
 * finger (the topmost piece there).
 */
export function revealAt(texts: readonly TextBox[], pieces: readonly HitPiece[], bx: number, by: number): TextBox[] {
  let top: HitPiece | null = null;
  for (const p of pieces) if (covers(p, bx, by)) top = p;
  return texts.filter(t => {
    if (t.photo) return false;
    if (t.clip && (bx < t.clip.x || by < t.clip.y || bx >= t.clip.x + t.clip.w || by >= t.clip.y + t.clip.h)) return false;
    const inBox = bx >= t.x && by >= t.y && bx < t.x + t.w && by < t.y + t.h;
    return inBox || top?.id === t.node;
  });
}

export interface RevealLook {
  /** The pack text colour for the outline and glow. */
  outline: RGB;
  /** Set when outline and glow still fall below 4.5:1 against what lies beneath. */
  plate?: RGB;
}

/**
 * The reveal's look: the pack text colour with the highest contrast against
 * the worst colour beneath, plus the pack's plate when even that falls short.
 */
export function revealLook(pack: StylePack, beneath: readonly RGB[]): RevealLook {
  const sampler = revealSampler(pack);
  sampler.add(beneath);
  return sampler.look();
}

/** Combine bounded samples without retaining every distinct colour in a page. */
export function revealSampler(pack: StylePack) {
  const inks = Object.values(pack.text);
  const worst = inks.map(() => 21);
  return {
    add(colours: Iterable<RGB>) {
      for (const b of colours) {
        inks.forEach((ink, i) => {
          if (worst[i] >= MIN_CONTRAST.small) worst[i] = Math.min(worst[i], contrast(ink, b));
        });
      }
    },
    look(): RevealLook {
      const best = Math.max(...worst);
      return best >= MIN_CONTRAST.small ? { outline: inks[worst.indexOf(best)] } : plateLook(pack);
    },
  };
}

export function plateLook(pack: StylePack): RevealLook {
  const plate = pack.reveal.plate;
  const onPlate = Object.values(pack.text).reduce((a, c) => (contrast(c, plate) > contrast(a, plate) ? c : a));
  return { outline: onPlate, plate };
}
