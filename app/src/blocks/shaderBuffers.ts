import { resolveRef } from './catalog.ts';
import { makeSceneBuilder, TILE, type Piece, type Tick } from './playback.ts';
import type { Raster } from './stageA';
import type { DepthPlane, RGB, ShaderPack, StylePack } from './types';
import type { LightSpec } from './lightSpec.ts';
import { blendRgb, hourInterval, windowSkyAt } from './windowLightSky.ts';

type Rect = { x: number; y: number; w: number; h: number };
export type ShaderTile = Rect & {
  buffers: Uint8Array[];
  bottom: number[];
  /** Tile-local cell index to its visible emitting piece. */
  emitterOwners?: Record<number, string>;
};
export type DraggedPiece = { id: string; x: number; y: number };
type LightAnchor = { id: string; localX: number; localY: number };
export type Light = LightAnchor & {
  x: number; y: number; z: number;
  /** The largest `light` radius of its blocks; the spec's reach, if set, takes its place (§5.9.5). */
  radius: number;
  colour: number[];
  /** Her shape for it, unresolved; resolve with the shader pack. */
  spec?: LightSpec;
  /** The box of its emitting cells' centres, in page blocks: where an area light shines from. */
  box: { x0: number; y0: number; x1: number; y1: number };
};

/** Resolve the active frame's emitter slot and centre relative to the desired piece origin. */
export function resolveDraggedLight(anchors: readonly LightAnchor[], target: DraggedPiece | null) {
  'worklet';
  if (!target) return null;
  const index = anchors.findIndex((anchor) => anchor.id === target.id);
  if (index < 0) return null;
  const anchor = anchors[index];
  return { index, x: target.x + anchor.localX, y: target.y + anchor.localY };
}
export type ShaderScene = {
  w: number; h: number; tiles: ShaderTile[]; lights: Light[]; rebuilt: number;
  /** Prepared air, landing and spill channels for small actors and lit glyphs. */
  windowField?: Uint8Array;
};
const plane = (depth?: DepthPlane) => (depth === 'far' ? 0 : depth === 'near' ? 2 : 1);
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const rgb = (hex: RGB) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const materialPacks = new WeakMap<StylePack, StylePack>();

export function materialPack(pack: StylePack): StylePack {
  const cached = materialPacks.get(pack);
  if (cached) return cached;
  const clean = {
    ...pack,
    materials: Object.fromEntries(
      Object.entries(pack.materials).map(([key, m]) => [
        key,
        {
          ...m,
          edges: { ...m.edges, lip: false },
          glare: undefined,
          liquid: m.liquid && { ...m.liquid, glint: undefined },
        },
      ]),
    ),
  };
  materialPacks.set(pack, clean);
  return clean;
}

export function texel(scene: ShaderScene, x: number, y: number) {
  x = Math.max(0, Math.min(scene.w - 1, Math.floor(x)));
  y = Math.max(0, Math.min(scene.h - 1, Math.floor(y)));
  const t = scene.tiles[Math.floor(y / TILE) * Math.ceil(scene.w / TILE) + Math.floor(x / TILE)];
  return { bytes: t.buffers, i: 4 * ((y - t.y) * t.w + x - t.x) };
}

type Entry = Rect & { piece: Piece; raster: Raster; key: string };
const put = (bytes: Uint8Array, i: number, colour: number) => {
  bytes[i] = colour >> 16;
  bytes[i + 1] = colour >> 8;
  bytes[i + 2] = colour;
};

export function makeShaderBuilder(pack: StylePack, reuseRasters = false) {
  const clean = materialPack(pack);
  const builder = makeSceneBuilder(clean, true, reuseRasters);
  const identities = new WeakMap<Raster, number>();
  let next = 1;
  const emitters = new WeakMap<Raster, { x: number; y: number; radius: number; colour: number[]; box: Light['box'] } | null>();
  const palette = new Map<string, { colour: number[]; cover: number }>();
  function material(ref: string) {
    let value = palette.get(ref);
    if (!value) {
      const r = resolveRef(ref)!;
      const m = pack.materials[r.type.id],
        c = m.colours[r.colour];
      value = {
        colour: rgb(c.base),
        cover: c.cover ?? m.cover ?? pack.glass[r.type.props.opacity === 'mist' ? 'mist' : 'glass'],
      };
      palette.set(ref, value);
    }
    return value;
  }
  function emitter(r: Raster) {
    if (emitters.has(r)) return emitters.get(r);
    let x = 0,
      y = 0,
      count = 0,
      radius = 0;
    const colour = [0, 0, 0];
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    r.cells.forEach((c, i) => {
      if (!c?.light) return;
      count++;
      const cx = (i % r.w) + 0.5, cy = Math.floor(i / r.w) + 0.5;
      x += cx;
      y += cy;
      box.x0 = Math.min(box.x0, cx); box.y0 = Math.min(box.y0, cy);
      box.x1 = Math.max(box.x1, cx); box.y1 = Math.max(box.y1, cy);
      radius = Math.max(radius, c.light);
      material(c.ref).colour.forEach((v, k) => {
        colour[k] += v;
      });
    });
    const result = count
      ? { x: x / count, y: y / count, radius, colour: colour.map((v) => v / count), box }
      : null;
    emitters.set(r, result);
    return result;
  }
  function buildTile(
    rect: Rect,
    entries: Entry[],
    above?: ShaderTile,
  ) {
    const { x, y, w, h } = rect;
    const n = w * h;
    const buffers = Array.from({ length: 4 }, () => new Uint8Array(n * 4));
    const [albedo, geometry, optics, backing] = buffers;
    const solidPlane = new Int8Array(n).fill(-1);
    let emitterOwners: Record<number, string> | undefined;
    for (let i = 3; i < n * 4; i += 4) geometry[i] = optics[i] = backing[i] = 255;
    for (const e of entries) {
      const depth = plane(e.piece.depth);
      for (let py = Math.max(y, e.y); py < Math.min(y + h, e.y + e.h); py++)
        for (let px = Math.max(x, e.x); px < Math.min(x + w, e.x + e.w); px++) {
          const c = e.raster.cells[(py - e.y) * e.w + px - e.x];
          if (!c) continue;
          const j = (py - y) * w + px - x,
            i = j * 4;
          const height = geometry[i],
            colour = parseInt(c.colour.slice(1), 16);
          const solid = c.opacity === 'solid';
          if (c.light) (emitterOwners ??= {})[j] = e.piece.id;
          else if (emitterOwners) delete emitterOwners[j];
          if (solid || c.beneath) {
            solidPlane[j] = e.piece.pageBackdrop ? -1 : depth;
            put(backing, i, solid ? colour : parseInt(c.beneath!.colour.slice(1), 16));
            geometry[i + 1] = height + (solid ? c.height : c.beneath!.height);
          }
          geometry[i] = height + c.height;
          geometry[i + 2] = 255;
          put(albedo, i, colour);
          albedo[i + 3] = 255;
          const opening = !solid && !c.reflect && solidPlane[j] <= 0;
          const opticalState = c.reflect ? 1 : opening ? (solidPlane[j] === 0 ? 3 : 2) : 0;
          const kind = c.opacity === 'mist' ? 2 : solid ? 0 : 1;
          const surface = c.surface === 'metal' ? 2 : c.surface === 'glossy' ? 1 : 0;
          // Mixed radix leaves all metadata in opaque RGB, immune to alpha premultiplication.
          optics[i] = depth + 3 * (surface + 3 * (kind + 3 * (opticalState + 4 * Number(!!c.light))));
          optics[i + 1] = Math.round(255 * (solid || c.opaque ? 1 : material(c.ref).cover));
        }
    }
    const bottom = above ? [...above.bottom] : Array<number>(w).fill(-1);
    for (let row = 0; row < h; row++)
      for (let col = 0; col < w; col++) {
        const i = (row * w + col) * 4;
        if (Math.floor(optics[i] / 27) % 4 === 1) {
          if (bottom[col] < 0) bottom[col] = y + row;
          optics[i + 2] = Math.min(255, y + row - bottom[col]);
        } else bottom[col] = -1;
      }
    return { ...rect, buffers, bottom, emitterOwners };
  }
  const cache = new Map<string, Map<string, ShaderTile>>();
  return {
    clean,
    raster: builder.raster,
    build(
      pieces: readonly Piece[],
      w: number,
      h: number,
      tick: Tick,
      viewport: Rect = { x: 0, y: 0, w, h },
    ): ShaderScene {
      const entries = pieces.map((piece) => {
        const raster = builder.raster(piece, tick);
        if (!identities.has(raster)) identities.set(raster, next++);
        const x = piece.x + raster.offset.x,
          y = piece.y + raster.offset.y;
        return {
          piece,
          raster,
          x,
          y,
          w: raster.w,
          h: raster.h,
          key: JSON.stringify([piece.id, x, y, piece.depth, piece.pageBackdrop, identities.get(raster)]),
        };
      });
      const scene: ShaderScene = { w, h, tiles: [], lights: [], rebuilt: 0 };
      const cols = Math.ceil(w / TILE);
      for (let y = 0; y < h; y += TILE)
        for (let x = 0; x < w; x += TILE) {
          const rect = { x, y, w: Math.min(w - x, TILE), h: Math.min(h - y, TILE) };
          const input = entries.filter((e) => overlaps(rect, e));
          const above = scene.tiles[scene.tiles.length - cols];
          const key = JSON.stringify([
            rect,
            input.map((e) => e.key),
            above?.bottom,
          ]);
          const address = x + ',' + y;
          let variants = cache.get(address);
          if (!variants) {
            variants = new Map();
            cache.set(address, variants);
          }
          let tile = variants.get(key);
          if (!tile) {
            tile = buildTile(rect, input, above);
            variants.set(key, tile);
            if (variants.size > 64) variants.delete(variants.keys().next().value!);
            scene.rebuilt++;
          }
          scene.tiles.push(tile);
        }
      const distance = (l: Light) =>
        Math.hypot(
          Math.max(viewport.x - l.x, 0, l.x - viewport.x - viewport.w),
          Math.max(viewport.y - l.y, 0, l.y - viewport.y - viewport.h),
        );
      for (const e of entries) {
        const light = emitter(e.raster);
        if (!light) continue;
        const x = e.x + light.x,
          y = e.y + light.y;
        const t = texel(scene, x, y);
        scene.lights.push({
          ...light,
          box: { x0: e.x + light.box.x0, y0: e.y + light.box.y0, x1: e.x + light.box.x1, y1: e.y + light.box.y1 },
          ...(e.piece.light && { spec: e.piece.light }),
          id: e.piece.id,
          x,
          y,
          z: t.bytes[1][t.i] + 9,
          localX: x - e.piece.x,
          localY: y - e.piece.y,
        });
      }
      scene.lights.sort((a, b) => distance(a) - distance(b));
      scene.lights.length = Math.min(scene.lights.length, 4);
      return scene;
    },
  };
}

export function skyAt(pack: ShaderPack, hour: number) {
  const { a, b, t } = hourInterval(pack.sky, hour);
  const floor = rgb(pack.skyFloor);
  return {
    ...windowSkyAt(pack, hour),
    sky: blendRgb(a.sky, b.sky, t).map((channel, i) => Math.max(floor[i], channel)),
  };
}
