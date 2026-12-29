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

/** Faster than this, in places per second, a finger throws the world on; that is a light flick of the thumb. */
const FLICK = 0.45;
/** Without a flick the next place comes from this part of the way on. */
const ENOUGH = 0.4;

/**
 * The place it comes to rest at when let go at `x` with `v` places per second. The finger took hold of
 * it at `from`, while it was on its way to `goal`: whoever flicks on again before it is there gets one
 * place farther, and whoever turns round gets back to the last one. Let go without a flick it is the
 * nearer place, or the next one when the finger pulled it well past that.
 */
export function landing(x: number, v: number, last: number, from: number, goal: number): number {
  'worklet';
  const way = v < 0 ? -1 : 1, next = v < 0 ? Math.floor(x) : Math.ceil(x);
  if (Math.abs(v) < FLICK) {
    const near = Math.round(x), past = x - near, on = Math.sign(x - from);
    return clamp(past * on > ENOUGH && Math.abs(x - from) > ENOUGH && near === Math.round(from) ? near + on : near, 0, last);
  }
  // Back and forth under one finger: it goes the last way of the two, to the next place on it.
  if ((x - from) * way <= 0) return clamp(next, 0, last);
  return clamp((x - goal) * way > -0.5 ? goal + way : next, 0, last);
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
