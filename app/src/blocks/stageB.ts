/**
 * Stage B: placed rasters → page scene (docs/ui/design_block_world.md §4.5,
 * §5.1, §5.9 layer 1). Composites in tree order into a height map, then, in
 * order: shadow (with each surface's extra depth), reflection, glass and
 * mist cover, and emitted light answered by each surface. Every result is
 * one colour per block, computed only from pack data.
 */
import { resolveRef } from './catalog.ts';
import { mix } from './colour.ts';
import { shade } from './gate.ts';
import type { Raster } from './stageA.ts';
import type { BlockRef, PackColour, RGB, StylePack, Surface } from './types.ts';

export interface Placed {
  raster: Raster;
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
  /** Shadow depth step per cell (0–3), for the checker. */
  shadow: number[];
}

export interface SceneClock {
  /** The ripple step; alternate mirrored rows shift one block left or right with it. */
  ripple?: number;
}

/** Shadow reach in blocks: also how far a change invalidates stage B (§5.1). */
export const SHADOW_REACH = 3;

/** The depth step a height difference casts: min(3, ceil(Δ / 2)). */
export function shadowStep(delta: number): number {
  return delta > 0 ? Math.min(SHADOW_REACH, Math.ceil(delta / 2)) : 0;
}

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

  for (const p of placed) {
    const r = p.raster;
    const ox = p.x + r.offset.x;
    const oy = p.y + r.offset.y;
    const base = new Map<number, number>();
    for (let cy = 0; cy < r.h; cy++)
      for (let cx = 0; cx < r.w; cx++) {
        const c = r.cells[cy * r.w + cx];
        const x = ox + cx;
        const y = oy + cy;
        if (!c || x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        if (!base.has(i)) base.set(i, height[i]);
        const before = colour[i];
        height[i] = base.get(i)! + c.height;
        if (c.opacity !== 'solid') {
          const solidBelow = opacity[i] === 'solid';
          // Glass over glass or water shows what is composited beneath so far,
          // so a tank's glass shows its water, not the wall behind both.
          const seen =
            before === null || solidBelow || opaque[i] || under[i] === null
              ? before
              : mix(under[i]!, before, cover(pack, ref[i]!, opacity[i] as 'glass' | 'mist'));
          under[i] = c.beneath?.colour ?? seen;
          underRef[i] = c.beneath?.ref ?? (solidBelow ? ref[i] : underRef[i]);
        } else {
          under[i] = null;
          underRef[i] = null;
        }
        opaque[i] = !!c.opaque;
        colour[i] = c.colour;
        ref[i] = c.ref;
        opacity[i] = c.opacity;
        light[i] = c.light;
        tone[i] = c.tone;
        surface[i] = c.surface;
        reflect[i] = c.reflect;
      }
  }

  // 1. Shadow: the light comes from the top-start, so casters lie up and toward the start.
  const surfaces = pack.light.surfaces;
  const shadow: number[] = new Array(n).fill(0);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (colour[i] === null) continue;
      let depth = 0;
      for (let d = 1; d <= SHADOW_REACH; d++) {
        if (x - d < 0 || y - d < 0) break;
        const step = shadowStep(height[(y - d) * w + (x - d)] - height[i]);
        if (d <= step) depth = Math.max(depth, step - d + 1);
      }
      if (depth > 0) depth = Math.min(SHADOW_REACH, depth + surfaces[surface[i]].shade);
      shadow[i] = depth;
    }

  const out: (RGB | null)[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const c = colour[i];
    if (c === null) continue;
    // 3. Glass and mist cover what lies beneath (computed here; reflection mixes over it).
    if (opacity[i] !== 'solid' && under[i] !== null && !opaque[i]) {
      out[i] = mix(shade(pack, under[i]!, shadow[i]), c, cover(pack, ref[i]!, opacity[i] as 'glass' | 'mist'));
    } else {
      out[i] = shade(pack, c, shadow[i]);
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
  for (let i = 0; i < n; i++) {
    const radius = light[i];
    if (!radius || !ref[i]) continue;
    const emit = packColour(pack, ref[i]!)?.base;
    if (!emit) continue;
    const ex = i % w;
    const ey = (i - ex) / w;
    for (let y = Math.max(0, ey - radius); y <= Math.min(h - 1, ey + radius); y++)
      for (let x = Math.max(0, ex - radius); x <= Math.min(w - 1, ex + radius); x++) {
        const j = y * w + x;
        if (j === i || mirrored[j] === null || light[j]) continue;
        const s = lightStrength(Math.hypot(x - ex, y - ey), radius, levels);
        if (s > lit[j]) {
          lit[j] = s;
          tint[j] = emit;
        }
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
    const pc = steps > 0 && mirrored[i] === out[i] ? packColour(pack, ref[i]!) : undefined;
    if (pc) {
      const lifted = pc.ramp[Math.min(pc.ramp.length - 1, tone[i] + steps)];
      c =
        opacity[i] !== 'solid' && under[i] !== null && !opaque[i]
          ? mix(shade(pack, under[i]!, shadow[i]), lifted, cover(pack, ref[i]!, opacity[i] as 'glass' | 'mist'))
          : shade(pack, lifted, shadow[i]);
    }
    mirrored[i] = mix(c, tint[i]!, resp.tint * s);
  }

  return { w, h, colour: mirrored, ref, height, shadow };
}
