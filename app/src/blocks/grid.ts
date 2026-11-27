/**
 * Grid geometry (docs/ui/design_block_world.md §4.1). Every system reaches
 * the grid through these functions; none hard-codes a block size.
 */

/** The one grid parameter: a block's nominal size in points. */
export const BLOCK_PT = 3;
/** Official icon art only, in the platform bands. */
export const HALF_PT = BLOCK_PT / 2;

/** Densities supported and checked. */
export const DENSITIES = [1, 1.5, 1.75, 2, 2.625, 2.75, 3, 3.5, 4] as const;
/** The narrowest content column the checker renders at, in points. */
export const NARROW_COLUMN_PT = 320;
/** The minimum hit box per axis, in points. */
export const MIN_HIT_PT = 44;

/** Physical pixels per block at pixel ratio r. */
export function blockPx(r: number): number {
  return Math.max(1, Math.floor(BLOCK_PT * r + 1e-9));
}

/** Physical pixels per half block at pixel ratio r. */
export function halfPx(r: number): number {
  return Math.max(1, Math.floor(HALF_PT * r + 1e-9));
}

/** A block's width in points at pixel ratio r (never more than BLOCK_PT). */
export function blockPt(r: number): number {
  return blockPx(r) / r;
}

/** A half-grain cell's width in points, snapped to whole physical pixels. */
export function halfPt(r: number): number {
  return halfPx(r) / r;
}

/** Blocks a column holds, and the leftover pixels on each side. */
export function columnBlocks(widthPt: number, r: number): { blocks: number; inset: number } {
  const px = Math.floor(widthPt * r + 1e-9);
  const b = blockPx(r);
  const blocks = Math.floor(px / b);
  return { blocks, inset: (px - blocks * b) / 2 };
}

/** The minimum block count over the supported densities at the narrowest column. */
export function narrowestColumn(densities: readonly number[] = DENSITIES, widthPt = NARROW_COLUMN_PT): number {
  return Math.min(...densities.map(r => columnBlocks(widthPt, r).blocks));
}

/** A control's minimum hit box in blocks per axis: always at least MIN_HIT_PT. */
export function minHitBlocks(r: number): number {
  return Math.ceil((MIN_HIT_PT * r) / blockPx(r) - 1e-9);
}

/** Snaps a point offset to the physical pixel grid, so blocks never straddle a pixel. */
export function alignPt(pt: number, r: number): number {
  return Math.round(pt * r) / r;
}
