/**
 * What the UI thread does to show a place (docs/ui/design_world_engine.md §5.2, §5.3): it fills
 * what is wanted and not there yet, a strip at a time, keeps what is still right, and puts the
 * layers together. Worklets.
 */
import { FilterMode, MipmapMode, Skia, type SkImage, type SkPicture } from '@shopify/react-native-skia';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { offscreen } from './offscreen';
import type { Rect } from './painter';
import { filling, putJob, type Filling, type Pours } from './pour';
import { noteDrop } from './products';
import type { Stage } from './stage';
import { drawVeil } from './veil';

export interface Still { key: number; image: SkImage | null; picture: SkPicture; w: number; h: number; B: number }
export interface Look { stamp: string; image: SkImage | null; area: Rect; shade: SkImage | null; shadeAt: Rect | null; offset: { x: number; y: number } }
export type Looks = Record<string, Look>;
/** The layers, filled: what lies under the near things, the near things, the panes of the windows and what is seen through them. */
export interface Apart {
  stamp: string;
  near: { at: Rect; bare: SkImage; things: SkImage } | null;
  far: { at: Rect; holes: SkImage; panes: SkImage; views: { at: Rect; image: SkImage }[] } | null;
}
/** What is to be on show. */
export interface Wanted {
  /** Of the place, when this was wanted. */
  version: number;
  key: number; whole: boolean; picture: SkPicture; w: number; h: number; B: number; px: number;
  looks: (Omit<Look, 'image'> & { id: string; picture: SkPicture | null })[];
  depth: { stamp: string; near: { at: Rect; bare: SkPicture; mask: SkImage | null } | null; far: { at: Rect; view: SkPicture; views: Rect[]; mask: SkImage | null } | null } | null;
}
/** What is made for the layers, one after the other. */
interface Parts { stamp: string; bare?: SkImage; views: { at: Rect; image: SkImage }[]; things?: SkImage; seen?: SkImage; glass?: SkImage; panes?: SkImage; failed?: true }
/** The UI thread's own: what is filled, being filled, shown or not. Changed in place, never set. */
export interface Filled {
  still: Still | null; looks: Looks; apart: Apart | null; parts: Parts | null;
  /** The image being filled, by what it is of. It goes on for as long as that is wanted, whatever else changes. */
  now: { of: string; fill: Filling } | null;
  /** Pictures begun and given up since the last one that was finished. */
  lost: number;
  shown: number; told: number;
}

export const PLAIN = Skia.Paint();
/** Near and far canvases are on the screen this long before anything is taken out of the picture for them. */
const SURFACE_MS = 150;
interface Laid { image: SkImage; at: Rect }
/** A part of the page from images that lie over each other. */
function patch(at: Rect, px: number, layers: readonly Laid[]): SkImage | null {
  'worklet';
  const target = offscreen(at.w * px, at.h * px);
  if (!target) return null;
  const canvas = target.surface.getCanvas();
  for (const { image, at: on } of layers) canvas.drawImageRectOptions(image, Skia.XYWHRect(0, 0, image.width(), image.height()),
    Skia.XYWHRect((on.x - at.x) * px, (on.y - at.y) * px, on.w * px, on.h * px), FilterMode.Nearest, MipmapMode.None, PLAIN);
  target.surface.flush();
  const image = target.image();
  target.done();
  return image;
}

/** The near things or the panes of a window, for themselves: laid over what is under them they give the picture again. */
function veil(at: Rect, px: number, full: Laid, under: Laid, mask: SkImage, only: boolean): SkImage | null {
  'worklet';
  const target = offscreen(at.w * px, at.h * px);
  if (!target) return null;
  const ok = drawVeil(target.surface.getCanvas(), at, px, full, under, { image: mask, at }, only);
  target.surface.flush();
  const image = ok ? target.image() : null;
  target.done();
  return image;
}

/** Lets go of the images of layers nobody shows any more. What was drawn with them holds on to them for as long as it needs. */
export function letGoOf(old: Apart | null) {
  'worklet';
  for (const image of [old?.near?.bare, old?.near?.things, old?.far?.panes, ...(old?.far?.views ?? []).map((v) => v.image)]) image?.dispose();
}

/** So much larger do strips get each time a picture is given up unfinished, and at most. */
const PRESS = 2, PRESS_MOST = 8;

/** Fills what is wanted and not there yet, a strip at a time, and shows it as it gets ready. */
export function fillPlace(stage: Stage, pours: SharedValue<Pours>, index: number, filled: SharedValue<Filled>, still: SharedValue<Still | null>, looks: SharedValue<Looks>,
  apart: SharedValue<Apart | null>, ready: SharedValue<number>, wanted: Wanted, arrived: (key: number) => void, finished: (version: number) => void) {
  'worklet';
  const f = filled.get(), { key, w, h, B, px } = wanted, d = wanted.depth;
  let over = false;
  // What is on show may still be right although something else was begun meanwhile.
  if (still.get()?.key === key && f.still !== still.get()) {
    f.still?.image?.dispose();
    f.still = still.get();
  }
  const old = f.parts;
  if (old && old.stamp !== d?.stamp) {
    // Never put together, so nobody shows them.
    if (f.apart?.stamp !== old.stamp && apart.get()?.stamp !== old.stamp) for (const image of [old.bare, old.things, old.panes, ...old.views.map((v) => v.image)]) image?.dispose();
    f.parts = null;
  }
  if (d && !f.parts) f.parts = { stamp: d.stamp, views: [], ...((d.near && !d.near.mask) || (d.far && !d.far.mask) ? { failed: true } : {}) };
  /** Keeps the pressed looks and layers that are right for this picture, and lets the others go. */
  const sort = () => {
    const right: Looks = {}, on = looks.get();
    for (const { id, stamp } of wanted.looks) {
      const look = f.looks[id]?.stamp === stamp ? f.looks[id] : on[id]?.stamp === stamp ? on[id] : null;
      if (look) right[id] = look;
    }
    f.looks = right;
    const layers = apart.get(), stamp = d?.stamp;
    if (f.apart?.stamp !== stamp) f.apart = layers && layers.stamp === stamp ? layers : null;
  };
  const show = () => {
    if (f.shown !== key) return;
    sort();
    looks.set(f.looks);
    const before = apart.get();
    if (before === f.apart) return;
    apart.set(f.apart);
    letGoOf(before);
  };
  // The text of the new picture is put in place first; then both are shown in one turn.
  const tell = () => {
    if (f.told === key) return;
    f.told = key;
    scheduleOnRN(arrived, key);
  };
  const parts = () => (d && f.apart?.stamp !== d.stamp && f.still?.image && f.parts && !f.parts.failed ? f.parts : null);

  /** What to fill next: what it is of, the picture, the part of the page, and where it goes. Null: nothing. */
  const next = (): { of: string; picture: SkPicture; at: Rect; keep: (image: SkImage | null) => void } | null => {
    if (f.still?.key !== key) return {
      of: 'still ' + key, picture: wanted.picture, at: { x: 0, y: 0, w, h },
      keep: (image) => {
        if (f.still && f.still !== still.get()) f.still.image?.dispose();
        f.still = { key, image, picture: wanted.picture, w, h, B };
        if (!wanted.whole) tell();
      },
    };
    if (!wanted.whole) tell();
    for (const { id, picture, ...look } of wanted.looks) {
      if (f.looks[id]?.stamp === look.stamp) continue;
      const keep = (image: SkImage | null) => {
        f.looks = { ...f.looks, [id]: { ...look, image } };
        show();
      };
      if (picture) return { of: `look ${id} ${look.stamp}`, picture, at: look.area, keep };
      keep(null);
    }
    const p = parts();
    if (d?.near && p && !p.bare) return { of: 'bare ' + d.stamp, picture: d.near.bare, at: d.near.at, keep: (image) => { if (image) p.bare = image; else p.failed = true; } };
    if (d?.far && p && p.views.length < d.far.views.length) {
      const at = d.far.views[p.views.length];
      return { of: `view ${p.views.length} ${d.stamp}`, picture: d.far.view, at, keep: (image) => { if (image) p.views.push({ at, image }); else p.failed = true; } };
    }
    return null;
  };
  /** Puts the layers together from what is filled, one small image at a time. Null: there is nothing to put together. False: not yet. */
  const join = (): boolean | null => {
    const p = parts();
    if (!d || !p || !f.still?.image) return null;
    const { near, far } = d, whole: Laid = { image: f.still.image, at: { x: 0, y: 0, w, h } }, wall = near && p.bare ? { image: p.bare, at: near.at } : null;
    const made = (image: SkImage | null, keep: (image: SkImage) => void) => {
      // No memory or no shader for it: the place stays in one piece.
      if (image) keep(image);
      else p.failed = true;
      return true;
    };
    if (near && wall && !p.things) return made(veil(near.at, px, whole, wall, near.mask!, false), (image) => { p.things = image; });
    if (far && !p.panes) {
      if (!p.seen) return made(patch(far.at, px, p.views), (image) => { p.seen = image; });
      // The glass as it is without the things in front: what they throw on it, a lamp's light, goes with them.
      if (!p.glass) return made(patch(far.at, px, wall ? [whole, wall] : [whole]), (image) => { p.glass = image; });
      return made(veil(far.at, px, { image: p.glass, at: far.at }, { image: p.seen, at: far.at }, far.mask!, true), (image) => {
        p.panes = image;
        p.seen?.dispose();
        p.glass?.dispose();
      });
    }
    if (!ready.get() || performance.now() - ready.get() < SURFACE_MS) return false;
    f.apart = {
      stamp: d.stamp,
      near: near && { at: near.at, bare: p.bare!, things: p.things! },
      far: far && { at: far.at, holes: far.mask!, panes: p.panes!, views: p.views },
    };
    show();
    return true;
  };
  sort();
  // Begun for something that is no longer wanted.
  const wasStill = !!f.now?.of.startsWith('still ');
  const wants = [`still ${key}`, ...wanted.looks.map(({ id, stamp }) => `look ${id} ${stamp}`), ...(d ? [`bare ${d.stamp}`, ...(d.far?.views ?? []).map((_, i) => `view ${i} ${d.stamp}`)] : [])];
  if (f.now && !wants.includes(f.now.of)) {
    f.now.fill.drop();
    f.now = null;
    if (wasStill) {
      f.lost++;
      scheduleOnRN(noteDrop);
    }
  }
  putJob(stage, pours, index, {
    haste: () => {
      const front = stage.goal.get() === index;
      if (f.still?.key === key && !wanted.whole) return 'later';
      if (!f.shown) return front ? 'now' : 'later';
      return front && !wanted.whole ? 'soon' : 'later';
    },
    // Changed faster than it can be filled, it would never be seen.
    press: () => Math.min(PRESS_MOST, PRESS ** f.lost),
    done: () => over,
    step: (blocks) => {
      const job = next();
      if (!job) {
        const joined = join();
        if (joined !== null) return joined;
        tell();
        over = true;
        scheduleOnRN(finished, wanted.version);
        return false;
      }
      if (f.now?.of !== job.of) {
        f.now?.fill.drop();
        f.now = { of: job.of, fill: filling(job.picture, job.at, B, px) };
      }
      const { fill } = f.now;
      fill.next(blocks);
      if (fill.done) {
        f.now = null;
        if (job.of.startsWith('still ')) f.lost = 0;
        job.keep(fill.image);
      }
      return true;
    },
  });
  // A look or a layer more for the picture that is shown already.
  show();
}
