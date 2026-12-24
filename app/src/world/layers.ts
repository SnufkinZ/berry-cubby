/**
 * What of a place is nearer and farther than its wall (docs/ui/design_world_engine.md §4.2): the
 * view behind a window, the wall with everything that is written or pressed, and the things that
 * stand in front of it. They only come apart while the camera moves. Pure; the rooms say nothing
 * about it.
 */
import { art1, tile } from '../blocks/build';
import type { CanvasPiece } from '../render/blocks/BlockCanvas';
import type { Rect } from './painter';

interface Cells { w: number; h: number; cells: readonly ({ ref: string; opacity: string; opaque?: true } | null)[]; offset: { x: number; y: number } }

/** What a cell of the page shows on top. */
export const WALL = 0, NEAR = 1, FAR = 2;

export interface Split {
  /** The pieces that stand in front, by id. */
  near: ReadonlySet<string>;
  far: CanvasPiece[];
  /** Where each far piece lies. */
  views: Rect[];
  /** The glass each is seen through, without its frame, so that nothing of that is in the view. */
  panes: CanvasPiece[];
  /** One of `WALL`, `NEAR` and `FAR` for each cell of the page. */
  top: Uint8Array;
}

const PANE_EDGE = 3;
const meet = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * `fixed`: pieces that hold something, follow something or are the page itself. `kept`: where text
 * and controls are, which stay on the wall together with whatever touches them.
 */
export function split(pieces: readonly CanvasPiece[], w: number, h: number, rasterOf: (p: CanvasPiece) => Cells,
  fixed: (id: string) => boolean, kept: readonly Rect[]): Split {
  const laid = pieces.map((piece) => {
    const r = rasterOf(piece);
    return { piece, r, at: { x: piece.x + r.offset.x, y: piece.y + r.offset.y, w: r.w, h: r.h }, blank: !r.cells.some(Boolean) };
  });
  const views = laid.filter(({ piece, blank }) => piece.depth === 'far' && !piece.pageBackdrop && !blank && !fixed(piece.id));
  const near = new Set<string>();
  // From the front to the back: what something on the wall lies over stays on the wall as well.
  const wall: Rect[] = [];
  for (const { piece, at, blank } of [...laid].reverse()) {
    if (blank || piece.pageBackdrop || views.some((v) => v.piece === piece)) continue;
    const stands = (piece.kind === 'art' || piece.kind === 'tap-area') && !piece.clip && !fixed(piece.node ?? piece.id) &&
      ![...kept, ...wall, ...views.map((v) => v.at)].some((r) => meet(r, at));
    if (stands) near.add(piece.id);
    else wall.push(at);
  }
  const top = new Uint8Array(w * h);
  const panes = new Map<string, CanvasPiece>();
  for (const { piece, r, at } of laid) {
    const kind = near.has(piece.id) ? NEAR : views.some((v) => v.piece === piece) ? FAR : WALL;
    for (let y = Math.max(0, at.y); y < Math.min(h, at.y + at.h); y++)
      for (let x = Math.max(0, at.x); x < Math.min(w, at.x + at.w); x++) {
        const cell = r.cells[(y - at.y) * at.w + x - at.x];
        // One looks through a pane, so the far view stays on top there.
        if (!cell) continue;
        if (kind !== WALL || cell.opacity === 'solid' || cell.opaque) top[y * w + x] = kind;
        else if (top[y * w + x] === FAR) for (const v of views) {
          const id = '/pane/' + v.piece.id;
          if (panes.has(id) || !meet(v.at, { x, y, w: 1, h: 1 })) continue;
          // Larger than the view, so the edge of the glass is not in it either.
          panes.set(id, { id, art: art1(tile(1, 1, cell.ref)), hash: cell.ref, depth: piece.depth,
            x: v.at.x - PANE_EDGE, y: v.at.y - PANE_EDGE, size: { w: v.at.w + 2 * PANE_EDGE, h: v.at.h + 2 * PANE_EDGE } });
        }
      }
  }
  return { near, far: views.map((v) => v.piece), views: views.map((v) => v.at), panes: [...panes.values()], top };
}

/** The smallest rectangle around the cells of one kind. */
export function around(top: Uint8Array, w: number, h: number, kind: number): Rect | null {
  let left = w, up = h, right = -1, down = -1;
  for (let i = 0; i < top.length; i++) {
    if (top[i] !== kind) continue;
    const x = i % w, y = (i - x) / w;
    left = Math.min(left, x);
    right = Math.max(right, x);
    up = Math.min(up, y);
    down = y;
  }
  return right < 0 ? null : { x: left, y: up, w: right - left + 1, h: down - up + 1 };
}

/** The cells of one kind inside a rectangle as a picture, a pixel a cell: white there, nothing elsewhere. */
export function maskOf(top: Uint8Array, w: number, at: Rect, kind: number): { w: number; h: number; bytes: Uint8Array } {
  const bytes = new Uint8Array(at.w * at.h * 4);
  for (let y = 0; y < at.h; y++)
    for (let x = 0; x < at.w; x++) if (top[(at.y + y) * w + at.x + x] === kind) bytes.fill(255, 4 * (y * at.w + x), 4 * (y * at.w + x) + 4);
  return { w: at.w, h: at.h, bytes };
}
