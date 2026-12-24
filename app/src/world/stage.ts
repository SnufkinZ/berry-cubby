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
import { strike, type Knock, type Struck } from './knock';
import type { Control } from './place';
import { between, figure, poseOf, reachable, stepFigure, type Figure, type Pose, type Spots } from './figure';
import { clamp, mix, spring, step, type Spring } from './springs';
import { uncovered, type Origin } from './wave';

/** Held this long, or lifted as a tap, a control sinks; a swipe across it only dims it. */
export const SINK_MS = 40;
/** A tap shorter than this still shows its sunk look this long. */
const SUNK_MS = 70;
const STRUCK_MS = 90;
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
export interface Bit { x: number; y: number; vx: number; vy: number; until: number; from: number; hue: number }
interface Finger { id: number; x: number; y: number; mode: 'none' | 'camera'; from: number; place: number; control: string | null; trail: { x: number; at: number }[] }

/** `at` is when it was asked for, `drawn` when the drawing of its answer was ready to go to the display; both on the display's clock. */
export interface Answer { at: number; drawn: number }
/** What the automatic test reads. An answer is only noted when there was something to see or to hear. */
export interface Answers { press: Answer[]; sunk: number; move: Answer[]; ticks: number[]; knocks: { ms: number; how: Struck }[]; /** How long a place without a picture was in front, in ms. */ blank: number }
export const noAnswers = (): Answers => {
  'worklet';
  return { press: [], sunk: 0, move: [], ticks: [], knocks: [], blank: 0 };
};

/** Blocks in the air at once. */
export const MOST_BITS = 21;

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
  bits: SharedValue<Bit[]>;
  /** The time of the frame, while blocks fly. */
  now: SharedValue<number>;
  /** Her figure. */
  her: SharedValue<Pose>;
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
  /** How far each place is scrolled, in points. */
  scrolls: readonly SharedValue<number>[];
  /** JS: how far from the edge of its place each page begins, in points; it stands in the middle of a wide screen. */
  insets: SharedValue<number[]>;
  /** JS: the sound, when it is there. */
  knock: SharedValue<Pick<Knock, 'native' | 'play'> | null>;
  /** JS: how it moves. */
  feel: SharedValue<Feel>;
  /**
   * The UI thread's own. It is changed in place and never set, so nothing that reads it is
   * drawn again for it. `answers` is there only while the engine is tested.
   */
  own: SharedValue<{ her: Figure; cam: Spring; head: Spring; tail: Spring; held: boolean; running: boolean; last: number; finger: Finger | null; release: number; settled: number; asked: number | null; answers: Answers | null; shownPress: number; sunkPress: number; /** When each place was first shown. */ there: number[]; bar: Spring; /** While her home is covered: since when, the places it waits for, and since when they are all there. */ shut: { from: number; rooms: number; ready: number; /** Everything was shown before: it is uncovered without ado. */ known: boolean } | null; /** When it was uncovered, and how many places were missing then. */ litAt: number; lacking: number; /** Places that cannot be shown. Nobody waits for them, but they are not there. */ without: boolean[]; /** The page was left: nothing moves any more. */ gone: boolean }>;
  /** Points. Set once per layout. */
  size: SharedValue<{ w: number; h: number; B: number; count: number; rtl: boolean }>;
  /** `lit`: her home is uncovered, so many ms after it was opened. */
  told: { tap: (tap: Tap) => void; settled: (place: number) => void; lit: (ms: number) => void };
}

/** `rooms`: how many of the places have to be there before her home is uncovered. `known`: they were all shown before. */
export function useStage(count: number, told: Stage['told'], rooms: number, known: boolean): Stage {
  const scrollA = useSharedValue(0), scrollB = useSharedValue(0), scrollC = useSharedValue(0);
  const values = {
    at: useSharedValue(0),
    head: useSharedValue(0),
    tail: useSharedValue(0),
    press: useSharedValue<Press | null>(null),
    carried: useSharedValue<{ place: number; id: string } | null>(null),
    insets: useSharedValue<number[]>([]),
    bits: useSharedValue<Bit[]>([]),
    now: useSharedValue(0),
    her: useSharedValue<Pose>(poseOf(figure(0))),
    spots: useSharedValue<Spots>([]),
    light: useSharedValue(-1),
    wave: useSharedValue<Origin>({ place: 0, x: 0, y: 0 }),
    bar: useSharedValue(0),
    goal: useSharedValue(0),
    controls: useSharedValue<Control[][]>([]),
    knock: useSharedValue<Pick<Knock, 'native' | 'play'> | null>(null),
    feel: useSharedValue<Feel>({ response: 0.42, reduced: false, depth: 0 }),
    own: useSharedValue<ReturnType<Stage['own']['get']>>({
      her: figure(0), cam: spring(0, 0.42), head: spring(0, 0.3), tail: spring(0, 0.5, 0.12),
      held: false, running: false, last: 0, finger: null, release: 0, settled: 0, asked: null, answers: null, shownPress: 0, sunkPress: 0, there: [],
      bar: spring(0, 0.5, 0.1), shut: { from: 0, rooms, ready: 0, known }, litAt: 0, lacking: 0, without: [], gone: false,
    }),
    size: useSharedValue({ w: 1, h: 1, B: 3, count, rtl: false }),
  };
  // The shared values keep their identity, so the stage is one object for the page's life.
  const [stage] = useState<Stage>(() => ({ ...values, scrolls: [scrollA, scrollB, scrollC], told }));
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

/** The look of a press has been drawn, sunk or only darkened; called by what draws it, afterwards. */
export function pressShown(own: Stage['own'], p: Press, sunk: boolean) {
  'worklet';
  const o = own.get();
  if (p.at !== o.shownPress) {
    o.shownPress = p.at;
    o.answers?.press.push({ at: p.at, drawn: performance.now() });
  }
  if (sunk && p.at !== o.sunkPress) {
    o.sunkPress = p.at;
    if (o.answers) o.answers.sunk++;
  }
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

function burst(s: Stage, x: number, y: number, now: number) {
  'worklet';
  if (s.feel.get().reduced) return;
  const bits: Bit[] = [];
  for (let i = 0; i < 7; i++) {
    const a = Math.random() * 6.28, speed = 60 + Math.random() * 120;
    bits.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 60, from: now, until: now + 450 + Math.random() * 250, hue: i % 3 });
  }
  s.bits.set([...s.bits.get().filter((b) => b.until > now), ...bits].slice(-MOST_BITS));
}

/** Whether the world still moves. */
export function moving(s: Stage): boolean {
  'worklet';
  const { cam, held } = s.own.get();
  return held || Math.abs(cam.v) > MOVING || Math.abs(cam.to - cam.x) > 0.02;
}

/** Her figure on the screen, in points: her feet's ground, how far above it she is, and how she holds herself. Not seen while she has no spot at all. */
export function whereSheIs(s: Pick<Stage, 'her' | 'at' | 'spots' | 'size' | 'scrolls'>): { x: number; y: number; z: number; squash: number; tilt: number; o: number } {
  'worklet';
  const { q, dx, dy, z, squash, tilt } = s.her.get(), spots = s.spots.get(), { w, rtl } = s.size.get();
  const on = between(spots, q);
  if (!on) return { x: 0, y: 0, z: 0, squash: 0, tilt: 0, o: 0 };
  const { a, b, f } = on, from = spots[a]!, to = spots[b]!;
  // Where she has no spot at the end of the line she stays at the last she has.
  const line = mix(a, b, f), down = f * f * (3 - 2 * f);
  return {
    x: mix(from.x, to.x, f) + (line - s.at.get()) * w * (rtl ? -1 : 1) + dx,
    y: mix(from.y - s.scrolls[a].get(), to.y - s.scrolls[b].get(), down) + dy,
    z, squash, tilt: rtl ? -tilt : tilt, o: 1,
  };
}

/** How far the near things of a place stand aside, in points; the far ones as far the other way. */
export function aside(s: Pick<Stage, 'at' | 'size' | 'feel'>, place: number): number {
  'worklet';
  const { w, rtl } = s.size.get();
  return clamp(place - s.at.get(), -1, 1) * w * s.feel.get().depth * (rtl ? -1 : 1);
}

/** Whether all of her is on the screen when she is at `q` on the line. */
function inView(s: Stage, q: number): boolean {
  'worklet';
  const { w, B, rtl } = s.size.get(), spots = s.spots.get(), on = between(spots, q);
  if (!on) return false;
  const x = mix(spots[on.a]!.x, spots[on.b]!.x, on.f) + (mix(on.a, on.b, on.f) - s.at.get()) * w * (rtl ? -1 : 1);
  return x >= 0 && x <= w - HER_WIDE * B;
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

/** While her home is covered: whether everything it waits for is there, and the light comes on. True as long as this wants frames. */
function lightUp(s: Stage, now: number, dt: number): boolean {
  'worklet';
  const own = s.own.get(), { shut } = own, { reduced } = s.feel.get();
  if (shut) {
    if (!shut.from) shut.from = now;
    let there = true, lacking = 0;
    for (let i = 0; i < shut.rooms; i++) {
      if (own.there[i]) continue;
      lacking++;
      there = there && !!own.without[i];
    }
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
  } else if (s.light.get() < LIT) {
    const next = s.light.get() + dt;
    s.light.set(next > LIGHT_S ? LIT : next);
  }
  own.bar.to = 1;
  const rising = step(own.bar, dt);
  if (s.bar.get() !== own.bar.x) s.bar.set(own.bar.x);
  return rising || s.light.get() < LIT;
}

/** One frame. It asks for the next only while something moves. */
function run(s: Stage) {
  'worklet';
  const own = s.own.get(), now = performance.now(), dt = (now - own.last) / 1000;
  own.last = now;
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
    own.answers?.move.push({ at: own.asked, drawn: now });
    own.asked = null;
  }
  s.at.set(own.cam.x);

  const { count } = s.size.get(), front = clamp(Math.round(own.cam.x), 0, count - 1);
  if (own.answers && front < s.controls.get().length && !own.there[front] && !own.shut) own.answers.blank += 1000 * dt;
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
    if (own.release && now >= own.release) {
      own.release = 0;
      s.press.set(null);
    }
  }
  // What this frame changed, the text follows in the next.
  if ((s.press.get()?.sunk ?? false) !== !!sunk) busy = true;
  if (s.bits.get().length) {
    busy = true;
    s.now.set(now);
    s.bits.set(s.bits.get().filter((b) => b.until > now));
  }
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
  const p = s.press.get();
  // A struck thing swings back by itself.
  if (!p || s.own.get().release) return;
  const now = performance.now(), until = p.sunk ? (p.since ?? p.at) + SUNK_LEAST_MS : 0;
  if (until > now) s.own.get().release = until;
  else s.press.set(null);
  wake(s);
}

/** A new goal, from where the camera is and with the speed it has. */
export function goTo(s: Stage, place: number, flung = false) {
  'worklet';
  const own = s.own.get();
  if (own.shut) return;
  own.held = false;
  own.cam.to = place;
  s.goal.set(place);
  if (!flung) own.asked = performance.now();
  if (s.feel.get().reduced) {
    own.cam.x = own.head.x = own.tail.x = place;
    own.cam.v = 0;
  }
  wake(s);
}

/** Whether a control can be seen: while her home lights up, only what the light has reached. */
function toBeSeen(s: Stage, place: number, c: Control): boolean {
  'worklet';
  const light = s.light.get(), from = s.wave.get();
  if (light >= LIT || place !== from.place) return true;
  const { w, h, B } = s.size.get(), left = c.x * B + (s.insets.get()[place] ?? 0), top = c.y * B - s.scrolls[place].get();
  for (const x of [left, left + c.w * B]) for (const y of [top, top + c.h * B]) if (!uncovered(light / LIGHT_S, from, w, h, x, y)) return false;
  return true;
}

/** A finger went down on the world. True when it caught the moving camera, which then follows it. */
export function down(s: Stage, id: number, x: number, y: number): boolean {
  'worklet';
  const own = s.own.get(), now = performance.now();
  if (own.finger || own.shut) return false;
  const spot = under(s, x);
  if (moving(s)) {
    own.finger = { id, x, y, mode: 'camera', from: own.cam.x, place: spot.place, control: null, trail: [{ x, at: now }] };
    own.held = true;
    own.cam.v = 0;
    wake(s);
    return true;
  }
  const { B } = s.size.get();
  const top = pick(s.controls.get()[spot.place], spot.x / B, (y + s.scrolls[spot.place].get()) / B), hit = top && toBeSeen(s, spot.place, top) ? top : null;
  own.finger = { id, x, y, mode: 'none', from: own.cam.x, place: spot.place, control: hit?.id ?? null, trail: [{ x, at: now }] };
  if (!hit) return false;
  own.release = hit.struck ? now + STRUCK_MS : 0;
  s.press.set({ place: spot.place, id: hit.id, sunk: hit.struck, at: now });
  if (hit.struck) {
    const how = strike(s.knock.get());
    own.answers?.knocks.push({ ms: performance.now() - now, how });
    burst(s, x, y, now);
    scheduleOnRN(s.told.tap, { place: spot.place, id: hit.id, x: 0, y: 0 });
  }
  wake(s);
  return false;
}

/** The finger drags the camera, one to one. */
export function drag(s: Stage, x: number) {
  'worklet';
  const own = s.own.get(), f = own.finger;
  if (!f) return;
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
    const to = landing(own.cam.x, speed, count - 1), most = ((2 * Math.PI) / s.feel.get().response) * Math.abs(to - own.cam.x);
    // Flung hard at the end of the row it would shoot past it and show what is outside. A spring this fast at most does not.
    own.cam.v = (to === 0 && speed < 0) || (to === count - 1 && speed > 0) ? clamp(speed, -most, most) : speed;
    goTo(s, to, true);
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
  if (hit && !hit.struck) {
    scheduleOnRN(s.told.tap, {
      place: f.place, id: hit.id,
      x: Math.floor(spot.x / B) - hit.origin.x, y: Math.floor((y + s.scrolls[f.place].get()) / B) - hit.origin.y,
    });
  }
  wake(s);
}
