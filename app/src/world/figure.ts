/**
 * How she comes along (docs/ui/design_world_engine.md §5.6). She stands in a place and moves with
 * it like everything else there. When the camera has a new goal she leaps, once, to her spot in
 * that place. Everything about the leap has a position and a speed, so a new goal in the middle of
 * it is only a new pull. Pure worklets.
 */
import { clamp, spring, step, type Spring } from './springs';

/** Points per second, each second. */
const GRAVITY = 2300;
/** How high a leap is, in points: always so much, and more when she has far to go up or down. */
const LEAP = 38, LEAP_FAR = 0.2, LEAP_MOST = 84;

export interface Figure {
  /** Where she stands, or is about to. */
  place: number;
  /** From her spot there, as a part of the screen's width. */
  x: Spring;
  y: Spring;
  /** Above the ground, in points, and her speed upwards. */
  z: number;
  vz: number;
  /** Pressed together (above 0) or drawn out. */
  squash: Spring;
}
export const figure = (place: number): Figure => ({ place, x: spring(0, 0.44), y: spring(0, 0.5), z: 0, vz: 0, squash: spring(0, 0.3, 0.45) });

/** Sets off for another place, whose spot lies `dx`, `dy` points from where she is now. */
export function leap(f: Figure, place: number, dx: number, dy: number, w: number, response: number) {
  'worklet';
  f.place = place;
  // Measured from the new spot. Both places move with the same camera, so her speed stays what it is.
  f.x.x = -dx / w;
  f.y.x = -dy / w;
  // A little behind the camera: she follows it.
  f.x.response = response * 1.05;
  f.y.response = response * 1.2;
  const up = Math.sqrt(2 * GRAVITY * Math.min(LEAP_MOST, LEAP + LEAP_FAR * Math.abs(dy)));
  // In the air she has nothing to push off from but what she still has.
  if (f.z > 0) f.vz = Math.max(f.vz, up * 0.55);
  else {
    f.vz = up;
    f.squash.v = -2.5;
  }
}

/** One frame. False once she stands still. */
export function stepFigure(f: Figure, dt: number): boolean {
  'worklet';
  let busy = step(f.x, dt);
  busy = step(f.y, dt) || busy;
  if (f.z > 0 || f.vz > 0) {
    busy = true;
    const h = Math.min(0.034, dt);
    f.z += f.vz * h - (GRAVITY * h * h) / 2;
    f.vz -= GRAVITY * h;
    if (f.z <= 0) {
      f.squash.v = 6 * clamp(-f.vz / 480, 0.4, 1.2);
      f.z = 0;
      f.vz = 0;
    }
  }
  return step(f.squash, dt) || busy;
}

/** There at once, for who wants nothing to glide. */
export function stand(f: Figure, place: number) {
  'worklet';
  f.place = place;
  f.x.x = f.x.v = f.y.x = f.y.v = f.z = f.vz = f.squash.x = f.squash.v = 0;
}

/** What is drawn of her. */
export interface Pose { place: number; x: number; y: number; z: number; squash: number; tilt: number }
export function poseOf(f: Figure): Pose {
  'worklet';
  // She leans into the way she goes, and only in the air.
  const tilt = clamp(f.x.v * 3.2, -9, 9) * clamp(f.z / 14, 0, 1);
  return { place: f.place, x: f.x.x, y: f.y.x, z: f.z, squash: clamp(f.squash.x, -0.2, 0.25), tilt };
}
