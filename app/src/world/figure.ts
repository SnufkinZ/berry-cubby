/**
 * How she gets from place to place (docs/ui/design_world_engine.md §5.6). Her home is one line of
 * places, and she is somewhere on it: at her spot in a place, or on the straight way to her spot in
 * the next. Where that is follows the camera, a little behind it, also under a finger, so she can
 * stop halfway and turn round. However fast it goes she stays in view. Pure worklets.
 */
import { clamp, mix, spring, step, type Spring } from './springs';

/** Light steps from one place to the next, counted by the way she has gone: as slow as the finger is. */
const STEPS = 3;
/** Steps a second when she hurries. Faster ones would look like trembling, so then they get longer. */
const HURRY = 5.5;
const STEP_PT = 8;
/** Degrees, at most; and places a second she may still have when the edge of the screen lets go of her. */
const LEAN = 7, FASTEST = 6;
/** Places per second below which she stands. */
const STANDING = 0.12;
/** Behind the camera, in seconds, and closer under a finger. */
const BEHIND = 0.3, BEHIND_FINGER = 0.2;
/** So much quicker she is when she would soon be out of view. */
const CATCH_UP = 0.6;
/** One hop on the spot while her home is not lit yet: how long, and how high. */
export const HOP_S = 0.56;
const HOP_PT = 13;

export interface Figure {
  /** Where she is on the line of places. */
  way: Spring;
  /** How much she walks: 0 standing, 1 in her stride. */
  gait: Spring;
  /** Steps gone. */
  steps: number;
  /** Degrees she leans into her way: into a new one first, before she turns. */
  lean: Spring;
  /** What is left of the way from an old spot, in points, when her spot in a place changed. */
  dx: Spring;
  dy: Spring;
  /** All of her was on the screen in the last frame. */
  seen: boolean;
  /** Seconds of hopping on the spot; below 0 when she does not. */
  hop: number;
}
export const figure = (place: number): Figure => ({ way: spring(place, BEHIND), gait: spring(0, 0.16), steps: 0, lean: spring(0, 0.2), dx: spring(0, 0.4), dy: spring(0, 0.4), seen: true, hop: -1 });

/** Where she stands in a place, in points. `fixed`: on the screen and not on the page, so she does not scroll with it. */
export interface Spot { x: number; y: number; fixed?: boolean }
export type Spots = readonly (Spot | null)[];
/** The spots before and after a point of the line, and how far it is from the one to the other. */
export function between(spots: Spots, x: number): { a: number; b: number; f: number } | null {
  'worklet';
  let a = -1, b = -1;
  for (let i = 0; i < spots.length; i++) {
    if (!spots[i]) continue;
    if (i <= x) a = i;
    else if (b < 0) b = i;
  }
  if (a < 0 && b < 0) return null;
  if (a < 0) a = b;
  if (b < 0) b = a;
  return { a, b, f: a === b ? 0 : (x - a) / (b - a) };
}
/** The nearest point of the line she can be at: not in places without a spot at its ends. */
export function reachable(spots: Spots, x: number): number {
  'worklet';
  const at = between(spots, x);
  return at ? mix(at.a, at.b, at.f) : x;
}

/** One frame. `before`, `after`: how far from the goal she may be, in places, and still be in view. False once she stands still. */
export function stepFigure(f: Figure, goal: number, before: number, after: number, held: boolean, hopping: boolean, reduced: boolean, dt: number): boolean {
  'worklet';
  if (reduced) {
    f.way.x = goal;
    f.way.v = f.gait.x = f.gait.v = f.lean.x = f.lean.v = f.dx.x = f.dx.v = f.dy.x = f.dy.v = 0;
    f.hop = -1;
    return false;
  }
  if (hopping && f.hop < 0) f.hop = 0;
  else if (f.hop >= 0) {
    const hops = Math.floor(f.hop / HOP_S);
    f.hop += dt;
    // The hop she is in goes on to its landing.
    if (!hopping && Math.floor(f.hop / HOP_S) > hops) f.hop = -1;
  }
  const was = f.way.x, short = clamp(Math.abs(goal - was) / Math.max(was < goal ? before : after, 1e-3), 0, 1);
  f.way.to = goal;
  f.way.response = (held ? BEHIND_FINGER : BEHIND) * (1 - CATCH_UP * short * short);
  let busy = step(f.way, dt);
  // At the edge of the screen she goes exactly as fast as that does.
  const near = clamp(f.way.x, goal - before, goal + after);
  if (near !== f.way.x) {
    f.way.x = near;
    f.way.v = dt > 0 ? clamp((near - was) / dt, -FASTEST, FASTEST) : 0;
  }
  f.steps += Math.min(HURRY, Math.abs(f.way.v) * STEPS) * dt;
  f.lean.to = clamp(f.way.v * 2.6, -LEAN, LEAN);
  busy = step(f.lean, dt) || busy;
  f.gait.to = Math.abs(f.way.v) > STANDING ? 1 : 0;
  busy = step(f.gait, dt) || busy;
  busy = step(f.dx, dt) || busy;
  busy = step(f.dy, dt) || busy;
  return busy || f.hop >= 0;
}

/** What is drawn of her: where on the line, how far beside it, above the ground, and how she holds herself. */
export interface Pose { q: number; dx: number; dy: number; z: number; squash: number; tilt: number }
export function poseOf(f: Figure): Pose {
  'worklet';
  const at = { q: f.way.x, dx: f.dx.x, dy: f.dy.x };
  if (f.hop >= 0) {
    const p = (f.hop % HOP_S) / HOP_S, air = clamp((p - 0.16) / 0.68, 0, 1);
    const squash = p < 0.16 ? 0.12 * Math.sin((p / 0.16) * Math.PI) : p > 0.84 ? 0.1 * Math.sin(((p - 0.84) / 0.16) * Math.PI) : -0.04 * Math.sin(air * Math.PI);
    return { ...at, z: 4 * air * (1 - air) * HOP_PT, squash, tilt: 0 };
  }
  const s = Math.abs(Math.sin(f.steps * Math.PI)), g = clamp(f.gait.x, 0, 1);
  return { ...at, z: s * STEP_PT * g, squash: (0.5 - s) * 0.1 * g, tilt: f.lean.x };
}
