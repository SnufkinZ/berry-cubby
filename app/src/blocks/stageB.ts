/**
 * Stage B: placed rasters → page scene (docs/ui/design_block_world.md §4.5,
 * §5.1, §5.9 layer 2). Composites in tree order into a height map, then, in
 * order: contact where pieces rest (with each surface's extra shade),
 * reflection, glass and mist cover, and emitted light answered by each
 * surface, with emitters drawn lighter. Every result is one colour per
 * block, computed only from pack data.
 */
import { resolveRef } from './catalog.ts';
import { format, mix, parse } from './colour.ts';
import type { Raster } from './stageA.ts';
import type { BlockRef, PackColour, RGB, StylePack, Surface } from './types.ts';
import type { LightSpec } from './lightSpec.ts';
import { coneFactor, FALLBACK_LIGHT, lightFalloff, lightOrigin, resolveLight } from './lightSpec.ts';

export interface Placed {
  raster: Raster;
  pageBackdrop?: true;
  /** How its emitting blocks light the page (§5.9.5); without it, each block's own radius. */
  light?: LightSpec;
  /** The art's origin on the page, in blocks; the raster's state offset is added. */
  x: number;
  y: number;
}

export interface Scene {
  w: number;
  h: number;
  colour: (RGB | null)[];
  /** The topmost block per cell, for taps and the checker. */
  ref: (BlockRef | null)[];
  height: number[];
  /** Contact shades per cell, for the checker. */
  contact: number[];
}

export interface SceneClock {
  /** The ripple step; alternate mirrored rows shift one block left or right with it. */
  ripple?: number;
  /** Flat exterior behind an otherwise empty glass or mist cell. */
  defaultSky?: RGB;
}

/** Contact reaches the block just below a support: also how far a change invalidates stage B (§5.1). */
export const CONTACT_REACH = 1;

/** The light strength at distance d from an emitter of radius r, in `levels` quantized steps. */
export function lightStrength(d: number, radius: number, levels: number): number {
  if (d > radius) return 0;
  return Math.ceil((1 - d / (radius + 1)) * levels - 1e-9) / levels;
}

function packColour(pack: StylePack, ref: BlockRef): PackColour | undefined {
  const r = resolveRef(ref);
  return r ? pack.materials[r.type.id]?.colours[r.colour] : undefined;
}

function cover(pack: StylePack, ref: BlockRef, opacity: 'glass' | 'mist'): number {
  const r = resolveRef(ref);
  if (!r) return pack.glass[opacity];
  const m = pack.materials[r.type.id];
  return m?.colours[r.colour]?.cover ?? m?.cover ?? pack.glass[opacity];
}

export function composite(
  placed: readonly Placed[],
  w: number,
  h: number,
  pack: StylePack,
  clock: SceneClock = {},
): Scene {
  const n = w * h;
  const colour: (RGB | null)[] = new Array(n).fill(null);
  const ref: (BlockRef | null)[] = new Array(n).fill(null);
  const height: number[] = new Array(n).fill(0);
  const opacity: ('solid' | 'glass' | 'mist')[] = new Array(n).fill('solid');
  const light: number[] = new Array(n).fill(0);
  const tone: number[] = new Array(n).fill(2);
  const surface: Surface[] = new Array(n).fill('matte');
  const reflect: boolean[] = new Array(n).fill(false);
  const under: (RGB | null)[] = new Array(n).fill(null);
  const underRef: (BlockRef | null)[] = new Array(n).fill(null);
  const opaque: boolean[] = new Array(n).fill(false);
  /** The placed piece whose block is on top, by its index; -1 where empty. */
  const owner: number[] = new Array(n).fill(-1);

  for (const [k, p] of placed.entries()) {
    const r = p.raster;
    const ox = p.x + r.offset.x;
    const oy = p.y + r.offset.y;
    for (let cy = Math.max(0, -oy); cy < Math.min(r.h, h - oy); cy++)
      for (let cx = Math.max(0, -ox); cx < Math.min(r.w, w - ox); cx++) {
        const c = r.cells[cy * r.w + cx];
        const x = ox + cx;
        const y = oy + cy;
        if (!c) continue;
        const i = y * w + x;
        const before = colour[i];
        height[i] += c.height;
        if (c.opacity !== 'solid') {
          const solidBelow = opacity[i] === 'solid';
          // Glass over glass or water shows what is composited beneath so far,
          // so a tank's glass shows its water, not the wall behind both.
          const seen =
            before === null || solidBelow || opaque[i] || under[i] === null
              ? before
              : mix(under[i]!, before, cover(pack, ref[i]!, opacity[i] as 'glass' | 'mist'));
          const backdrop = before === null || placed[owner[i]]?.pageBackdrop;
          under[i] = c.beneath?.colour ?? (clock.defaultSky && !c.reflect && backdrop ? clock.defaultSky : seen);
          underRef[i] = c.beneath?.ref ?? (solidBelow ? ref[i] : underRef[i]);
        } else {
          under[i] = null;
          underRef[i] = null;
        }
        opaque[i] = !!c.opaque;
        owner[i] = k;
        colour[i] = c.colour;
        ref[i] = c.ref;
        opacity[i] = c.opacity;
        light[i] = c.light;
        tone[i] = c.tone;
        surface[i] = c.surface;
        reflect[i] = c.reflect;
      }
  }

  // 1. Contact: a piece darkens the block just below each block it rests on, where
  // that block belongs to a piece earlier in tree order. Height alone casts nothing.
  const surfaces = pack.light.surfaces;
  const contact: number[] = new Array(n).fill(0);
  for (const [k, p] of placed.entries()) {
    const r = p.raster;
    const ox = p.x + r.offset.x;
    const oy = p.y + r.offset.y;
    for (const s of r.support) {
      const x = ox + (s % r.w);
      const y = oy + Math.floor(s / r.w) + 1;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const j = y * w + x;
      if (owner[j] < 0 || owner[j] >= k) continue;
      contact[j] = Math.max(contact[j], pack.contact + surfaces[surface[j]].shade);
    }
  }
  /** The colour at tone t, less any contact, from the block's own ramp. */
  const own = (i: number, t: number): RGB => {
    const pc = packColour(pack, ref[i]!);
    return pc ? pc.ramp[Math.max(0, Math.min(pc.ramp.length - 1, t - contact[i]))] : colour[i]!;
  };

  const out: (RGB | null)[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const c = colour[i];
    if (c === null) continue;
    const top = contact[i] ? own(i, tone[i]) : c;
    // 3. Glass and mist cover what lies beneath (computed here; reflection mixes over it).
    if (opacity[i] !== 'solid' && under[i] !== null && !opaque[i]) {
      out[i] = mix(under[i]!, top, cover(pack, ref[i]!, opacity[i] as 'glass' | 'mist'));
    } else {
      out[i] = top;
    }
  }

  // 2. Reflection: a reflecting cluster mirrors the composited cells above its top surface.
  // Its highlights (waterline, foam, glints) stay on top, and it never mirrors the
  // material it lies on at its surface (a puddle on planks, a tank against its wall).
  const ripple = clock.ripple ?? 0;
  const mirrored = out.slice();
  const material = (r: BlockRef | null) => (r ? r.slice(0, r.indexOf(':')) : null);
  const standing = (j: number) => material(opacity[j] === 'solid' ? ref[j] : underRef[j]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!reflect[i] || out[i] === null || tone[i] > 2) continue;
      let k = 0;
      while (y - k - 1 >= 0 && reflect[(y - k - 1) * w + x]) k++;
      const sy = y - 2 * k - 1;
      if (sy < 0) continue;
      const sx = Math.max(0, Math.min(w - 1, x + (k % 2 ? (ripple % 2 ? -1 : 1) : 0)));
      const j = sy * w + sx;
      if (out[j] === null || reflect[j]) continue;
      const lies = underRef[(y - k) * w + x]; // judged at the surface, for the whole column
      if (lies && standing(j) === material(lies)) continue;
      mirrored[i] = mix(out[j]!, out[i]!, Math.min(1, pack.reflect.mix + pack.reflect.fade * k));
    }

  // 4. Emitted light, answered by each receiving surface.
  const levels = pack.light.levels;
  const lit = new Array<number>(n).fill(0);
  const tint: (RGB | null)[] = new Array(n).fill(null);
  const light1 = (j: number, s: number, emit: RGB) => {
    if (s > lit[j]) {
      lit[j] = s;
      tint[j] = emit;
    }
  };
  // Blocks of a piece she gave no light shape each light around themselves, as before.
  for (let i = 0; i < n; i++) {
    if (!light[i] || !ref[i] || placed[owner[i]]?.light) continue;
    const emit = packColour(pack, ref[i]!)?.base;
    if (!emit) continue;
    const radius = light[i];
    const ex = i % w;
    const ey = (i - ex) / w;
    for (let y = Math.max(0, ey - radius); y <= Math.min(h - 1, ey + radius); y++)
      for (let x = Math.max(0, ex - radius); x <= Math.min(w - 1, ex + radius); x++) {
        const j = y * w + x;
        if (j === i || mirrored[j] === null || light[j]) continue;
        light1(j, lightStrength(Math.hypot(x - ex, y - ey), radius, levels), emit);
      }
  }
  // A piece she shaped is one light, as in the shader (§5.9.5): a point or spot from
  // its emitting cells' centre, an area from their box, in the colour of its blocks.
  // Both come from the whole raster, so every tile of the page agrees.
  for (const p of placed) {
    if (!p.light) continue;
    const r = p.raster;
    const ox = p.x + r.offset.x, oy = p.y + r.offset.y;
    let sx = 0, sy = 0, count = 0, radius = 0;
    const sum = [0, 0, 0];
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    r.cells.forEach((c, k) => {
      const base = c?.light ? packColour(pack, c.ref)?.base : undefined;
      if (!c || !base) return;
      const cx = ox + (k % r.w), cy = oy + Math.floor(k / r.w);
      sx += cx; sy += cy; count++;
      box.x0 = Math.min(box.x0, cx); box.y0 = Math.min(box.y0, cy);
      box.x1 = Math.max(box.x1, cx); box.y1 = Math.max(box.y1, cy);
      radius = Math.max(radius, c.light);
      parse(base).forEach((v, i) => (sum[i] += v));
    });
    if (!count) continue;
    const shaped = resolveLight(p.light, radius, FALLBACK_LIGHT);
    const source = { shape: shaped.shape, x: sx / count, y: sy / count, box };
    const emit = format(sum.map(v => Math.round(v / count)) as [number, number, number]);
    const reach = Math.ceil(shaped.reach);
    for (let y = Math.max(0, Math.floor(box.y0) - reach); y <= Math.min(h - 1, Math.ceil(box.y1) + reach); y++)
      for (let x = Math.max(0, Math.floor(box.x0) - reach); x <= Math.min(w - 1, Math.ceil(box.x1) + reach); x++) {
        const j = y * w + x;
        if (mirrored[j] === null || light[j]) continue;
        const o = lightOrigin(x, y, source);
        const f = shaped.strength * lightFalloff(Math.hypot(x - o.x, y - o.y), shaped) * coneFactor(x - source.x, y - source.y, shaped);
        if (f > 0) light1(j, Math.ceil(Math.min(1, f) * levels - 1e-9) / levels, emit);
      }
  }
  for (let i = 0; i < n; i++) {
    const s = lit[i];
    if (!s) continue;
    const resp = surfaces[surface[i]];
    let c = mirrored[i]!;
    const steps = Math.round(resp.lift * s);
    // A cell showing a reflection keeps it; any other cell lifts its own shade,
    // glass and ice included, and is then seen over what lies beneath as before.
    if (steps > 0 && mirrored[i] === out[i] && packColour(pack, ref[i]!)) {
      const lifted = own(i, tone[i] + steps);
      c =
        opacity[i] !== 'solid' && under[i] !== null && !opaque[i]
          ? mix(under[i]!, lifted, cover(pack, ref[i]!, opacity[i] as 'glass' | 'mist'))
          : lifted;
    }
    mirrored[i] = mix(c, tint[i]!, resp.tint * s);
  }

  // 5. Emitters are drawn lighter, so a light source is the brightest thing in its light.
  if (pack.light.emit > 0)
    for (let i = 0; i < n; i++) {
      if (!light[i] || mirrored[i] === null || !packColour(pack, ref[i]!)) continue;
      const lifted = own(i, tone[i] + pack.light.emit);
      mirrored[i] = opacity[i] !== 'solid' && under[i] !== null && !opaque[i]
        ? mix(under[i]!, lifted, cover(pack, ref[i]!, opacity[i] as 'glass' | 'mist'))
        : lifted;
    }

  return { w, h, colour: mirrored, ref, height, contact };
}
