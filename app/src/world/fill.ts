/**
 * What the UI thread does to show a place (docs/ui/design_world_engine.md §5.2, §5.3): it puts
 * together what is wanted and not there yet, a strip at a time, and keeps what is still right.
 * Worklets.
 */
import { Skia, type SkImage, type SkPicture } from '@shopify/react-native-skia';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { Rect } from './painter';
import { filling, putJob, type Filling, type Pours } from './pour';
import { noteDrop } from './products';
import type { Stage } from './stage';
import { dropCast, type Cast } from './strips';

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
  /** Nobody sees it yet, but the user waits for it: a page on its way in. */
  soon?: boolean;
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
  now: { of: string; id: number; fill: Filling } | null;
  shown: number; told: number;
  /** What was handed over to be put together and is not yet, by what it is of. */
  owed: Record<string, Cast>;
  /** Which call it is being put together for: only the last one goes on. */
  turn: number;
}
export const nothingFilled = (): Filled => ({ still: null, looks: {}, apart: null, parts: null, now: null, shown: 0, told: 0, owed: {}, turn: 0 });

export const PLAIN = Skia.Paint();
const STILL = { x: 0, y: 0 };
/** Near and far canvases are on the screen this long before anything is taken out of the picture for them. */
const SURFACE_MS = 150;

/** Lets go of the images of layers nobody shows any more. What was drawn with them holds on to them for as long as it needs. */
export function letGoOf(old: Apart | null) {
  'worklet';
  for (const image of [old?.near?.bare, old?.near?.things, old?.far?.panes, ...(old?.far?.views ?? []).map((v) => v.image)]) image?.dispose();
}

/** The images of `old` that none of `kept` shows go at once: the garbage collector does not know how large they are. */
export function letLooksGo(old: Looks, ...kept: Looks[]) {
  'worklet';
  const stay = kept.flatMap((looks) => Object.values(looks).map((l) => l.image));
  for (const { image } of Object.values(old)) if (image && !stay.includes(image)) image.dispose();
}
/** Nobody shows the place any more: everything of it on the graphics side goes. */
export function emptyPlace(filled: SharedValue<Filled>, still: SharedValue<Still | null>, looks: SharedValue<Looks>, apart: SharedValue<Apart | null>, whole: SharedValue<number>) {
  'worklet';
  const f = filled.get(), on = still.get(), layers = apart.get(), seen = looks.get();
  whole.set(0);
  still.set(null);
  looks.set({});
  apart.set(null);
  f.now?.fill.drop();
  for (const cast of Object.values(f.owed)) dropCast(cast);
  letLooksGo(f.looks, seen);
  letLooksGo(seen);
  if (f.parts && f.parts.stamp !== layers?.stamp && f.parts.stamp !== f.apart?.stamp) for (const image of Object.values(f.parts.made)) image.dispose();
  if (f.apart !== layers) letGoOf(f.apart);
  letGoOf(layers);
  if (f.still !== on) f.still?.image?.dispose();
  on?.image?.dispose();
  f.still = f.apart = f.parts = f.now = null;
  f.looks = {};
  f.owed = {};
  f.shown = f.told = 0;
  f.turn++;
}

/** Shows the still picture that was put together, with its looks and layers. Whether it was the one of `key`. */
export function showStill(filled: SharedValue<Filled>, still: SharedValue<Still | null>, looks: SharedValue<Looks>, apart: SharedValue<Apart | null>, key: number): boolean {
  'worklet';
  const f = filled.get();
  if (f.still?.key !== key) return false;
  const old = still.get(), seen = looks.get(), layers = apart.get();
  f.shown = key;
  still.set(f.still);
  looks.set(f.looks);
  letLooksGo(seen, f.looks);
  if (layers !== f.apart) {
    apart.set(f.apart);
    letGoOf(layers);
  }
  // What was drawn with it holds on to it for as long as it needs.
  if (old && old !== f.still) old.image?.dispose();
  return true;
}

/** Puts together what is wanted and not there yet, a strip at a time, and shows it as it gets ready. */
export function fillPlace(stage: Stage, pours: SharedValue<Pours>, index: number, filled: SharedValue<Filled>, still: SharedValue<Still | null>, looks: SharedValue<Looks>,
  apart: SharedValue<Apart | null>, ready: SharedValue<number>, wanted: Wanted, arrived: (key: number) => void, finished: (version: number) => void) {
  'worklet';
  const f = filled.get(), { key, w, h, B } = wanted, d = wanted.depth, mine = ++f.turn;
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
    const was = f.looks;
    f.looks = right;
    letLooksGo(was, right, on);
    const layers = apart.get(), stamp = d?.stamp;
    if (f.apart?.stamp !== stamp) f.apart = layers && layers.stamp === stamp ? layers : null;
  };
  const show = () => {
    if (f.shown !== key) return;
    sort();
    const seen = looks.get();
    looks.set(f.looks);
    letLooksGo(seen, f.looks);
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
        const was = f.looks;
        f.looks = { ...was, [id]: { ...look, image } };
        letLooksGo(was, f.looks, looks.get());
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
  // Strips nobody puts together any more go at once: a screen of them is ten megabytes.
  const owed: Record<string, Cast> = {};
  const owe = (of: string, cast: Cast | null, there: boolean) => {
    if (!cast) return;
    if (there) dropCast(cast);
    else owed[of] = cast;
  };
  owe(`still ${key}`, wanted.cast, f.still?.key === key);
  for (const { id, stamp, cast } of wanted.looks) owe(`look ${id} ${stamp}`, cast, f.looks[id]?.stamp === stamp);
  for (const { name, cast } of pieces) owe(`${name} ${d!.stamp}`, cast, f.apart?.stamp === d!.stamp || !!f.parts?.made[name]);
  for (const [of, cast] of Object.entries(f.owed)) if (owed[of]?.id !== cast.id && f.now?.id !== cast.id) dropCast(cast);
  f.owed = owed;
  putJob(stage, pours, index, {
    haste: () => {
      if (!f.shown || wanted.soon) return wanted.soon || Math.abs(stage.at.get() - index) < 1 ? 'now' : 'later';
      return f.still?.key !== key && stage.goal.get() === index && !wanted.whole ? 'soon' : 'later';
    },
    done: () => over || f.turn !== mine,
    step: () => {
      if (f.turn !== mine) return false;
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
        f.now = { of: job.of, id: job.cast.id, fill: filling(job.cast) };
      }
      const { fill, id: done } = f.now;
      fill.next();
      if (fill.done) {
        f.now = null;
        // Made anew meanwhile, and not needed after all.
        if (f.owed[job.of] && f.owed[job.of].id !== done) dropCast(f.owed[job.of]);
        delete f.owed[job.of];
        job.keep(fill.image);
      }
      return true;
    },
  });
  // A look or a layer more for the picture that is shown already.
  show();
}
