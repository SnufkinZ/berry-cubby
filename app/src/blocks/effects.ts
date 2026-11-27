/**
 * Effects (docs/ui/design_block_world.md §5.10): the official effect types
 * and their particles. Every particle is one 3pt block of one pack colour.
 * Spawning is deterministic for a seed; motion is closed form, so the
 * renderer computes positions on the UI thread from the time alone.
 */
import { resolveRef } from './catalog.ts';
import { hash } from './pattern.ts';
import type { BlockRef, EffectType, RGB, StylePack } from './types.ts';

export const EFFECT_TYPES: readonly EffectType[] = [
  { id: 'puff', blocks: ['cloud:cream', 'cloud:pearl', 'cloud:mist'], count: 14, life: 420,
    motion: { speed: 9, spread: 360, gravity: -4, drag: 5 }, direction: -90, shrink: true, params: ['blocks', 'count'] },
  { id: 'pop', blocks: ['paint:cream', 'paint:butter'], count: 6, life: 260,
    motion: { speed: 12, spread: 360, gravity: 0, drag: 7 }, direction: -90, shrink: true, params: ['blocks', 'count'] },
  { id: 'dust', blocks: ['sand:dune', 'sand:shell'], count: 6, life: 320,
    motion: { speed: 7, spread: 50, gravity: 10, drag: 4 }, direction: -90, shrink: true, params: ['blocks', 'count'] },
  { id: 'sparkle', blocks: ['glow:butter', 'glow:honey', 'paint:cream'], count: 8, life: 380,
    motion: { speed: 6, spread: 360, gravity: 0, drag: 3 }, direction: -90, params: ['blocks', 'count'] },
  { id: 'confetti', blocks: ['paint:honey', 'paint:rose', 'paint:sky', 'paint:mint'], count: 24, life: 1100,
    motion: { speed: 22, spread: 70, gravity: 30, drag: 1.6 }, direction: -90, params: ['blocks', 'count', 'direction'] },
  { id: 'hearts', blocks: ['paint:rose', 'paint:blush', 'paint:poppy'], count: 6, life: 900,
    motion: { speed: 6, spread: 40, gravity: -2, drag: 1 }, direction: -90, shrink: true, params: ['blocks', 'count', 'direction'] },
];

export function effectType(id: string): EffectType | undefined {
  return EFFECT_TYPES.find(e => e.id === id);
}

/** The provisional limit of live particles per page (§7.3). */
export const MAX_PARTICLES = 300;
/** A transition lasts at most this long (§5.10). */
export const MAX_TRANSITION_MS = 400;

/** One particle. Positions are in blocks, times in ms, `rgb` packed as 0xRRGGBB. */
export interface Particle {
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  born: number;
  life: number;
  rgb: number;
  gravity: number;
  drag: number;
  shrink: boolean;
  anchor?: { id: string; x: number; y: number };
}

export interface Play {
  type: string;
  /** Where particles start, in page blocks: one point, or a piece's own blocks. */
  at: { x: number; y: number } | { x: number; y: number; rgb: number }[];
  now: number;
  seed: number;
  anchor?: string;
  blocks?: BlockRef[];
  count?: number;
  direction?: number;
}

const pack24 = (c: RGB) => parseInt(c.slice(1, 7), 16);

/** The pack colour of a particle's block, packed; unknown references are skipped. */
export function particleColour(pack: StylePack, ref: BlockRef): number | null {
  const r = resolveRef(ref);
  const c = r && pack.materials[r.type.id]?.colours[r.colour];
  return c ? pack24(c.base) : null;
}

/** The particles of one play. Callers may set only what the type's `params` allow. */
export function spawn(pack: StylePack, play: Play): Particle[] {
  const t = effectType(play.type);
  if (!t) return [];
  const allow = new Set(t.params);
  const refs = allow.has('blocks') && play.blocks?.length ? play.blocks : t.blocks;
  const colours = refs.map(r => particleColour(pack, r)).filter((c): c is number => c !== null);
  const sources = Array.isArray(play.at) ? play.at : null;
  const count = sources
    ? Math.min(sources.length, allow.has('count') && play.count ? play.count : Math.max(t.count, Math.ceil(sources.length / 3)))
    : allow.has('count') && play.count ? play.count : t.count;
  const dir = allow.has('direction') && play.direction !== undefined ? play.direction : t.direction;
  if (!colours.length && !sources) return [];
  const u = (i: number, k: number) => hash(i, k, play.seed) / 4294967296;
  const out: Particle[] = [];
  for (let i = 0; i < count; i++) {
    // From a piece's blocks: an even pick across them, keeping each block's own colour.
    const src = sources ? sources[Math.floor((i * sources.length) / count)] : null;
    const origin = src ?? (play.at as { x: number; y: number });
    const a = ((dir + (u(i, 1) - 0.5) * t.motion.spread) * Math.PI) / 180;
    const s = t.motion.speed * (0.5 + 0.5 * u(i, 2));
    out.push({
      x0: origin.x + 0.5,
      y0: origin.y + 0.5,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      born: play.now,
      life: t.life * (0.6 + 0.4 * u(i, 3)),
      rgb: src ? src.rgb : colours[Math.floor(u(i, 4) * colours.length)],
      gravity: t.motion.gravity,
      drag: t.motion.drag,
      shrink: !!t.shrink,
      ...(play.anchor && { anchor: { id: play.anchor, x: origin.x, y: origin.y } }),
    });
  }
  return out;
}

/**
 * Where a particle is at `now`, in blocks, and its size as a fraction of a
 * block; null once it has died. dv/dt = g − k·v, solved in closed form.
 */
export function particleAt(p: Particle, now: number): { x: number; y: number; size: number } | null {
  'worklet';
  const age = now - p.born;
  if (age < 0 || age >= p.life) return null;
  const t = age / 1000;
  const k = p.drag;
  const g = p.gravity;
  let x: number;
  let y: number;
  if (k > 0) {
    const e = (1 - Math.exp(-k * t)) / k;
    x = p.x0 + p.vx * e;
    y = p.y0 + (g * t) / k + (p.vy - g / k) * e;
  } else {
    x = p.x0 + p.vx * t;
    y = p.y0 + p.vy * t + 0.5 * g * t * t;
  }
  const left = 1 - age / p.life;
  const size = p.shrink && left < 1 / 3 ? left * 3 : 1;
  return { x, y, size };
}

/** Adds plays to the live set, dropping the oldest beyond the limit and any already dead. */
export function addParticles(live: readonly Particle[], add: readonly Particle[], now: number, max = MAX_PARTICLES): Particle[] {
  const all = live.filter(p => now - p.born < p.life).concat(add);
  return all.length > max ? all.slice(all.length - max) : all;
}
