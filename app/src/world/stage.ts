/**
 * The part of the world engine that lives on the UI thread
 * (docs/ui/design_world_engine.md §4.4, §4.5, §5.4, §5.6): the camera, what is
 * under the finger and how it answers, the water drop of the bar, her way from
 * place to place and the moment her home lights up. Nothing here waits for the JS thread; it is told
 * afterwards what was tapped and where the camera came to rest.
 */
import { useState } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { dropUnder, landing, rubber } from './camera';
import { hiddenBy, type Veil } from './doubt';
import type { Control } from './place';
import type { Glow } from './herLight';
import { between, figure, poseOf, reachable, stepFigure, type Figure, type Pose, type Spots } from './figure';
import { clamp, mix, spring, step, type Spring } from './springs';
import { uncovered, type Origin } from './wave';

/** Held this long, or lifted as a tap, a control sinks; a swipe across it only dims it. */
export const SINK_MS = 40;
/** A tap shorter than this still shows its sunk look this long. */
const SUNK_MS = 70;
/**
 * A sunk look lasts at least this long, whatever ends it. One of a single frame is hardly seen, and
 * when a picture changes in two frames running Android may show the second at once, without its text.
 */
const SUNK_LEAST_MS = 50;
/** Travel, in points, that makes a touch a drag. */
export const SLOP_PT = 8;
/** Faster than this, in places per second, the world counts as moving: a touch catches it. */
const MOVING = 0.05;

/** Blocks she is wide. */
export const HER_WIDE = 21;

/** How long her home takes to light up, in seconds. */
export const LIGHT_S = 0.62;
/** What `light` is once that is over. */
export const LIT = 1e6;
/** The places are drawn this long before they are uncovered: a new canvas shows its first picture a few frames late. */
const DRAWN_MS = 90;
/** Longer than this nobody is kept waiting, whatever is still missing. */
export const SHUT_MOST_MS = 8000;

export interface Press { place: number; id: string; sunk: boolean; at: number; /** When it sank. */ since?: number }
export interface Tap { place: number; id: string; x: number; y: number }
interface Finger { id: number; x: number; y: number; mode: 'none' | 'camera' | 'her'; /** Held so long that lifting it is no tap. */ long?: boolean; /** She is on her way with it. */ carried?: boolean; /** Where the camera was when it was taken, and where it was going. */ from: number; goal: number; place: number; control: string | null; trail: { x: number; at: number }[] }

/** `at` is when it was asked for, `drawn` when the drawing of its answer was ready to go to the display; both on the display's clock. */
export interface Answer { at: number; drawn: number }
/** What the speed test reads (§7.1). An answer is only noted when there was something to see. */
export interface Answers {
  press: Answer[]; move: Answer[];
  /** The frames of this thread, for where the system keeps no record of its own. */
  ticks: number[];
  /** How long a room without a picture was in view, in ms. */
  blank: number;
}
export const noAnswers = (): Answers => {
  'worklet';
  return { press: [], move: [], ticks: [], blank: 0 };
};
/** More is not kept: somebody forgot to end the recording. */
const MOST_TICKS = 100_000;

/** `depth`: how much farther than the wall the near things move, and how much less the far ones, as a part of the way. */
export interface Feel { response: number; reduced: boolean; depth: number }

/** Everything drawn or decided on the UI thread. JS writes only what the comments say. */
export interface Stage {
  /** Where the user is looking: 0 the first place, 1.5 halfway to the third. */
  at: SharedValue<number>;
  /** The water drop's two ends, in places. */
  head: SharedValue<number>;
  tail: SharedValue<number>;
  press: SharedValue<Press | null>;
  /**
   * The control whose text is down. It follows `press` a frame behind what is set while a frame is
   * made: Android shows a changed picture one frame after a view that was moved with it.
   */
  carried: SharedValue<{ place: number; id: string } | null>;
  /** Her figure. */
  her: SharedValue<Pose>;
  /** JS: the light on her in each place. */
  glows: SharedValue<(Glow | null)[]>;
  /** Where a finger holds her, in points of the screen: her corner. */
  grab: SharedValue<{ x: number; y: number } | null>;
  /** How far she has got out of the way of a page that scrolls, 0 to 1. */
  duck: SharedValue<number>;
  /** JS: whether she can be touched, and in which places she can be carried off. */
  hers: SharedValue<{ there: boolean; loose: boolean[] }>;
  /** JS: places that are pages of their own, with controls and scrolling of their own. */
  hosted: SharedValue<boolean[]>;
  /** The place that is in front, or the one the camera is going to. */
  goal: SharedValue<number>;
  /** JS: the controls of each place, in blocks. */
  controls: SharedValue<Control[][]>;
  /** Where she stands in each place, in points of its page; nowhere in Chat. `come` changes it. */
  spots: SharedValue<Spots>;
  /** Seconds since her home began to light up: below 0 while it is covered, `LIT` when that is over. */
  light: SharedValue<number>;
  /** Where the light began. */
  wave: SharedValue<Origin>;
  /** How far the bar has come up: 0 below the screen, 1 in its place. */
  bar: SharedValue<number>;
  /** What says of each place whether it is there to be seen and touched; none for a place without a picture of its own. */
  veils: readonly Veil[];
  /** How far each place is scrolled, in points. */
  scrolls: readonly SharedValue<number>[];
  /** JS: how far from the edge of its place each page begins, in points; it stands in the middle of a wide screen. */
  insets: SharedValue<number[]>;
  /** JS: how it moves. */
  feel: SharedValue<Feel>;
  /**
   * The UI thread's own. It is changed in place and never set, so nothing that reads it is
   * drawn again for it.
   */
  own: SharedValue<{ her: Figure; cam: Spring; head: Spring; tail: Spring; held: boolean; running: boolean; last: number; finger: Finger | null; release: number; settled: number; /** Only while speed is measured. */ answers: Answers | null; /** When the camera was sent somewhere, until it has moved. */ asked: number | null; shownPress: number; /** When each place was first shown. */ there: number[]; bar: Spring; /** While her home is covered: since when, how many places have a picture of their own, and since when the one in front is there. */ shut: { from: number; rooms: number; ready: number; /** Everything was shown before: it is uncovered without ado. */ known: boolean } | null; /** When it was uncovered, and how many places were missing then. */ litAt: number; lacking: number; /** Places that cannot be shown. Nobody waits for them, but they are not there. */ without: boolean[]; /** Asked for while it was covered. */ later: number | null; /** The last tap, and whether the page it opens is still being made: until then the control stays down. */ tapped: { place: number; id: string; at: number } | null; keep: boolean; /** The page was left: nothing moves any more. */ gone: boolean }>;
  /** Points. Set once per layout. */
  size: SharedValue<{ w: number; h: number; B: number; count: number; rtl: boolean }>;
  /** `lit`: her home is uncovered, so many ms after it was opened. */
  told: {
    tap: (tap: Tap) => void; settled: (place: number) => void; lit: (ms: number) => void;
    /** She was touched, held, or put down with her middle there. */
    her: (what: 'tap' | 'hold' | 'lift' | 'drop', place: number, x: number, y: number) => void;
    /** A long press on a cell of a place, and its end. */
    hold: (place: number, x: number, y: number) => void; letGo: () => void;
  };
}

/** The most places her home has: the bar's slots and Chat. */
export const MOST_PLACES = 5;

/** `rooms`: how many of the places have a picture of their own. `known`: they were all shown before. `front`: the place it opens on. */
export function useStage(count: number, told: Stage['told'], rooms: number, known: boolean, front: number, veils: readonly Veil[]): Stage {
  const a = useSharedValue(0), b = useSharedValue(0), c = useSharedValue(0), d = useSharedValue(0), e = useSharedValue(0);
  const values = {
    at: useSharedValue(front),
    head: useSharedValue(front),
    tail: useSharedValue(front),
    grab: useSharedValue<{ x: number; y: number } | null>(null),
    duck: useSharedValue(0),
    glows: useSharedValue<(Glow | null)[]>([]),
    hers: useSharedValue<{ there: boolean; loose: boolean[] }>({ there: true, loose: [] }),
    hosted: useSharedValue<boolean[]>([]),
    press: useSharedValue<Press | null>(null),
    carried: useSharedValue<{ place: number; id: string } | null>(null),
    insets: useSharedValue<number[]>([]),
    her: useSharedValue<Pose>(poseOf(figure(front))),
    spots: useSharedValue<Spots>([]),
    light: useSharedValue(-1),
    wave: useSharedValue<Origin>({ place: front, x: 0, y: 0 }),
    bar: useSharedValue(0),
    goal: useSharedValue(front),
    controls: useSharedValue<Control[][]>([]),
    feel: useSharedValue<Feel>({ response: 0.42, reduced: false, depth: 0 }),
    own: useSharedValue<ReturnType<Stage['own']['get']>>({
      her: figure(front), cam: spring(front, 0.42), head: spring(front, 0.3), tail: spring(front, 0.5, 0.12),
      held: false, running: false, last: 0, finger: null, release: 0, settled: front, answers: null, asked: null, shownPress: 0, there: [],
      bar: spring(0, 0.5, 0.1), shut: { from: 0, rooms, ready: 0, known }, litAt: 0, lacking: 0, without: [], later: null, tapped: null, keep: false, gone: false,
    }),
    size: useSharedValue({ w: 1, h: 1, B: 3, count, rtl: false }),
  };
  // The shared values keep their identity, so the stage is one object for the page's life.
  const [stage] = useState<Stage>(() => ({ ...values, scrolls: [a, b, c, d, e], veils, told }));
  return stage;
}

// A worklet takes what it calls with it when it is defined, so each stands below what it uses.

/** The place `x` points from the left edge of the screen lies in, and where on its page. */
function under(s: Stage, x: number): { place: number; x: number } {
  'worklet';
  const { w, count, rtl } = s.size.get();
  const line = s.at.get() + (rtl ? w - x : x) / w;
  const place = clamp(Math.floor(line), 0, count - 1);
  const inside = (line - place) * w;
  return { place, x: (rtl ? w - inside : inside) - (s.insets.get()[place] ?? 0) };
}

/** The topmost control at a point of a place, in blocks. */
export function pick(controls: readonly Control[] | undefined, x: number, y: number): Control | null {
  'worklet';
  let best: Control | null = null;
  for (const c of controls ?? []) {
    if (x < c.x || y < c.y || x >= c.x + c.w || y >= c.y + c.h) continue;
    if (!best || c.rank >= best.rank) best = c;
  }
  return best;
}

/** A room is in view when at least a little of it is. */
const IN_VIEW = 0.98;

/** The look of a press has been drawn, sunk or only darkened; told by what draws it, afterwards. */
export function pressShown(own: Stage['own'], p: Press) {
  'worklet';
  const o = own.get();
  if (p.at === o.shownPress) return;
  o.shownPress = p.at;
  o.answers?.press.push({ at: p.at, drawn: performance.now() });
}

/** Whether the world still moves. */
export function moving(s: Stage): boolean {
  'worklet';
  const { cam, held } = s.own.get();
  return held || Math.abs(cam.v) > MOVING || Math.abs(cam.to - cam.x) > 0.02;
}

/** Her figure on the screen, in points: her feet's ground, how far above it she is, and how she holds herself. Not seen while she has no spot at all. */
export function whereSheIs(s: Pick<Stage, 'her' | 'at' | 'spots' | 'size' | 'scrolls' | 'grab'>): { x: number; y: number; z: number; squash: number; tilt: number; o: number } {
  'worklet';
  const held = s.grab.get();
  if (held) return { ...held, z: 0, squash: 0, tilt: 0, o: 1 };
  const { q, dx, dy, z, squash, tilt } = s.her.get(), spots = s.spots.get(), { w, rtl } = s.size.get();
  const on = between(spots, q);
  if (!on) return { x: 0, y: 0, z: 0, squash: 0, tilt: 0, o: 0 };
  const { a, b, f } = on, from = spots[a]!, to = spots[b]!;
  // Where she has no spot at the end of the line she stays at the last she has.
  const line = mix(a, b, f), down = f * f * (3 - 2 * f);
  return {
    x: mix(from.x, to.x, f) + (line - s.at.get()) * w * (rtl ? -1 : 1) + dx,
    y: mix(from.y - (from.fixed ? 0 : s.scrolls[a].get()), to.y - (to.fixed ? 0 : s.scrolls[b].get()), down) + dy,
    z, squash, tilt: rtl ? -tilt : tilt, o: 1,
  };
}

/** How far the near things of a place stand aside, in points; the far ones as far the other way. */
export function aside(s: Pick<Stage, 'at' | 'size' | 'feel'>, place: number): number {
  'worklet';
  const { w, rtl } = s.size.get();
  return clamp(place - s.at.get(), -1, 1) * w * s.feel.get().depth * (rtl ? -1 : 1);
}

/** So much of her is out of the screen where she stands in a place: she may peek in from an edge. */
function peek(s: Stage, place: number): number {
  'worklet';
  const { w, B } = s.size.get(), spot = s.spots.get()[place];
  return spot ? Math.max(0, -spot.x, spot.x + HER_WIDE * B - w) : 0;
}
/** Whether all of her is on the screen when she is at `q` on the line, or as much as of her in the places she is between. */
function inView(s: Stage, q: number): boolean {
  'worklet';
  const { w, B, rtl } = s.size.get(), spots = s.spots.get(), on = between(spots, q);
  if (!on) return false;
  const x = mix(spots[on.a]!.x, spots[on.b]!.x, on.f) + (mix(on.a, on.b, on.f) - s.at.get()) * w * (rtl ? -1 : 1);
  const out = Math.max(peek(s, on.a), peek(s, on.b));
  return x >= -out && x <= w - HER_WIDE * B + out;
}
/** How far from `goal` she may be on one side of it (-1, 1) before a part of her is out of view. Without a limit when she comes from outside. */
function roomFor(s: Stage, goal: number, side: number): number {
  'worklet';
  if (!s.own.get().her.seen || !inView(s, goal)) return Infinity;
  let near = 0, far = 1.5;
  for (let i = 0; i < 12; i++) {
    const half = (near + far) / 2;
    if (inView(s, goal + side * half)) near = half;
    else far = half;
  }
  return near;
}

/** While her home is covered: whether the place in front is there, and the light comes on. True as long as this wants frames. */
function lightUp(s: Stage, now: number, dt: number): boolean {
  'worklet';
  const own = s.own.get(), { shut } = own, { reduced } = s.feel.get();
  if (shut) {
    if (!shut.from) shut.from = now;
    let lacking = 0;
    for (let i = 0; i < shut.rooms; i++) if (!own.there[i]) lacking++;
    // It lights up in the place in front; the others are made while the user looks at that one.
    const front = s.goal.get(), there = front >= shut.rooms || !!own.there[front] || !!own.without[front];
    if (there && !shut.ready) shut.ready = now;
    if (!(shut.ready && now - shut.ready >= DRAWN_MS) && now - shut.from < SHUT_MOST_MS) return true;
    own.shut = null;
    own.litAt = now;
    own.lacking = lacking;
    const place = s.goal.get(), her = whereSheIs(s), { w, h, B } = s.size.get(), half = (HER_WIDE * B) / 2;
    s.wave.set(her.o ? { place, x: her.x + half, y: her.y + 1.3 * half } : { place, x: w / 2, y: h / 3 });
    s.light.set(reduced || shut.known ? LIT : 0);
    if (reduced || shut.known) own.bar.x = 1;
    scheduleOnRN(s.told.lit, now - shut.from);
    if (own.later !== null) {
      own.cam.to = own.later;
      s.goal.set(own.later);
      own.later = null;
    }
  } else if (s.light.get() < LIT) {
    const next = s.light.get() + dt;
    s.light.set(next > LIGHT_S ? LIT : next);
  }
  own.bar.to = 1;
  const rising = step(own.bar, dt);
  if (s.bar.get() !== own.bar.x) s.bar.set(own.bar.x);
  return rising || s.light.get() < LIT;
}

/** The control whose page is being made stays down until that is there; any other goes up as ever. */
function stays(s: Stage, p: { place: number; id: string }): boolean {
  'worklet';
  const { keep, tapped } = s.own.get();
  return keep && !!tapped && tapped.place === p.place && tapped.id === p.id;
}

/** One frame. It asks for the next only while something moves. */
function run(s: Stage) {
  'worklet';
  const own = s.own.get(), now = performance.now(), dt = (now - own.last) / 1000, { answers } = own;
  own.last = now;
  if (answers && answers.ticks.length < MOST_TICKS) answers.ticks.push(now);
  if (own.gone) {
    own.running = false;
    return;
  }
  const { response, reduced } = s.feel.get();
  own.cam.response = response;
  let busy = lightUp(s, now, dt);
  busy = busy || own.held;
  if (!own.held) busy = step(own.cam, dt) || busy;
  if (own.asked !== null && own.cam.x !== s.at.get()) {
    answers?.move.push({ at: own.asked, drawn: now });
    own.asked = null;
  }
  s.at.set(own.cam.x);
  s.veils.forEach(({ doubt }, i) => {
    // What may be outdated was let stand while it was looked at. Nobody comes back to it.
    if (doubt.get().hide === 1 && Math.abs(own.cam.x - i) >= 1) doubt.set({ ...doubt.get(), hide: 2 });
  });

  const { count } = s.size.get(), hosted = s.hosted.get();
  if (answers && !own.shut && s.veils.some((veil, i) => Math.abs(own.cam.x - i) < IN_VIEW && !hosted[i] && hiddenBy(veil))) answers.blank += 1000 * dt;
  if (own.held) {
    const [head, tail] = dropUnder(clamp(own.cam.x, 0, count - 1), own.cam.x < (own.finger?.from ?? own.cam.to));
    own.head.to = head;
    own.tail.to = tail;
    own.head.response = own.tail.response = 0.1;
  } else {
    own.head.to = own.tail.to = own.cam.to;
    own.head.response = response * 0.72;
    own.tail.response = response * 1.2;
  }
  busy = step(own.head, dt) || busy;
  busy = step(own.tail, dt) || busy;
  const was = s.her.get(), spot = reachable(s.spots.get(), own.cam.x), still = own.her.way.x === spot && !own.her.way.v, walks = stepFigure(own.her, spot, still ? Infinity : roomFor(s, spot, -1), still ? Infinity : roomFor(s, spot, 1), own.held, !!own.shut && !own.shut.known, reduced, dt);
  own.her.seen = inView(s, own.her.way.x);
  busy = walks || busy;
  if (walks || was.q !== own.her.way.x || was.z || was.squash || was.tilt || was.dx || was.dy) s.her.set(poseOf(own.her));
  s.head.set(own.head.x);
  s.tail.set(own.tail.x);

  const p = s.press.get();
  const sunk = p?.sunk ? { place: p.place, id: p.id } : null, text = s.carried.get();
  if (sunk?.id !== text?.id || sunk?.place !== text?.place) s.carried.set(sunk);
  if (p) {
    // A control that has sunk and is held asks for no more frames.
    busy = busy || !p.sunk || own.release > 0;
    if (!p.sunk && !own.release && now - p.at >= SINK_MS) s.press.set({ ...p, sunk: true, since: now });
    if (own.release && now >= own.release && !stays(s, p)) {
      // One that was pressed meanwhile is up again: the other is still down.
      const { tapped } = own;
      if (own.keep && tapped) s.press.set({ place: tapped.place, id: tapped.id, sunk: true, at: tapped.at, since: now });
      else {
        own.release = 0;
        s.press.set(null);
      }
    }
  }
  // What this frame changed, the text follows in the next.
  if ((s.press.get()?.sunk ?? false) !== !!sunk) busy = true;
  if (!own.held && own.cam.x === own.cam.to && own.cam.v === 0 && own.settled !== own.cam.to) {
    own.settled = own.cam.to;
    scheduleOnRN(s.told.settled, own.cam.to);
  }
  if (busy) requestAnimationFrame(() => run(s));
  else own.running = false;
}

function wake(s: Stage) {
  'worklet';
  const own = s.own.get();
  if (own.running) return;
  own.running = true;
  own.last = performance.now();
  requestAnimationFrame(() => run(s));
}

/** The page is left. */
export function leave(s: Stage) {
  'worklet';
  s.own.get().gone = true;
}
/** A place cannot be shown: her home does not wait for it. */
export function giveUp(s: Stage, place: number) {
  'worklet';
  s.own.get().without[place] = true;
}

/** Where she stands in each place, now. She walks there from where she is, also when a spot only moved. */
export function come(s: Stage, spots: Spots) {
  'worklet';
  const f = s.own.get().her, before = whereSheIs(s);
  // Still under the finger, she goes nowhere else.
  if (s.own.get().finger?.carried) {
    s.spots.set(spots);
    return;
  }
  if (s.grab.get()) {
    s.grab.set(null);
    f.dx.v = f.dy.v = 0;
  }
  s.spots.set(spots);
  // A place she could not follow into may have a spot for her now: then this changes nothing yet.
  const after = whereSheIs(s);
  if (before.o && after.o && !s.feel.get().reduced && Math.abs(before.x - after.x) + Math.abs(before.y - after.y) > 0.5) {
    f.dx.x += before.x - after.x;
    f.dy.x += before.y - after.y;
    s.her.set(poseOf(f));
  }
  wake(s);
}

/** The press is over without a tap: a scroll, a drag, or the system took the touch. */
export function letGo(s: Stage) {
  'worklet';
  const p = s.press.get(), own = s.own.get();
  if (!p || own.release || stays(s, p)) return;
  const now = performance.now(), until = p.sunk ? (p.since ?? p.at) + SUNK_LEAST_MS : 0;
  if (until > now || (own.keep && own.tapped)) own.release = Math.max(until, now);
  else s.press.set(null);
  wake(s);
}

/** A tap this long ago may still be the one that opened the page that is being made. */
const TAPPED_MS = 600;
/** The page the last tap opens is being made: its control stays down until that comes, so the finger has its answer. */
export function keepPress(s: Stage, keep: boolean) {
  'worklet';
  const own = s.own.get(), now = performance.now(), { tapped } = own;
  if (own.keep === keep) return;
  own.keep = keep;
  // Not the tap that asked for it: something else did.
  if (keep && tapped && now - tapped.at >= TAPPED_MS) own.tapped = null;
  // Whatever was to let go of it meanwhile did not.
  if (!keep && s.press.get() && own.finger?.mode !== 'none') own.release = own.release || now;
  if (keep && !s.press.get() && tapped && now - tapped.at < TAPPED_MS) {
    s.press.set({ place: tapped.place, id: tapped.id, sunk: true, at: tapped.at, since: now });
    own.release = now;
  }
  wake(s);
}

/** She has followed the user onto a page: one hop. */
export function hopIn(s: Stage) {
  'worklet';
  if (s.feel.get().reduced) return;
  s.own.get().her.hop = 0;
  wake(s);
}

/** A new goal, from where the camera is and with the speed it has. */
export function goTo(s: Stage, place: number) {
  'worklet';
  const own = s.own.get();
  // Covered for the first time there is nowhere to go yet: it goes there with the light.
  if (own.shut && !own.shut.known) {
    own.later = place;
    return;
  }
  own.held = false;
  if (own.answers && own.cam.x !== place) own.asked = performance.now();
  own.cam.to = place;
  s.goal.set(place);
  if (s.feel.get().reduced) {
    own.cam.x = own.head.x = own.tail.x = place;
    own.cam.v = 0;
  }
  wake(s);
}

/** The camera is there at once: nobody saw it go. */
export function beAt(s: Stage, place: number) {
  'worklet';
  const own = s.own.get();
  if (own.shut && !own.shut.known) return goTo(s, place);
  own.held = false;
  own.cam.x = own.cam.to = own.head.x = own.tail.x = own.her.way.x = place;
  own.cam.v = own.head.v = own.tail.v = own.her.way.v = 0;
  s.goal.set(place);
  wake(s);
}

/** Whether a control can be seen: not in a place that is hidden, and while her home lights up only what the light has reached. */
function toBeSeen(s: Stage, place: number, c: Control): boolean {
  'worklet';
  if (hiddenBy(s.veils[place])) return false;
  const light = s.light.get(), from = s.wave.get();
  if (light >= LIT || place !== from.place) return true;
  const { w, h, B } = s.size.get(), left = c.x * B + (s.insets.get()[place] ?? 0), top = c.y * B - s.scrolls[place].get();
  for (const x of [left, left + c.w * B]) for (const y of [top, top + c.h * B]) if (!uncovered(light / LIGHT_S, from, w, h, x, y)) return false;
  return true;
}

/** The least a finger needs, in points. */
const TOUCH_PT = 44;
/** Whether a point of the screen is on her. Peeking, she is as wide as what is seen of her. */
export function onHer(s: Stage, x: number, y: number): boolean {
  'worklet';
  const { there } = s.hers.get(), { w, B } = s.size.get(), her = whereSheIs(s);
  if (!there || !her.o || s.duck.get() > 0.5) return false;
  const wide = HER_WIDE * B, left = Math.max(0, her.x), right = Math.min(w, her.x + wide), more = Math.max(0, (TOUCH_PT - (right - left)) / 2);
  return right > left && x >= left - more && x <= right + more && y >= her.y - 4 && y <= her.y + wide + 4;
}
/** A finger that is on her goes on: she comes along where she may. */
export function carry(s: Stage, x: number, y: number) {
  'worklet';
  const f = s.own.get().finger;
  if (!f || f.mode !== 'her' || f.long) return;
  if (!f.carried) {
    if (Math.hypot(x - f.x, y - f.y) <= SLOP_PT) return;
    f.carried = true;
    scheduleOnRN(s.told.her, 'lift', f.place, x, y);
  }
  if (!s.hers.get().loose[f.place]) return;
  const half = (HER_WIDE * s.size.get().B) / 2;
  s.grab.set({ x: x - half, y: y - half });
}
/** The finger has rested for long. */
export function rest(s: Stage) {
  'worklet';
  const own = s.own.get(), f = own.finger;
  if (!f || f.mode === 'camera' || f.carried || own.shut) return;
  if (f.mode === 'her') {
    f.long = true;
    scheduleOnRN(s.told.her, 'hold', f.place, f.x, f.y);
    return;
  }
  if (s.hosted.get()[f.place] || hiddenBy(s.veils[f.place])) return;
  f.long = true;
  letGo(s);
  const { B } = s.size.get(), spot = under(s, f.x);
  scheduleOnRN(s.told.hold, f.place, Math.floor(spot.x / B), Math.floor((f.y + s.scrolls[f.place].get()) / B));
}

/** A finger went down on the world. True when it caught the moving camera, which then follows it. */
export function down(s: Stage, id: number, x: number, y: number): boolean {
  'worklet';
  const own = s.own.get(), now = performance.now();
  if (own.finger || own.shut) return false;
  const spot = under(s, x);
  if (moving(s)) {
    own.finger = { id, x, y, mode: 'camera', from: own.cam.x, goal: s.goal.get(), place: spot.place, control: null, trail: [{ x, at: now }] };
    own.held = true;
    own.cam.v = 0;
    wake(s);
    return true;
  }
  if (onHer(s, x, y)) {
    own.finger = { id, x, y, mode: 'her', from: own.cam.x, goal: s.goal.get(), place: spot.place, control: null, trail: [{ x, at: now }] };
    return true;
  }
  const { B } = s.size.get();
  if (s.hosted.get()[spot.place]) {
    own.finger = { id, x, y, mode: 'none', from: own.cam.x, goal: s.goal.get(), place: spot.place, control: null, trail: [{ x, at: now }] };
    return false;
  }
  const top = pick(s.controls.get()[spot.place], spot.x / B, (y + s.scrolls[spot.place].get()) / B), hit = top && toBeSeen(s, spot.place, top) ? top : null;
  own.finger = { id, x, y, mode: 'none', from: own.cam.x, goal: s.goal.get(), place: spot.place, control: hit?.id ?? null, trail: [{ x, at: now }] };
  if (!hit) return false;
  own.release = 0;
  s.press.set({ place: spot.place, id: hit.id, sunk: false, at: now });
  wake(s);
  return false;
}

/** The finger drags the camera, one to one. */
export function drag(s: Stage, x: number) {
  'worklet';
  const own = s.own.get(), f = own.finger;
  if (!f || f.long || f.mode === 'her') return;
  // A page by itself has no neighbours to go to.
  if (s.size.get().count < 2) return letGo(s);
  if (f.mode === 'none') {
    letGo(s);
    f.mode = 'camera';
    f.control = null;
    f.x = x;
    f.from = own.cam.x;
    own.held = true;
  }
  f.trail = [...f.trail.slice(-5), { x, at: performance.now() }];
  const { w, count, rtl } = s.size.get();
  own.cam.x = rubber(f.from - ((rtl ? -1 : 1) * (x - f.x)) / w, count - 1);
  own.cam.v = 0;
  wake(s);
}

/** A finger that has rested this long before it lifted throws nothing. */
const RESTED_MS = 80;

/** The finger lifted, or the touch was taken away. */
export function up(s: Stage, x: number, y: number, cancelled: boolean) {
  'worklet';
  const own = s.own.get(), f = own.finger;
  if (!f) return;
  own.finger = null;
  if (f.mode === 'camera') {
    const { w, count, rtl } = s.size.get();
    const now = performance.now(), first = f.trail[0], last = f.trail[f.trail.length - 1];
    const still = cancelled || now - last.at > RESTED_MS || last.at - first.at < 1;
    const speed = still ? 0 : (((first.x - last.x) / w) * 1000 * (rtl ? -1 : 1)) / (last.at - first.at);
    own.held = false;
    const to = landing(own.cam.x, speed, count - 1, f.from, f.goal), most = ((2 * Math.PI) / s.feel.get().response) * Math.abs(to - own.cam.x);
    // Flung hard at the end of the row it would shoot past it and show what is outside. A spring this fast at most does not.
    own.cam.v = (to === 0 && speed < 0) || (to === count - 1 && speed > 0) ? clamp(speed, -most, most) : speed;
    goTo(s, to);
    return;
  }
  if (f.mode === 'her') {
    if (f.carried && s.hers.get().loose[f.place]) {
      if (cancelled) {
        s.grab.set(null);
        wake(s);
      } else scheduleOnRN(s.told.her, 'drop', f.place, x, y);
    } else if (!f.long && !f.carried && !cancelled) scheduleOnRN(s.told.her, 'tap', f.place, x, y);
    return;
  }
  if (f.long) {
    scheduleOnRN(s.told.letGo);
    return;
  }
  const p = s.press.get();
  if (!f.control || cancelled || Math.hypot(x - f.x, y - f.y) > SLOP_PT) {
    letGo(s);
    wake(s);
    return;
  }
  const now = performance.now();
  if (p && !own.release) {
    own.release = p.sunk ? Math.max(now, (p.since ?? p.at) + SUNK_LEAST_MS) : now + SUNK_MS;
    if (!p.sunk) s.press.set({ ...p, sunk: true, since: now });
  }
  const { B } = s.size.get(), spot = under(s, x);
  const hit = s.controls.get()[f.place]?.find((c) => c.id === f.control);
  if (hit && !hiddenBy(s.veils[f.place])) {
    if (!own.keep) own.tapped = { place: f.place, id: hit.id, at: now };
    scheduleOnRN(s.told.tap, {
      place: f.place, id: hit.id,
      x: Math.floor(spot.x / B) - hit.origin.x, y: Math.floor((y + s.scrolls[f.place].get()) / B) - hit.origin.y,
    });
  }
  wake(s);
}
