/**
 * Transitions (docs/ui/design_block_world.md §5.10): what changed between
 * the tree on screen and the next one, by node id and art hash. Every source
 * of change (hers, arrange mode, undo, redo, restore) is compared alike.
 */

/** A placed piece as the renderer sees it: a node with art at a cell, in blocks. */
export interface PieceBox {
  id: string;
  /** The art's content hash (§4.9). */
  art: string;
  x: number;
  y: number;
  layoutX?: number;
  layoutY?: number;
  w: number;
  h: number;
}

export type Change =
  | { kind: 'add'; id: string; to: PieceBox }
  | { kind: 'remove'; id: string; from: PieceBox }
  | { kind: 'move'; id: string; from: PieceBox; to: PieceBox }
  | { kind: 'redraw'; id: string; from: PieceBox; to: PieceBox };

/**
 * Changes from `prev` to `next`, in `next` order, then removals in `prev`
 * order. A piece that both moves and is redrawn counts as a move.
 */
export function diffPieces(prev: readonly PieceBox[], next: readonly PieceBox[]): Change[] {
  const before = new Map(prev.map(p => [p.id, p]));
  const after = new Set(next.map(p => p.id));
  const out: Change[] = [];
  for (const to of next) {
    const from = before.get(to.id);
    if (!from) out.push({ kind: 'add', id: to.id, to });
    else if ((from.layoutX ?? from.x) !== (to.layoutX ?? to.x) || (from.layoutY ?? from.y) !== (to.layoutY ?? to.y))
      out.push({ kind: 'move', id: to.id, from, to });
    else if (from.art !== to.art || from.w !== to.w || from.h !== to.h) out.push({ kind: 'redraw', id: to.id, from, to });
  }
  for (const from of prev) if (!after.has(from.id)) out.push({ kind: 'remove', id: from.id, from });
  return out;
}

/** Transition timings in ms; all within the 400 ms limit. */
export const TIMING = { pop: 280, squash: 140, hop: 320, fade: 180 } as const;

/** A small overshoot for popping in: 0 → 1.12 → 1. */
export function popScale(p: number): number {
  'worklet';
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const s = 1.70158 * 1.2;
  const q = p - 1;
  return 1 + q * q * ((s + 1) * q + s);
}

/** A squash before a removal: wider and lower, then gone. */
export function squash(p: number): { sx: number; sy: number } {
  'worklet';
  const c = Math.min(1, Math.max(0, p));
  return { sx: 1 + 0.25 * c, sy: 1 - 0.45 * c };
}

/** A hop along a short arc: the offset from the start, in blocks, at progress p. */
export function hop(p: number, dx: number, dy: number): { x: number; y: number } {
  'worklet';
  const c = Math.min(1, Math.max(0, p));
  const e = c < 0.5 ? 2 * c * c : 1 - (-2 * c + 2) ** 2 / 2;
  const lift = Math.min(8, 2 + Math.hypot(dx, dy) / 6);
  return { x: dx * e, y: dy * e - 4 * lift * c * (1 - c) };
}
