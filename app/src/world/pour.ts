/**
 * Putting the images of the places together (docs/ui/design_world_engine.md §5.2), on the thread
 * that shows them, which is also the one that has the finger. They come drawn, as strips of pixels
 * (cast.ts), so this only copies: a little in each frame, and what nobody waits for stands back
 * while something moves. Worklets.
 */
import { FilterMode, MipmapMode, type SkImage } from '@shopify/react-native-skia';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { offscreen, STRIPS, type Offscreen } from './offscreen';
import { noteFills, type Fill } from './products';
import { moving, type Stage } from './stage';
import type { Cast } from './strips';

/** So much of a frame it takes, in ms: at rest, while something moves, and when the user looks at a bare wall. */
const REST_MS = 3, MOVING_MS = 1.5, BARE_MS = 5;
/** So long the work stands back for a finger or the camera. */
export const STAND_BACK_MS = 1000;
/** After a frame that came late it lets so many go by. */
const LATE = 1.6, PAUSE = 3;

/** So many strips are told of at once. */
const TOLD_AT = 12;

/** `now`: a place without a picture is in view. `soon`: the user waits for a change. `later`: nobody waits. */
export type Haste = 'now' | 'soon' | 'later';

export interface Job {
  haste: () => Haste;
  /** One strip. False when there is nothing left to do, or nothing yet. */
  step: () => boolean;
  done: () => boolean;
}
/** The UI thread's own: changed in place, never set. */
export interface Pours { jobs: (Job | null)[]; running: boolean; usual: number; last: number; stood: number; worked: boolean; pause: number; fills: Fill[] }
export const noPours = (): Pours => ({ jobs: [], running: false, usual: 0, last: 0, stood: 0, worked: false, pause: 0, fills: [] });

/** An image that is put together strip by strip. */
export interface Filling { done: boolean; image: SkImage | null; next: () => void; drop: () => void }

export function filling(cast: Cast): Filling {
  'worklet';
  const { at, px, strips } = cast;
  let target: Offscreen | null = null, i = 0;
  const f: Filling = { done: false, image: null, next: () => undefined, drop: () => { target?.done(); target = null; } };
  f.next = () => {
    target ??= offscreen(at.w * px, at.h * px);
    if (!target) {
      f.done = true;
      return;
    }
    const canvas = target.surface.getCanvas();
    do {
      const { y, image } = strips[i++];
      canvas.drawImageOptions(image, 0, y * px, FilterMode.Nearest, MipmapMode.None);
    } while (!STRIPS && i < strips.length);
    target.surface.flush();
    if (i < strips.length) return;
    f.image = target.image();
    target.done();
    target = null;
    f.done = true;
    // On the graphics side now; the pixels are not needed twice.
    for (const { image } of strips) image.dispose();
  };
  return f;
}

function pour(s: Stage, pours: SharedValue<Pours>, at: number) {
  'worklet';
  const p = pours.get(), gap = at - p.last;
  p.last = at;
  if (gap > 0) p.usual = p.usual ? Math.min(p.usual * 1.01, gap) : gap;
  if (p.worked && gap > LATE * p.usual) p.pause = PAUSE;
  else if (p.pause) p.pause--;
  p.worked = false;
  p.jobs = p.jobs.map((job) => (job?.done() ? null : job));
  const goal = s.goal.get(), order = [goal, ...p.jobs.map((_, i) => i).filter((i) => i !== goal)].filter((i) => p.jobs[i]);
  if (!order.length) {
    p.running = false;
    if (p.fills.length) scheduleOnRN(noteFills, p.fills);
    p.fills = [];
    return;
  }
  const busy = moving(s) || !!s.own.get().finger;
  if (!busy) p.stood = 0;
  else if (!p.stood) p.stood = at;
  // What the user looks at a bare wall for goes before everything, in whatever place it is.
  const bare = order.filter((i) => p.jobs[i]!.haste() === 'now');
  const start = performance.now();
  for (const i of bare.length ? bare : order) {
    const job = p.jobs[i]!, haste = job.haste();
    if (haste === 'later' && (p.pause || (busy && at - p.stood < STAND_BACK_MS))) continue;
    const most = haste === 'now' ? BARE_MS : busy ? MOVING_MS : REST_MS;
    let worked = false;
    while (!job.done()) {
      const from = performance.now();
      if (worked && from - start >= most) break;
      if (!job.step()) break;
      worked = true;
      p.fills.push({ from, to: performance.now(), moved: busy });
    }
    if (!worked) continue;
    // While speed is measured, at once: the test asks what went on.
    if (p.fills.length >= TOLD_AT || s.own.get().answers) {
      scheduleOnRN(noteFills, p.fills);
      p.fills = [];
    }
    p.worked = haste === 'later';
    break;
  }
  requestAnimationFrame((next) => pour(s, pours, next));
}

/** Gives a place its work, instead of the last. What of that is still wanted is for the new job to go on with. */
export function putJob(s: Stage, pours: SharedValue<Pours>, place: number, job: Job) {
  'worklet';
  const p = pours.get();
  while (p.jobs.length <= place) p.jobs.push(null);
  p.jobs[place] = job;
  if (p.running) return;
  p.running = true;
  p.last = 0;
  p.usual = 0;
  p.worked = false;
  p.pause = 0;
  requestAnimationFrame((at) => pour(s, pours, at));
}
