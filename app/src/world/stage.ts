/**
 * The part of the world engine that lives on the UI thread
 * (docs/ui/design_world_engine.md §4.4, §4.5, §5.4, §5.6): the camera, what is
 * under the finger and how it answers, the water drop of the bar and her walk
 * from place to place. Nothing here waits for the JS thread; it is told
 * afterwards what was tapped and where the camera came to rest.
 */
import { useState } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { dropUnder, landing, rubber } from './camera';
import { strike, type Knock, type Struck } from './knock';
import type { Control } from './place';
import { clamp, mix, spring, step, type Spring } from './springs';

/** Held this long, or lifted as a tap, a control sinks; a swipe across it only dims it. */
export const SINK_MS = 40;
/** A tap shorter than this still shows its sunk look this long. */
const SUNK_MS = 70;
const STRUCK_MS = 90;
/** Travel, in points, that makes a touch a drag. */
export const SLOP_PT = 8;
/** Faster than this, in places per second, the world counts as moving: a touch catches it. */
const MOVING = 0.05;

export interface Press { place: number; id: string; sunk: boolean; at: number }
export interface Tap { place: number; id: string; x: number; y: number }
export interface Bit { x: number; y: number; vx: number; vy: number; until: number; from: number; hue: number }
interface Finger { id: number; x: number; y: number; mode: 'none' | 'camera'; from: number; place: number; control: string | null; trail: { x: number; at: number }[] }
/** Her way: set off with the camera at `at`, standing at `x`, `y` on the screen, for the place `to`. */
export interface Walk { at: number; to: number; x: number; y: number; o: number }

/** `at` is when it was asked for, `drawn` when the drawing of its answer was ready to go to the display; both on the display's clock. */
export interface Answer { at: number; drawn: number }
/** What the automatic test reads. An answer is only noted when there was something to see or to hear. */
export interface Answers { press: Answer[]; sunk: number; move: Answer[]; ticks: number[]; knocks: { ms: number; how: Struck }[] }
export const noAnswers = (): Answers => {
  'worklet';
  return { press: [], sunk: 0, move: [], ticks: [], knocks: [] };
};

/** Blocks in the air at once. */
export const MOST_BITS = 21;

export interface Feel { response: number; reduced: boolean }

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
  walk: SharedValue<Walk>;
  /** The place that is in front, or the one the camera is going to. */
  goal: SharedValue<number>;
  /** JS: the controls of each place, in blocks. */
  controls: SharedValue<Control[][]>;
  /** JS: where she stands in each place, in points of its page; nowhere in Chat. */
  spots: SharedValue<({ x: number; y: number } | null)[]>;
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
  own: SharedValue<{ cam: Spring; head: Spring; tail: Spring; held: boolean; running: boolean; last: number; finger: Finger | null; release: number; settled: number; asked: number | null; answers: Answers | null; shownPress: number; sunkPress: number }>;
  /** Points. Set once per layout. */
  size: SharedValue<{ w: number; B: number; count: number; rtl: boolean }>;
  told: { tap: (tap: Tap) => void; settled: (place: number) => void };
}

export function useStage(count: number, told: Stage['told']): Stage {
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
    walk: useSharedValue<Walk>({ at: 0, to: 0, x: 0, y: 0, o: 1 }),
    spots: useSharedValue<({ x: number; y: number } | null)[]>([]),
    goal: useSharedValue(0),
    controls: useSharedValue<Control[][]>([]),
    knock: useSharedValue<Pick<Knock, 'native' | 'play'> | null>(null),
    feel: useSharedValue<Feel>({ response: 0.42, reduced: false }),
    own: useSharedValue<ReturnType<Stage['own']['get']>>({
      cam: spring(0, 0.42), head: spring(0, 0.3), tail: spring(0, 0.5, 0.12),
      held: false, running: false, last: 0, finger: null, release: 0, settled: 0, asked: null, answers: null, shownPress: 0, sunkPress: 0,
    }),
    size: useSharedValue({ w: 1, B: 3, count, rtl: false }),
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

/** Her figure on the screen, in points: she goes as the camera goes, hopping, and is not seen where she has no place. */
export function whereSheIs(s: Pick<Stage, 'walk' | 'at' | 'spots' | 'size' | 'scrolls' | 'feel'>): { x: number; y: number; o: number; hop: number } {
  'worklet';
  const walk = s.walk.get(), at = s.at.get(), span = walk.to - walk.at;
  const spot = s.spots.get()[walk.to] ?? null;
  const p = Math.abs(span) < 1e-3 ? 1 : clamp((at - walk.at) / span, 0, 1);
  const { w } = s.size.get();
  const x = spot ? spot.x : w / 2, y = spot ? spot.y - s.scrolls[walk.to].get() : walk.y;
  const far = Math.abs(x - walk.x) + 0.67 * w * Math.abs(span);
  const hop = p > 0 && p < 1 && !s.feel.get().reduced ? Math.abs(Math.sin((p * far * Math.PI) / 42)) * 12 : 0;
  return { x: mix(walk.x, x, p), y: mix(walk.y, y, p), o: mix(walk.o, spot ? 1 : 0, p), hop };
}

/** She sets off for another place, from wherever on the way she is. */
function setOff(s: Stage, to: number) {
  'worklet';
  if (s.walk.get().to === to) return;
  const { x, y, o } = whereSheIs(s);
  s.walk.set({ at: s.own.get().cam.x, to, x, y, o });
}

/** One frame. It asks for the next only while something moves. */
function run(s: Stage) {
  'worklet';
  const own = s.own.get(), now = performance.now(), dt = (now - own.last) / 1000;
  own.last = now;
  const { response } = s.feel.get();
  own.cam.response = response;
  let busy = own.held;
  if (!own.held) busy = step(own.cam, dt) || busy;
  if (own.asked !== null && own.cam.x !== s.at.get()) {
    own.answers?.move.push({ at: own.asked, drawn: now });
    own.asked = null;
  }
  s.at.set(own.cam.x);

  const { count } = s.size.get();
  if (own.held) {
    const [head, tail] = dropUnder(clamp(own.cam.x, 0, count - 1), own.cam.x < s.walk.get().at);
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
  s.head.set(own.head.x);
  s.tail.set(own.tail.x);

  const p = s.press.get();
  const sunk = p?.sunk ? { place: p.place, id: p.id } : null, text = s.carried.get();
  if (sunk?.id !== text?.id || sunk?.place !== text?.place) s.carried.set(sunk);
  if (p) {
    // A control that has sunk and is held asks for no more frames.
    busy = busy || !p.sunk || own.release > 0;
    if (!p.sunk && !own.release && now - p.at >= SINK_MS) s.press.set({ ...p, sunk: true });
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

/** The press is over without a tap: a scroll, a drag, or the system took the touch. */
export function letGo(s: Stage) {
  'worklet';
  const p = s.press.get();
  // A struck thing swings back by itself.
  if (!p || s.own.get().release) return;
  s.press.set(null);
  wake(s);
}

/** A new goal, from where the camera is and with the speed it has. */
export function goTo(s: Stage, place: number, flung = false) {
  'worklet';
  const own = s.own.get();
  own.held = false;
  own.cam.to = place;
  s.goal.set(place);
  if (!flung) own.asked = performance.now();
  setOff(s, place);
  if (s.feel.get().reduced) {
    own.cam.x = own.head.x = own.tail.x = place;
    own.cam.v = 0;
  }
  wake(s);
}

/** A finger went down on the world. True when it caught the moving camera, which then follows it. */
export function down(s: Stage, id: number, x: number, y: number): boolean {
  'worklet';
  const own = s.own.get(), now = performance.now();
  if (own.finger) return false;
  const spot = under(s, x);
  if (moving(s)) {
    own.finger = { id, x, y, mode: 'camera', from: own.cam.x, place: spot.place, control: null, trail: [{ x, at: now }] };
    own.held = true;
    own.cam.v = 0;
    wake(s);
    return true;
  }
  const { B } = s.size.get();
  const hit = pick(s.controls.get()[spot.place], spot.x / B, (y + s.scrolls[spot.place].get()) / B);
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
  const walk = s.walk.get();
  if (Math.abs(own.cam.x - walk.at) > 0.02) setOff(s, clamp(own.cam.x > walk.at ? Math.ceil(own.cam.x) : Math.floor(own.cam.x), 0, count - 1));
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
    own.cam.v = speed;
    goTo(s, landing(own.cam.x, speed, count - 1), true);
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
    own.release = Math.max(now, p.sunk ? 0 : now + SUNK_MS);
    if (!p.sunk) s.press.set({ ...p, sunk: true });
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
