/**
 * Sheet builders for official content and development scenes: sheets from a
 * paint function, filled rectangles, tiling backgrounds and ellipses. Shared
 * by the review scripts and the block demo; her art arrives as data instead.
 */
import type { Art, BlockRef, Sheet } from './types.ts';

export type Paint = (x: number, y: number) => BlockRef | null;

/** Builds a sheet from a function, assigning legend characters automatically. */
export function sheet(w: number, h: number, f: Paint): Sheet {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const legend: Record<string, BlockRef> = {};
  const back = new Map<BlockRef, string>();
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    for (let x = 0; x < w; x++) {
      const r = f(x, y);
      if (!r) {
        row += '.';
        continue;
      }
      let c = back.get(r);
      if (!c) {
        c = chars[back.size];
        back.set(r, c);
        legend[c] = r;
      }
      row += c;
    }
    rows.push(row);
  }
  return { w, h, legend, rows };
}
export const art = (...base: Sheet[]): Art => ({ grain: 'block', base });
export const rect = (w: number, h: number, ref: BlockRef) => sheet(w, h, () => ref);
/** A background that tiles: no outline at its edges. */
export const tile = (w: number, h: number, ref: BlockRef): Sheet => ({ ...rect(w, h, ref), stretch: { kind: 'repeat', x: [0, w], y: [0, h] } });
export const ellipse = (w: number, h: number, ref: BlockRef): Sheet =>
  sheet(w, h, (x, y) => (((x + 0.5 - w / 2) / (w / 2)) ** 2 + ((y + 0.5 - h / 2) / (h / 2)) ** 2 <= 1 ? ref : null));
export const art1 = (s: Sheet) => art(s);
