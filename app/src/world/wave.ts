/**
 * How a place lights up from where she stands (docs/ui/design_world_engine.md §5.3): the same rule
 * for the cover that is drawn and for the finger, which presses only what is to be seen already.
 */
/** How fast it spreads, how uneven its front is and how long a cell takes, as parts of the whole. */
export const WAVE = { speed: 1.28, uneven: 0.1, soft: 0.18 };
/** The cover shows its picture a frame or two late, and a cell is not a point. */
const LATE = 0.08;

/** Where it began: which place, and where in it, in points. */
export interface Origin { place: number; x: number; y: number }

/** Whether a point of the place is uncovered for certain, `t` of the way through (0 to 1). */
export function uncovered(t: number, from: Origin, w: number, h: number, x: number, y: number): boolean {
  'worklet';
  const most = Math.hypot(Math.max(from.x, w - from.x), Math.max(from.y, h - from.y));
  return (t - LATE) * WAVE.speed - Math.hypot(x - from.x, y - from.y) / most - WAVE.uneven >= WAVE.soft;
}
