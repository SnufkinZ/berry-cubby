/**
 * Light sources she shapes (docs/ui/design_block_world.md §5.9.5): the
 * `light` of a placed piece, resolved against its blocks and the pack, and
 * the light it gives at a point. The shader, the CPU sampler of the same
 * light (centreLight) and the fallback (stage B) all follow these numbers.
 */
import type { ShaderPack } from './types.ts';

export type LightShape = 'point' | 'spot' | 'area';
export const LIGHT_SHAPES: readonly LightShape[] = ['point', 'spot', 'area'];

/** As she writes it on the piece: `light`, `light-reach`, `light-core`, … */
export interface LightSpec {
  shape?: LightShape;
  reach?: number;
  core?: number;
  falloff?: number;
  strength?: number;
  aim?: number;
  cone?: number;
  edge?: number;
}

/** The numeric fields, as `light-<field>` props on a placed piece. */
export const LIGHT_FIELDS = ['reach', 'core', 'falloff', 'strength', 'aim', 'cone', 'edge'] as const;

/** The light a node's props say, or none when it sets no light prop. */
export function lightFromProps(props: Record<string, unknown>): LightSpec | undefined {
  const spec: LightSpec = {};
  if (typeof props.light === 'string' && (LIGHT_SHAPES as readonly string[]).includes(props.light)) spec.shape = props.light as LightShape;
  for (const f of LIGHT_FIELDS) {
    const v = props[`light-${f}`];
    if (typeof v === 'number' && Number.isFinite(v)) spec[f] = v;
  }
  return Object.keys(spec).length ? spec : undefined;
}

/** Every field set and in range. */
export type Resolved = Required<LightSpec>;

/** The ranges of §5.9.5; reach and strength are capped further by the pack. */
export const LIGHT_RANGES = {
  reach: [1, Infinity], core: [0, 0.9], falloff: [0.5, 4], strength: [0.25, Infinity], aim: [-Infinity, Infinity], cone: [10, 150], edge: [0, 1],
} as const satisfies Record<Exclude<keyof LightSpec, 'shape'>, readonly [number, number]>;

function clamp(v: number, [lo, hi]: readonly [number, number]) {
  'worklet';
  return Math.min(hi, Math.max(lo, v));
}

// These run on the UI thread too, inside centreLighting's worklet (CanvasEffects), so each is a worklet.

/** Her spec, with its blocks' own radius as the default reach, inside every range and the pack's limits. */
export function resolveLight(spec: LightSpec | undefined, blockRadius: number, pack: Pick<ShaderPack, 'reach' | 'lightLimits'>): Resolved {
  'worklet';
  const s = spec ?? {};
  const num = (v: number | undefined, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  return {
    shape: s.shape && LIGHT_SHAPES.includes(s.shape) ? s.shape : 'point',
    reach: Math.min(pack.lightLimits.reach, clamp(num(s.reach, blockRadius * pack.reach), LIGHT_RANGES.reach)),
    core: clamp(num(s.core, 0), LIGHT_RANGES.core),
    falloff: clamp(num(s.falloff, 2), LIGHT_RANGES.falloff),
    strength: Math.min(pack.lightLimits.strength, clamp(num(s.strength, 1), LIGHT_RANGES.strength)),
    aim: ((num(s.aim, 90) % 360) + 360) % 360,
    cone: clamp(num(s.cone, 60), LIGHT_RANGES.cone),
    edge: clamp(num(s.edge, 0.3), LIGHT_RANGES.edge),
  };
}

/**
 * The fallback (stage B) has no shader pack: a block's own radius is its
 * reach there, and the limits are the design's (§5.9.5), as Warm Cabin sets them.
 */
export const FALLBACK_LIGHT = { reach: 1, lightLimits: { reach: 96, strength: 1.5 } } as const;

/** The fields she set outside their range or past the pack's limit, with the value used instead. */
export function outOfRange(spec: LightSpec, pack: Pick<ShaderPack, 'lightLimits'>): { field: keyof LightSpec; set: number; used: number }[] {
  const out: { field: keyof LightSpec; set: number; used: number }[] = [];
  for (const field of Object.keys(LIGHT_RANGES) as (keyof typeof LIGHT_RANGES)[]) {
    const v = spec[field];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    let used = clamp(v, LIGHT_RANGES[field]);
    if (field === 'reach') used = Math.min(pack.lightLimits.reach, used);
    if (field === 'strength') used = Math.min(pack.lightLimits.strength, used);
    if (used !== v) out.push({ field, set: v, used });
  }
  return out;
}

function smoothstep(a: number, b: number, x: number) {
  'worklet';
  if (b <= a) return x < a ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Full strength within the core, then `(1 − smoothstep(core·reach, reach, d))^falloff`, zero at the reach. */
export function lightFalloff(d: number, l: Pick<Resolved, 'reach' | 'core' | 'falloff'>): number {
  'worklet';
  if (d >= l.reach) return 0;
  return (1 - smoothstep(l.core * l.reach, l.reach, d)) ** l.falloff;
}

/** A spot's cone: 1 inside, 0 outside, softened over its edge; 1 for other shapes. */
export function coneFactor(dx: number, dy: number, l: Pick<Resolved, 'shape' | 'aim' | 'cone' | 'edge'>): number {
  'worklet';
  if (l.shape !== 'spot' || (dx === 0 && dy === 0)) return 1;
  const toward = (Math.atan2(dy, dx) * 180) / Math.PI;
  const off = Math.abs(((toward - l.aim + 540) % 360) - 180);
  const half = l.cone / 2;
  return 1 - smoothstep(half * (1 - l.edge), half, off);
}

/** Where light reaches a point from: the emitter's centre, or for an area the nearest point of its box. */
export function lightOrigin(px: number, py: number, l: { shape: LightShape; x: number; y: number; box?: { x0: number; y0: number; x1: number; y1: number } }) {
  'worklet';
  if (l.shape !== 'area' || !l.box) return { x: l.x, y: l.y };
  return { x: Math.min(l.box.x1, Math.max(l.box.x0, px)), y: Math.min(l.box.y1, Math.max(l.box.y0, py)) };
}

/** The lights the shader computes per page (§5.9.1); the rest only glow. */
export const COMPUTED_LIGHTS = 4;

type Box = { x0: number; y0: number; x1: number; y1: number };

/**
 * The lights a page computes: nearest the visible area first, measured from
 * each light's emitting cells, so a strip that reaches onto the screen counts
 * as on it. The shader and her view both pick with this.
 */
export function pickLights<T extends { box: Box }>(lights: readonly T[], viewport: { x: number; y: number; w: number; h: number }): T[] {
  const gap = (b: Box) => Math.hypot(
    Math.max(viewport.x - b.x1, 0, b.x0 - (viewport.x + viewport.w)),
    Math.max(viewport.y - b.y1, 0, b.y0 - (viewport.y + viewport.h)),
  );
  return lights.map((l, i) => ({ l, i, d: gap(l.box) })).sort((a, b) => a.d - b.d || a.i - b.i)
    .slice(0, COMPUTED_LIGHTS).map(x => x.l);
}
