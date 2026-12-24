/**
 * Filling the images of the places (docs/ui/design_world_engine.md §5.2), on the thread that draws
 * them, which is also the one that has the finger. So an image is filled in strips, one a frame,
 * and what nobody waits for stands back while something moves. Worklets.
 */
import type { SkImage, SkPicture } from '@shopify/react-native-skia';
import { ClipOp, Skia } from '@shopify/react-native-skia';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { offscreen, STRIPS, type Offscreen } from './offscreen';
import type { Rect } from './painter';
import { noteFills, type Fill } from './products';
import { moving, type Stage } from './stage';

/** Blocks a strip has when nobody waits for it, at most and at least; at most while something moves; and when the user waits. */
const STRIP = 1600, STRIP_LEAST = 390, STRIP_MOVING = 800, STRIP_SOON = 6000;
/** So long the work stands back for a finger or the camera; then it goes on in smaller strips. */
export const STAND_BACK_MS = 1000;

/** So many strips are told of at once. */
const TOLD_AT = 12;

/** `now`: a place without a picture is in front. `soon`: the user waits for a change. `later`: nobody waits. Only at rest is anything done in one go. */
export type Haste = 'now' | 'soon' | 'later';

export interface Job {
  haste: () => Haste;
  /** Larger strips than others get, for one that was begun over and over: 1 is as usual. */
  press: () => number;
  /** One strip of at most so many blocks. False when there is nothing left to do, or nothing yet. */
  step: (blocks: number) => boolean;
  done: () => boolean;
}
/** The UI thread's own: changed in place, never set. */
export interface Pours { jobs: (Job | null)[]; running: boolean; blocks: number; usual: number; last: number; stood: number; worked: boolean; fills: Fill[] }
export const noPours = (): Pours => ({ jobs: [], running: false, blocks: STRIP, usual: 0, last: 0, stood: 0, worked: false, fills: [] });

/** An image that is filled strip by strip. */
export interface Filling { done: boolean; image: SkImage | null; next: (blocks: number) => void; drop: () => void }

export function filling(picture: SkPicture, area: Rect, B: number, px: number): Filling {
  'worklet';
  let target: Offscreen | null = null, row = 0;
  const f: Filling = { done: false, image: null, next: () => undefined, drop: () => { target?.done(); target = null; } };
  f.next = (blocks) => {
    target ??= offscreen(area.w * px, area.h * px);
    if (!target) {
      f.done = true;
      return;
    }
    const rows = STRIPS ? Math.min(area.h - row, Math.max(2, Math.floor(blocks / area.w))) : area.h;
    const canvas = target.surface.getCanvas();
    canvas.save();
    canvas.clipRect(Skia.XYWHRect(0, row * px, area.w * px, rows * px), ClipOp.Intersect, false);
    canvas.scale(px / B, px / B);
    canvas.translate(-area.x * B, -area.y * B);
    canvas.drawPicture(picture);
    canvas.restore();
    target.surface.flush();
    row += rows;
    if (row < area.h) return;
    f.image = target.image();
    target.done();
    target = null;
    f.done = true;
  };
  return f;
}

/** The size of the next strip, from how the last one was borne: a frame that came late halves it. */
export function nextStrip(blocks: number, gap: number, usual: number): number {
  'worklet';
  return gap > 1.6 * usual ? Math.max(STRIP_LEAST, blocks / 2) : Math.min(STRIP, blocks * 1.15);
}

function pour(s: Stage, pours: SharedValue<Pours>, at: number) {
  'worklet';
  const p = pours.get(), gap = at - p.last;
  p.last = at;
  if (gap > 0) p.usual = p.usual ? Math.min(p.usual * 1.01, gap) : gap;
  if (p.worked) p.blocks = nextStrip(p.blocks, gap, p.usual);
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
  for (const i of order) {
    const job = p.jobs[i]!, haste = job.haste(), from = performance.now();
    if (haste === 'later' && busy && at - p.stood < STAND_BACK_MS) continue;
    let worked = false;
    if (haste === 'now' && !busy) while (!job.done() && job.haste() === 'now' && job.step(Infinity)) worked = true;
    else worked = job.step(haste !== 'later' ? STRIP_SOON : (busy ? Math.min(STRIP_MOVING, p.blocks) : p.blocks) * job.press());
    if (!worked) continue;
    p.fills.push({ from, to: performance.now(), moved: busy });
    // While it is tested, at once: the test asks what went on.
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
  requestAnimationFrame((at) => pour(s, pours, at));
}
