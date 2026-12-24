/**
 * What the UI thread does to show a place (docs/ui/design_world_engine.md §5.2, §5.3): it puts
 * together what is wanted and not there yet, a strip at a time, and keeps what is still right.
 * Worklets.
 */
import { Skia, type SkImage, type SkPicture } from '@shopify/react-native-skia';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { Cast } from './cast';
import type { Rect } from './painter';
import { filling, putJob, type Filling, type Pours } from './pour';
import { noteDrop } from './products';
import type { Stage } from './stage';

export interface Still { key: number; image: SkImage | null; picture: SkPicture; w: number; h: number; B: number }
export interface Look { stamp: string; image: SkImage | null; area: Rect; shade: SkImage | null; shadeAt: Rect | null; offset: { x: number; y: number } }
export type Looks = Record<string, Look>;
/** The layers: what lies under the near things, the near things, the panes of the windows and what is seen through them. */
export interface Apart {
  stamp: string;
  near: { at: Rect; bare: SkImage; things: SkImage } | null;
  far: { at: Rect; holes: SkImage; panes: SkImage; views: { at: Rect; image: SkImage }[] } | null;
}
/** What is to be on show. */
export interface Wanted {
  /** Of the place, when this was wanted. */
  version: number;
  key: number; whole: boolean; picture: SkPicture; w: number; h: number; B: number;
  /** The still picture, drawn; without memory for that it is drawn directly (§7.2). */
  cast: Cast | null;
  looks: (Omit<Look, 'image'> & { id: string; cast: Cast | null })[];
  depth: { stamp: string; near: { bare: Cast; things: Cast } | null; far: { holes: SkImage; panes: Cast; views: Cast[] } | null } | null;
}
/** What of the layers is put together already, by name. */
interface Parts { stamp: string; made: Record<string, SkImage>; failed?: true }
/** The UI thread's own: what is there, being put together, shown or not. Changed in place, never set. */
export interface Filled {
  still: Still | null; looks: Looks; apart: Apart | null; parts: Parts | null;
  /** The image being put together, by what it is of. It goes on for as long as that is wanted, whatever else changes. */
  now: { of: string; fill: Filling } | null;
  shown: number; told: number;
}
export const nothingFilled = (): Filled => ({ still: null, looks: {}, apart: null, parts: null, now: null, shown: 0, told: 0 });

export const PLAIN = Skia.Paint();
const STILL = { x: 0, y: 0 };
/** Near and far canvases are on the screen this long before anything is taken out of the picture for them. */
const SURFACE_MS = 150;

/** Lets go of the images of layers nobody shows any more. What was drawn with them holds on to them for as long as it needs. */
export function letGoOf(old: Apart | null) {
  'worklet';
  for (const image of [old?.near?.bare, old?.near?.things, old?.far?.panes, ...(old?.far?.views ?? []).map((v) => v.image)]) image?.dispose();
}

/** Puts together what is wanted and not there yet, a strip at a time, and shows it as it gets ready. */
export function fillPlace(stage: Stage, pours: SharedValue<Pours>, index: number, filled: SharedValue<Filled>, still: SharedValue<Still | null>, looks: SharedValue<Looks>,
  apart: SharedValue<Apart | null>, ready: SharedValue<number>, wanted: Wanted, arrived: (key: number) => void, finished: (version: number) => void) {
  'worklet';
  const f = filled.get(), { key, w, h, B } = wanted, d = wanted.depth;
  let over = false;
  // What is on show may still be right although something else was begun meanwhile.
  if (still.get()?.key === key && f.still !== still.get()) {
    f.still?.image?.dispose();
    f.still = still.get();
  }
  const old = f.parts;
  if (old && old.stamp !== d?.stamp) {
    // Never put together, so nobody shows them.
    if (f.apart?.stamp !== old.stamp && apart.get()?.stamp !== old.stamp) for (const image of Object.values(old.made)) image.dispose();
    f.parts = null;
  }
  if (d && !f.parts) f.parts = { stamp: d.stamp, made: {} };
  /**
   * Keeps the pressed looks and layers that are right for this picture, and lets the others go. A control
   * whose look is not there yet has its shade: it answers a finger from the first moment it is seen.
   */
  const sort = () => {
    const right: Looks = {}, on = looks.get();
    for (const { id, cast, ...look } of wanted.looks) {
      const { stamp } = look, there = f.looks[id]?.stamp === stamp ? f.looks[id] : on[id]?.stamp === stamp ? on[id] : null;
      right[id] = there ?? { ...look, stamp: cast ? '' : stamp, image: null, offset: STILL };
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
  /** The layers in the order they are put together. */
  const pieces: { name: string; cast: Cast }[] = d ? [
    ...(d.near ? [{ name: 'bare', cast: d.near.bare }, { name: 'things', cast: d.near.things }] : []),
    ...(d.far ? [{ name: 'panes', cast: d.far.panes }, ...d.far.views.map((cast, i) => ({ name: 'view ' + i, cast }))] : []),
  ] : [];

  /** What to put together next: what it is of, its strips, and where it goes. Null: nothing. */
  const next = (): { of: string; cast: Cast; keep: (image: SkImage | null) => void } | null => {
    if (f.still?.key !== key) {
      const keep = (image: SkImage | null) => {
        if (f.still && f.still !== still.get()) f.still.image?.dispose();
        f.still = { key, image, picture: wanted.picture, w, h, B };
        if (!wanted.whole) tell();
      };
      if (wanted.cast) return { of: 'still ' + key, cast: wanted.cast, keep };
      keep(null);
    }
    if (!wanted.whole) tell();
    for (const { id, cast, ...look } of wanted.looks) {
      if (f.looks[id]?.stamp === look.stamp) continue;
      const keep = (image: SkImage | null) => {
        f.looks = { ...f.looks, [id]: { ...look, image } };
        show();
      };
      if (cast) return { of: `look ${id} ${look.stamp}`, cast, keep };
      keep(null);
    }
    const p = parts();
    if (d && p) for (const { name, cast } of pieces) {
      // Without memory for it the place stays in one piece.
      if (!p.made[name]) return { of: `${name} ${d.stamp}`, cast, keep: (image) => { if (image) p.made[name] = image; else p.failed = true; } };
    }
    return null;
  };
  /** Shows the layers once their canvases are there. Null: there is nothing to show. False: not yet. */
  const join = (): boolean | null => {
    const p = parts();
    if (!d || !p) return null;
    if (!ready.get() || performance.now() - ready.get() < SURFACE_MS) return false;
    const { bare, things, panes } = p.made, { near, far } = d;
    f.apart = {
      stamp: d.stamp,
      near: near && { at: near.bare.at, bare, things },
      far: far && { at: far.panes.at, holes: far.holes, panes, views: far.views.map(({ at }, i) => ({ at, image: p.made['view ' + i] })) },
    };
    show();
    return true;
  };
  sort();
  // Begun for something that is no longer wanted.
  const wasStill = !!f.now?.of.startsWith('still ');
  const wants = [`still ${key}`, ...wanted.looks.map(({ id, stamp }) => `look ${id} ${stamp}`), ...pieces.map(({ name }) => `${name} ${d?.stamp}`)];
  if (f.now && !wants.includes(f.now.of)) {
    f.now.fill.drop();
    f.now = null;
    if (wasStill) scheduleOnRN(noteDrop);
  }
  putJob(stage, pours, index, {
    haste: () => {
      if (!f.shown) return Math.abs(stage.at.get() - index) < 1 ? 'now' : 'later';
      return f.still?.key !== key && stage.goal.get() === index && !wanted.whole ? 'soon' : 'later';
    },
    done: () => over,
    step: () => {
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
        f.now = { of: job.of, fill: filling(job.cast) };
      }
      const { fill } = f.now;
      fill.next();
      if (fill.done) {
        f.now = null;
        job.keep(fill.image);
      }
      return true;
    },
  });
  // A look or a layer more for the picture that is shown already.
  show();
}
