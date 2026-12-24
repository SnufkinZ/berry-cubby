/**
 * Where the camera goes (docs/ui/design_world_engine.md §4.4). Places stand side
 * by side at 0, 1, 2, …; `at` is a place on that line. Pure worklets.
 */
import { clamp } from './springs';

/** Beyond the first and the last place the world gives way less than the finger moves. */
export function rubber(x: number, last: number): number {
  'worklet';
  if (x < 0) return x * 0.3;
  return x > last ? last + (x - last) * 0.3 : x;
}

/** The place it comes to rest at when let go at `x` with `v` places per second. */
export function landing(x: number, v: number, last: number): number {
  'worklet';
  return clamp(Math.round(x + clamp(v * 0.22, -0.55, 0.55)), 0, last);
}

const ease = (t: number) => {
  'worklet';
  return t * t * (3 - 2 * t);
};

/** Under the finger the water drop of the bar is a function of the camera: its head and its tail. */
export function dropUnder(x: number, back: boolean): [number, number] {
  'worklet';
  const i = Math.floor(x), f = x - i;
  const ahead = i + ease(clamp(f / 0.62, 0, 1)), behind = i + ease(clamp((f - 0.38) / 0.62, 0, 1));
  return back ? [behind, ahead] : [ahead, behind];
}
