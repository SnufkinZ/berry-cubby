/**
 * Scene playback for the block canvas (docs/ui/design_block_world.md §5.1,
 * §5.4, ADR-0005). Pure: it turns placed pieces into composited scenes over
 * one loop of the animation clock, and scenes into 32×32 RGBA tiles. The
 * canvas uploads each distinct tile once and steps through them on the UI
 * thread, so palette cycling, frames and ripples never step from JS.
 */
import { resolveRef } from './catalog.ts';
import { activeProps } from './registry.ts';
import { resolveArt, selectSheets, type Raster, type Variant } from './stageA.ts';
import { composite, CONTACT_REACH, type Placed, type Scene } from './stageB.ts';
import type { Art, DepthPlane, RGB, Sheet, StylePack } from './types.ts';
import { FALLBACK_LIGHT, resolveLight, type LightSpec } from './lightSpec.ts';

/** A piece of art placed on the page: one node's art at a cell, in blocks. */
export interface Piece {
  id: string;
  /** The art's content hash (§4.9); a redrawn piece has a new one. */
  hash: string;
  art: Art;
  x: number;
  y: number;
  /** The node's size in blocks, when the art is fitted to it (skins). */
  size?: { w: number; h: number };
  depth?: DepthPlane;
  /** How its emitting blocks light the page (§5.9.5). */
  light?: LightSpec;
  /** The platform fill underneath all authored pieces. */
  pageBackdrop?: true;
  clip?: { x: number; y: number; w: number; h: number };
  variant?: Omit<Variant, 'frame' | 'phase'>;
}

/** How fast each kind of world animation steps, in steps per second; 0 when absent. */
export interface Rates {
  /** Palette cycling: patterns with `cycle` and liquid glints share one step. */
  cycle: number;
  /** Reflection ripple, when any reflecting block is placed. */
  ripple: number;
  /** Frame rate per piece id, for pieces with `frames`. */
  frames: Record<string, number>;
}

function sheetsOf(art: Art): Sheet[] {
  const out = [...art.base];
  art.steps?.sheets.forEach(s => out.push(...s));
  art.frames?.sheets.forEach(s => out.push(...s));
  Object.values(art.states ?? {}).forEach(s => s?.sheets && out.push(...s.sheets));
  return out;
}

function typesOf(art: Art): Set<string> {
  const ids = new Set<string>();
  for (const s of sheetsOf(art))
    for (const ref of Object.values(s.legend)) {
      const r = resolveRef(ref);
      if (r) ids.add(r.type.id);
    }
  return ids;
}

const sharedLighting = new WeakMap<Art, boolean>();

/** These materials depend on pixels or lights outside a scrolling surface. */
export function requiresSharedScene(art: Art): boolean {
  const cached = sharedLighting.get(art);
  if (cached !== undefined) return cached;
  const required = [...typesOf(art)].some(id => {
    const { light, reflect, opacity } = activeProps(resolveRef(id)!.type.props);
    return light > 0 || reflect || opacity !== 'solid';
  });
  sharedLighting.set(art, required);
  return required;
}

/** The palette-cycling rate of one material, 0 if it does not cycle. */
function cycleRate(pack: StylePack, type: string): number {
  const m = pack.materials[type];
  return Math.max(m?.pattern?.cycle?.fps ?? 0, m?.liquid?.glint?.fps ?? 0);
}

export function rates(pieces: readonly Piece[], pack: StylePack): Rates {
  const out: Rates = { cycle: 0, ripple: 0, frames: {} };
  for (const p of pieces) {
    for (const t of typesOf(p.art)) {
      out.cycle = Math.max(out.cycle, cycleRate(pack, t));
      const r = resolveRef(t);
      if (r && activeProps(r.type.props).reflect) out.ripple = pack.reflect.ripple.fps;
    }
    if (p.art.frames?.sheets.length) out.frames[p.id] = p.art.frames.fps;
  }
  return out;
}

/** The loop length: every rate in use (4, 6, 8, 12 fps) steps a whole number of times. */
export const LOOP_MS = 4000;

export interface Tick {
  /** When this scene starts showing, in ms from the loop start. */
  at: number;
  phase: number;
  ripple: number;
  frames: Record<string, number>;
}

/**
 * The moments in one loop at which anything on the page steps, with the
 * clock inputs at each. A still page has one tick. Under reduced motion,
 * pass `still` and frames hold frame 0 and cycling stops (§5.4).
 */
export function schedule(r: Rates, still = false, loop = LOOP_MS): Tick[] {
  const frequencies = new Set(still ? [] : [r.cycle, r.ripple, ...Object.values(r.frames)]);
  const boundaries = new Map<number, Map<number, number>>([[0, new Map()]]);
  for (const fps of frequencies) {
    for (let index = 0; index * 1000 < fps * loop; index++) {
      const at = (index * 1000) / fps;
      const steps = boundaries.get(at) ?? new Map<number, number>();
      steps.set(fps, index);
      boundaries.set(at, steps);
    }
  }
  const current = new Map<number, number>();
  return [...boundaries].sort(([a], [b]) => a - b).map(([at, steps]) => {
    for (const [fps, index] of steps) current.set(fps, index);
    return {
      at,
      phase: current.get(r.cycle) ?? 0,
      ripple: current.get(r.ripple) ?? 0,
      frames: Object.fromEntries(Object.entries(r.frames).map(([id, fps]) => [id, current.get(fps) ?? 0])),
    };
  });
}

// Only the unplaced, CPU-side rasters survive a live page. The budget is shared
// across packs and sizes, including large stretched backdrops.
const MAX_SHARED_RASTER_CELLS = 128 * 1024;
const MAX_SHARED_RASTERS = 512;
const sharedRasters = new Map<string, Raster>();
let sharedRasterCells = 0;
const rasterIdentities = new WeakMap<Art | StylePack, number>();
let nextRasterIdentity = 0;

function rasterIdentity(value: Art | StylePack) {
  let id = rasterIdentities.get(value);
  if (id === undefined) {
    id = nextRasterIdentity++;
    rasterIdentities.set(value, id);
  }
  return id;
}

function rememberRaster(key: string, raster: Raster) {
  if (raster.cells.length > MAX_SHARED_RASTER_CELLS) return;
  sharedRasters.set(key, raster);
  sharedRasterCells += raster.cells.length;
  for (const [oldest, entry] of sharedRasters) {
    if (sharedRasters.size <= MAX_SHARED_RASTERS && sharedRasterCells <= MAX_SHARED_RASTER_CELLS) break;
    sharedRasters.delete(oldest);
    sharedRasterCells -= entry.cells.length;
  }
}

/** Composites the page at one tick. Live pages can also reuse Stage A results from earlier visits. */
export function makeSceneBuilder(pack: StylePack, materialOnly = false, reuseRasters = false) {
  const sharedPrefix = reuseRasters ? `${rasterIdentity(pack)}|${materialOnly}|` : undefined;
  const cache = new Map<string, Raster>();
  const clippedRasters = new Map<string, Raster>();
  const cycles = new Map<string, boolean>();
  const doesCycle = (p: Piece) => {
    let c = cycles.get(p.hash);
    if (c === undefined) {
      c = [...typesOf(p.art)].some(t => cycleRate(pack, t) > 0);
      cycles.set(p.hash, c);
    }
    return c;
  };
  const raster = (p: Piece, t: Tick): Raster => {
    const phase = doesCycle(p) ? t.phase : 0;
    const frame = (t.frames[p.id] ?? 0) % (p.art.frames?.sheets.length || 1);
    const v = p.variant ?? {};
    const key = `${p.hash}|${p.size?.w ?? ''}x${p.size?.h ?? ''}|${[...(v.states ?? [])].sort().join(',')}|${v.value ?? ''}|${frame}|${phase}`;
    let r = cache.get(key);
    if (!r) {
      const sharedKey = sharedPrefix === undefined ? undefined : `${sharedPrefix}${rasterIdentity(p.art)}|${key}`;
      const previous = sharedKey === undefined ? undefined : sharedRasters.get(sharedKey);
      if (previous && sharedKey !== undefined) {
        sharedRasters.delete(sharedKey);
        sharedRasters.set(sharedKey, previous);
        r = previous;
      } else {
        r = resolveArt(p.art, pack, { ...v, frame, phase }, p.size, materialOnly);
        if (sharedKey !== undefined) rememberRaster(sharedKey, r);
      }
      cache.set(key, r);
    }
    const clip = p.clip;
    if (!clip) return r;
    const left = clip.x - p.x - r.offset.x;
    const top = clip.y - p.y - r.offset.y;
    if (left <= 0 && top <= 0 && left + clip.w >= r.w && top + clip.h >= r.h) return r;
    const clippedKey = key + '|clip:' + [left, top, clip.w, clip.h].join(',');
    let clipped = clippedRasters.get(clippedKey);
    if (!clipped) {
      const inside = (i: number) => {
        const x = i % r.w;
        const y = Math.floor(i / r.w);
        return x >= left && x < left + clip.w && y >= top && y < top + clip.h;
      };
      clipped = { ...r, cells: r.cells.map((cell, i) => inside(i) ? cell : null), support: r.support.filter(inside) };
    } else clippedRasters.delete(clippedKey);
    clippedRasters.set(clippedKey, clipped);
    if (clippedRasters.size > 64) clippedRasters.delete(clippedRasters.keys().next().value!);
    return clipped;
  };
  const tileCache = new Map<string, CachedTile>();
  return {
    raster,
    get clippedRasterCount() { return clippedRasters.size; },
    tileCache,
    scene(pieces: readonly Piece[], w: number, h: number, t: Tick, defaultSky?: RGB): Scene {
      const placed: Placed[] = pieces.map(p => ({ raster: raster(p, t), x: p.x, y: p.y, pageBackdrop: p.pageBackdrop, ...(p.light && { light: p.light }) }));
      return composite(placed, w, h, pack, { ripple: t.ripple, defaultSky });
    },
    clear() { cache.clear(); clippedRasters.clear(); cycles.clear(); tileCache.clear(); },
  };
}

export const TILE = 32;

export interface TileData {
  tx: number;
  ty: number;
  w: number;
  h: number;
  /** A content key: equal keys mean equal pixels, so a tile is uploaded once. */
  key: string;
  /** RGBA, one pixel per block, row-major. */
  bytes: Uint8Array;
}

/** Splits a scene into tiles of one pixel per block; empty cells are transparent. */
export function sceneTiles(scene: Scene, size = TILE): TileData[] {
  const out: TileData[] = [];
  for (let ty = 0; ty < scene.h; ty += size)
    for (let tx = 0; tx < scene.w; tx += size) {
      const w = Math.min(size, scene.w - tx);
      const h = Math.min(size, scene.h - ty);
      out.push(readTile(scene, tx, ty, w, h));
    }
  return out;
}

function readTile(scene: Scene, tx: number, ty: number, w: number, h: number): TileData {
  const bytes = new Uint8Array(w * h * 4);
  let k = 2166136261;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = scene.colour[(ty + y) * scene.w + tx + x];
      const o = (y * w + x) * 4;
      if (c) {
        const v = parseInt(c.slice(1, 7), 16);
        bytes[o] = v >> 16;
        bytes[o + 1] = (v >> 8) & 255;
        bytes[o + 2] = v & 255;
        bytes[o + 3] = 255;
        k = Math.imul(k ^ v, 16777619);
      } else k = Math.imul(k ^ 0x1000000, 16777619);
    }
  return { tx, ty, w, h, key: `${w}x${h}:${(k >>> 0).toString(36)}`, bytes };
}

/**
 * The page over one loop: for each tile position, the tile shown at each
 * tick. Tiles that never change have a single entry.
 */
export interface Playback {
  w: number;
  h: number;
  ticks: number[];
  loop: number;
  /** Per tile position: the tile key at each tick (deduplicated when constant). */
  tiles: { tx: number; ty: number; w: number; h: number; keys: string[] }[];
  /** Every distinct tile, by key. */
  data: Map<string, TileData>;
  /** Clock inputs for matching hit rasters and text masks to the displayed tiles. */
  steps: Tick[];
}

type Bounds = { x: number; y: number; w: number; h: number };
type Entry = { piece: Piece; bounds: Bounds; signature: string; cycle: boolean; reflect: boolean; light: number; pane: boolean };
type CachedTile = { signature: string; frames: Map<string, TileData> };

function overlaps(a: Bounds, b: Bounds) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function describe(p: Piece, pack: StylePack): Entry {
  const bounds = { x: p.x, y: p.y, w: 0, h: 0 };
  for (let i = 0; i < (p.art.frames?.sheets.length || 1); i++) {
    // Discover possible geometry without rasterizing every frame during first paint.
    const { sheets, offset } = selectSheets(p.art, { ...p.variant, frame: i });
    bounds.x = p.x + offset.x;
    bounds.y = p.y + offset.y;
    const width = p.size?.w ?? Math.max(0, ...sheets.map(s => s.w));
    const height = p.size?.h ?? Math.max(0, ...sheets.map(s => s.h));
    bounds.w = Math.max(bounds.w, width);
    bounds.h = Math.max(bounds.h, height);
  }
  let light = 0;
  let reflect = false;
  let pane = false;
  let cycle = false;
  for (const id of typesOf(p.art)) {
    const ref = resolveRef(id);
    if (!ref) continue;
    const props = activeProps(ref.type.props);
    light = Math.max(light, props.light);
    reflect ||= props.reflect;
    pane ||= props.opacity !== 'solid' && !props.reflect;
    cycle ||= cycleRate(pack, id) > 0;
  }
  // Her reach for its light, in the fallback's blocks, decides how far the tiles it can light reach (§5.9.5).
  if (light && p.light) light = Math.ceil(resolveLight(p.light, light, FALLBACK_LIGHT).reach);
  const signature = JSON.stringify([p.id, p.hash, p.x, p.y, p.size?.w, p.size?.h, [...(p.variant?.states ?? [])].sort(), p.variant?.value, p.clip, p.pageBackdrop, p.light]);
  return { piece: p, bounds, signature, cycle, reflect, light, pane };
}

/** Include the inputs to each pass, working backwards from the output tile.
 * Adjacent reflecting pieces may form one continuous water column. */
function tileInputs(tile: Bounds, entries: Entry[], w: number, h: number) {
  const water = entries.filter(e => e.reflect && e.bounds.x < tile.x + tile.w && tile.x < e.bounds.x + e.bounds.w)
    .map(e => e.bounds).sort((a, b) => a.y - b.y);
  let sourceY = tile.y;
  let bottom = -Infinity;
  let start = 0;
  let reflects = false;
  for (const b of water) {
    if (b.y > bottom) start = b.y;
    bottom = Math.max(bottom, b.y + b.h);
    if (start < tile.y + tile.h && bottom > tile.y) {
      reflects = true;
      sourceY = Math.min(sourceY, 2 * Math.max(0, start) - Math.min(bottom, tile.y + tile.h));
    }
  }
  const rippleMargin = reflects ? 1 : 0;
  // contact reaches one block down, so a piece resting just above the tile darkens its top row
  let x = tile.x - rippleMargin;
  let y = sourceY - CONTACT_REACH;
  let right = tile.x + tile.w + rippleMargin;
  let end = tile.y + tile.h;
  for (const { bounds: b, light } of entries) {
    if (!light) continue;
    const reach = { x: tile.x - light, y: tile.y - light, w: tile.w + 2 * light, h: tile.h + 2 * light };
    if (!overlaps(b, reach)) continue;
    x = Math.min(x, Math.max(b.x, reach.x));
    y = Math.min(y, Math.max(b.y, reach.y));
    right = Math.max(right, Math.min(b.x + b.w, reach.x + reach.w));
    end = Math.max(end, Math.min(b.y + b.h, reach.y + reach.h));
  }
  x = Math.max(0, x);
  y = Math.max(0, y);
  const region = { x, y, w: Math.min(right, w) - x, h: Math.min(end, h) - y };
  return { region, contributors: entries.filter(e => overlaps(e.bounds, region)), reflects };
}

export function playback(pieces: readonly Piece[], pack: StylePack, w: number, h: number, still = false, builder = makeSceneBuilder(pack), defaultSky?: RGB): Playback {
  const steps = schedule(rates(pieces, pack), still);
  const entries = pieces.map(p => describe(p, pack));
  const tiles: Playback['tiles'] = [];
  const data = new Map<string, TileData>();
  const active = new Set<string>();
  for (let ty = 0; ty < h; ty += TILE) {
    for (let tx = 0; tx < w; tx += TILE) {
      const tile = { x: tx, y: ty, w: Math.min(TILE, w - tx), h: Math.min(TILE, h - ty) };
      const { region, contributors, reflects } = tileInputs(tile, entries, w, h);
      const address = tx + ',' + ty;
      active.add(address);
      const sky = defaultSky && contributors.some(e => e.pane) ? defaultSky : undefined;
      const signature = JSON.stringify([tile, region, contributors.map(e => e.signature), sky]);
      let cached = builder.tileCache.get(address);
      if (!cached || cached.signature !== signature) {
        cached = { signature, frames: new Map() };
        builder.tileCache.set(address, cached);
      }
      const cycling = contributors.some(e => e.cycle);
      const framed = contributors.filter(e => e.piece.art.frames?.sheets.length);
      const animated = cycling || framed.length > 0 || reflects;
      const keys: string[] = [];
      for (const step of animated ? steps : steps.slice(0, 1)) {
        const variant = [cycling ? step.phase : 0, reflects ? step.ripple % 2 : 0,
          ...framed.map(({ piece }) => (step.frames[piece.id] ?? 0) % piece.art.frames!.sheets.length)].join(',');
        let d = cached.frames.get(variant);
        if (!d) {
          const placed = contributors.map(({ piece }) => ({
            raster: builder.raster(piece, step), x: piece.x - region.x, y: piece.y - region.y, pageBackdrop: piece.pageBackdrop,
            ...(piece.light && { light: piece.light }),
          }));
          const scene = composite(placed, region.w, region.h, pack, { ripple: step.ripple, defaultSky: sky });
          d = readTile(scene, tx - region.x, ty - region.y, tile.w, tile.h);
          d.tx = tx;
          d.ty = ty;
          cached.frames.set(variant, d);
        }
        keys.push(d.key);
        data.set(d.key, d);
      }
      tiles.push({ tx, ty, w: tile.w, h: tile.h, keys: keys.every(k => k === keys[0]) ? [keys[0]] : keys });
    }
  }
  for (const address of builder.tileCache.keys()) if (!active.has(address)) builder.tileCache.delete(address);
  return { w, h, steps, ticks: steps.map(t => t.at), loop: LOOP_MS, tiles, data };
}

/** The tick index showing at time `ms` into the loop. */
export function tickAt(ticks: readonly number[], loop: number, ms: number): number {
  'worklet';
  const t = ms % loop;
  let lo = 0;
  let hi = ticks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ticks[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
