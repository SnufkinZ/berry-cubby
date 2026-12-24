/**
 * Springs of the world engine (docs/ui/design_world_engine.md §4.4), the ones of
 * the motion sample (design/motion.html). They keep their speed when they get a
 * new goal, so a movement can be caught, reversed or replaced at any moment.
 * Pure worklets: the UI thread steps them, the tests step them here.
 */
export interface Spring {
  x: number;
  v: number;
  to: number;
  /** Seconds to come most of the way. */
  response: number;
  /** 0 never overshoots. */
  bounce: number;
}

export const spring = (x: number, response: number, bounce = 0): Spring => ({ x, v: 0, to: x, response, bounce });

/** A frame later than this is taken as this long, so a stall does not throw anything across the screen. */
const LONGEST_S = 0.034;
const REST = { distance: 5e-4, speed: 5e-3 };

/** Moves it on by `dt` seconds. False once it rests at its goal. */
export function step(s: Spring, dt: number): boolean {
  'worklet';
  if (s.x === s.to && s.v === 0) return false;
  const w = (2 * Math.PI) / s.response, damping = 2 * w * (1 - s.bounce);
  const h = Math.min(LONGEST_S, dt) / 4;
  for (let i = 0; i < 4; i++) {
    s.v += (w * w * (s.to - s.x) - damping * s.v) * h;
    s.x += s.v * h;
  }
  if (Math.abs(s.to - s.x) < REST.distance && Math.abs(s.v) < REST.speed) {
    s.x = s.to;
    s.v = 0;
    return false;
  }
  return true;
}

export const clamp = (v: number, lo: number, hi: number) => {
  'worklet';
  return Math.max(lo, Math.min(hi, v));
};
export const mix = (a: number, b: number, t: number) => {
  'worklet';
  return a + (b - a) * t;
};
