/**
 * Small helpers for scripts that draw block scenes with the block core
 * (render-blocks.ts, render-studies.ts): sheet builders and a PNG writer.
 */
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { WARM_CABIN as PACK } from '../src/blocks/packs/warmCabin.ts';
import { resolveArt, type Variant } from '../src/blocks/stageA.ts';
import type { Placed, Scene } from '../src/blocks/stageB.ts';
import type { Art, BlockRef, Sheet } from '../src/blocks/types.ts';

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
export const place = (a: Art, x: number, y: number, v: Variant = {}): Placed => ({ raster: resolveArt(a, PACK, v), x, y });


/** Writes scenes laid out on a sheet as a PNG, `px` pixels per block. */
export function writePng(path: string, items: { scene: Scene; x: number; y: number }[], W: number, H: number, px: number) {
  const bg = [43, 37, 48];
  const buf = Buffer.alloc((W * px * 3 + 1) * H * px);
  const stride = W * px * 3 + 1;
  for (let y = 0; y < H * px; y++) for (let x = 0; x < W * px; x++) buf.set(bg, y * stride + 1 + x * 3);
  for (const it of items)
    it.scene.colour.forEach((c, i) => {
      if (!c) return;
      const rgb = [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16));
      const bx = it.x + (i % it.scene.w);
      const by = it.y + Math.floor(i / it.scene.w);
      for (let yy = 0; yy < px; yy++)
        for (let xx = 0; xx < px; xx++) buf.set(rgb, (by * px + yy) * stride + 1 + (bx * px + xx) * 3);
    });
  const chunk = (t: string, d: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t, 'latin1'), d]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([head, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W * px, 0);
  ihdr.writeUInt32BE(H * px, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  writeFileSync(path, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(buf)), chunk('IEND', Buffer.alloc(0)),
  ]));
}
