import type { SharedValue } from 'react-native-reanimated';
import { beginDoubt, endDoubt, hiddenBy, SURE, type Doubt } from '../doubt';
import type { Control } from '../place';
import { LIT, LIGHT_S, SHUT_MOST_MS, SINK_MS, aside, carry, come, down, drag, giveUp, goTo, keepPress, leave, letGo, moving, rest, up, whereSheIs, type Stage, type Tap } from '../stage';
import { HOP_S, figure, poseOf } from '../figure';
import { spring } from '../springs';

jest.mock('react-native-reanimated', () => ({ useSharedValue: jest.fn() }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (f: (...a: unknown[]) => void, ...a: unknown[]) => f(...a) }));

const W = 390, B = 3;
const value = <T,>(v: T) => {
  const o = { value: v, get: () => o.value, set: (next: T) => { o.value = next; } };
  return o as unknown as SharedValue<T>;
};
const control = (id: string, x: number, more: Partial<Control> = {}): Control => ({ id, x, y: 100, w: 40, h: 15, rank: 1, ours: true, origin: { x, y: 100 }, ...more });

let now = 0, frames: (() => void)[] = [];
function stage(rtl = false) {
  const taps: Tap[] = [], settled: number[] = [], lit: number[] = [], hers: [string, number, number][] = [], holds: [number, number, number][] = [];
  const s = {
    at: value(0), head: value(0), tail: value(0), press: value(null), carried: value(null), insets: value([0, 0, 0]),
    her: value(poseOf(figure(0))), spots: value([{ x: 300, y: 200 }, { x: 150, y: 400 }, null]), goal: value(0),
    controls: value([[control('drink', 10), control('fish', 60)], [control('water', 10)], []]),
    scrolls: [value(0), value(0), value(0)],
    veils: [0, 1].map(() => ({ doubt: value<Doubt>(SURE), whole: value(1) })),
    feel: value({ response: 0.42, reduced: false, depth: 0 }),
    own: value({ her: figure(0), cam: spring(0, 0.42), head: spring(0, 0.3), tail: spring(0, 0.5, 0.12), held: false, running: false, last: 0, finger: null, release: 0, settled: 0, there: [], bar: spring(1, 0.5, 0.1), shut: null, litAt: 0, lacking: 0, without: [], later: null, gone: false }),
    light: value(LIT), bar: value(1), grab: value(null), duck: value(0), hers: value({ there: false, loose: [] }), hosted: value([]), wave: value({ place: 0, x: 0, y: 0 }),
    size: value({ w: W, h: 800, B, count: 3, rtl }),
    told: { tap: (t: Tap) => taps.push(t), settled: (i: number) => settled.push(i), lit: (ms: number) => lit.push(ms), her: (what: string, _place: number, x: number, y: number) => hers.push([what, x, y]), hold: (...at: [number, number, number]) => holds.push(at), letGo: () => undefined },
  } as unknown as Stage;
  return { s, taps, settled, lit, hers, holds };
}
/** Frames of a 60 Hz screen until `ms` have passed. */
function pass(ms: number) {
  for (const until = now + ms; now < until;) {
    now += 1000 / 60;
    const due = frames;
    frames = [];
    due.forEach((f) => f());
  }
}
beforeEach(() => {
  now = 1000;
  frames = [];
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  global.requestAnimationFrame = ((f: () => void) => frames.push(f)) as unknown as typeof requestAnimationFrame;
});
const [X, Y] = [20 * B, 105 * B];

it('answers at once, sinks after 40 ms, and a quick tap still shows it', () => {
  const { s, taps } = stage();
  down(s, 1, X, Y);
  expect(s.press.get()).toMatchObject({ place: 0, id: 'drink', sunk: false });
  pass(SINK_MS + 20);
  expect(s.press.get()?.sunk).toBe(true);
  expect(frames).toHaveLength(0);
  up(s, X, Y, false);
  pass(50);
  expect(s.press.get()).toBeNull();
  expect(taps).toEqual([{ place: 0, id: 'drink', x: 10, y: 5 }]);

  down(s, 1, X, Y);
  up(s, X, Y, false);
  expect(s.press.get()?.sunk).toBe(true);
  pass(150);
  expect(s.press.get()).toBeNull();
  expect(taps).toHaveLength(2);
});

it('takes the look back and sends nothing for a scroll, a swipe or a finger that slid away', () => {
  const { s, taps } = stage();
  down(s, 1, X, Y);
  letGo(s);
  up(s, X, Y + 60, false);
  down(s, 1, X, Y);
  up(s, X, Y, true);
  down(s, 1, X, Y);
  drag(s, X - 60);
  expect(s.press.get()).toBeNull();
  up(s, X - 60, Y, false);
  pass(1500);
  expect(taps).toEqual([]);
  expect(s.press.get()).toBeNull();
});

it('keeps the control down whose page is being made, and no other', () => {
  const { s } = stage();
  down(s, 1, X, Y);
  up(s, X, Y, false);
  keepPress(s, true);
  pass(300);
  expect(s.press.get()).toMatchObject({ id: 'drink', sunk: true });
  // Meanwhile a finger comes down on another one and slides away: that is up again, the first still down.
  down(s, 2, 65 * B, Y);
  pass(100);
  expect(s.press.get()).toMatchObject({ id: 'fish', sunk: true });
  letGo(s);
  pass(100);
  expect(s.press.get()).toMatchObject({ id: 'drink', sunk: true });
  drag(s, 65 * B - 30);
  // The page is there while the finger still drags.
  keepPress(s, false);
  pass(100);
  expect(s.press.get()).toBeNull();
});

it.each([false, true])('follows the finger one to one and flies on when flicked (right to left: %s)', (rtl) => {
  const { s, settled } = stage(rtl);
  const toward = rtl ? 1 : -1;
  down(s, 1, 200, 600);
  drag(s, 200);
  for (let i = 1; i <= 10; i++) { now += 8; drag(s, 200 + toward * i * 10); }
  expect(s.own.get().cam.x).toBeCloseTo(100 / W);
  up(s, 200 + toward * 100, 600, false);
  expect(s.goal.get()).toBe(1);
  pass(2000);
  expect(s.at.get()).toBe(1);
  expect(settled).toEqual([1]);
  // Once at rest nothing is drawn any more.
  expect(frames).toHaveLength(0);
});

it('is caught where it is, and a caught control is not pressed', () => {
  const { s, taps } = stage();
  goTo(s, 1);
  pass(120);
  const at = s.at.get();
  expect(at).toBeGreaterThan(0.1);
  expect(moving(s)).toBe(true);
  expect(down(s, 1, X, Y)).toBe(true);
  pass(200);
  expect(s.at.get()).toBeCloseTo(at, 1);
  expect(s.press.get()).toBeNull();
  up(s, X, Y, false);
  pass(2000);
  expect([0, 1]).toContain(s.at.get());
  expect(taps).toEqual([]);
});

it('ends 20 quick switches in the last place, tells of no other, and never jumps', () => {
  const { s, settled } = stage();
  let last = 0, before = 0;
  for (let i = 0; i < 20; i++) {
    last = (last + 1 + (i % 2)) % 3;
    goTo(s, last);
    for (let k = 0; k < 6; k++) {
      pass(16);
      expect(Math.abs(s.at.get() - before)).toBeLessThan(0.2);
      before = s.at.get();
    }
  }
  pass(3000);
  expect(s.at.get()).toBe(last);
  expect([s.head.get(), s.tail.get()]).toEqual([last, last]);
  expect(settled).toEqual(last ? [last] : []);
});

/** Where she is on the screen, one frame of a fast display after the other. */
function follow(s: Stage, ms: number) {
  const seen = [whereSheIs(s)];
  for (let i = 0; i < ms / 8; i++) {
    now += 1000 / 120;
    const due = frames;
    frames = [];
    due.forEach((f) => f());
    seen.push(whereSheIs(s));
  }
  return seen;
}

const steady = (way: ReturnType<typeof follow>, most: number) => {
  for (let i = 1; i < way.length; i++) expect(Math.hypot(way[i].x - way[i - 1].x, way[i].y - way[i - 1].y)).toBeLessThan(most);
};

it('walks from her spot in one place to her spot in the next, in light steps and in full view', () => {
  const { s } = stage();
  expect(whereSheIs(s)).toMatchObject({ x: 300, y: 200, z: 0, o: 1 });
  goTo(s, 1);
  const way = follow(s, 1800);
  expect(way.at(-1)).toMatchObject({ y: 400, z: 0, squash: 0, tilt: 0 });
  expect(way.at(-1)!.x).toBeCloseTo(150, 0);
  steady(way, 20);
  // She never leaves the screen, so she is not gone for a single frame.
  expect(Math.min(...way.map((p) => p.x))).toBeGreaterThan(60);
  expect(Math.max(...way.map((p) => p.x))).toBeLessThan(330);
  expect(way.every((p) => p.o === 1)).toBe(true);
  // Low, and each step long enough to be seen as one.
  expect(Math.max(...way.map((p) => p.z))).toBeGreaterThan(3);
  expect(Math.max(...way.map((p) => p.z))).toBeLessThan(10);
  const down = way.flatMap((p, i) => (i && i < way.length - 1 && p.z <= way[i - 1].z && p.z < way[i + 1].z ? [i] : []));
  for (let i = 1; i < down.length; i++) expect(down[i] - down[i - 1]).toBeGreaterThan(8);
});

it.each([false, true])('goes as far as the finger does, stops with it, and comes back with it (right to left: %s)', (rtl) => {
  const { s } = stage(rtl), toward = rtl ? 1 : -1;
  down(s, 1, 200, 600);
  drag(s, 200);
  const pulled: ReturnType<typeof follow> = [];
  for (let i = 1; i <= 24; i++) { drag(s, 200 + toward * i * 8); pulled.push(...follow(s, 8).slice(1)); }
  pulled.push(...follow(s, 1200).slice(1));
  steady(pulled, 20);
  // Halfway in both: beside the door post, at a height between, with both feet on the ground.
  const half = pulled.at(-1)!, part = 192 / W;
  expect(half.x).toBeCloseTo(300 + (150 - 300) * part, 0);
  expect(half.y).toBeGreaterThan(280);
  expect(half.y).toBeLessThan(320);
  expect(half.z).toBeLessThan(0.1);
  for (let i = 23; i >= 0; i--) { drag(s, 200 + toward * i * 8); follow(s, 8); }
  up(s, 200, 600, true);
  steady(follow(s, 1500), 20);
  expect(whereSheIs(s)).toMatchObject({ y: 200, z: 0 });
  expect(whereSheIs(s).x).toBeCloseTo(300, 0);
});

/** Swipes from place to place in `ms`, on a screen of 120, and says where she was. */
function swipe(s: Stage, from: number, to: number, ms: number) {
  const frames = Math.round(ms / (1000 / 120)), way = (from - to) * 316, start = 195 - way / 2, seen: ReturnType<typeof follow> = [];
  down(s, 1, start, 600);
  drag(s, start);
  for (let i = 1; i <= frames; i++) { drag(s, start + (way * i) / frames); seen.push(...follow(s, 0.1).slice(1)); }
  up(s, start + way, 600, false);
  return seen;
}
const HER = 21 * B;

it.each([500, 250, 167, 117, 60])('stays in view however fast the finger goes, there and back (%i ms)', (ms) => {
  const { s } = stage();
  for (const [from, to] of [[0, 1], [1, 0], [0, 1], [1, 0]]) {
    const way = [...swipe(s, from, to, ms), ...follow(s, 1500).slice(1)];
    // All of her, not a part.
    expect(Math.min(...way.map((p) => p.x))).toBeGreaterThanOrEqual(-0.5);
    expect(Math.max(...way.map((p) => p.x))).toBeLessThanOrEqual(W - HER + 0.5);
    expect(s.goal.get()).toBe(to);
    expect(whereSheIs(s).x).toBeCloseTo(to ? 150 : 300, 0);
  }
});

it.each([120, 60, 30])('never shows what is beyond the row, however hard it is flung at its end (%i ms)', (ms) => {
  const { s } = stage(), seen: number[] = [];
  swipe(s, 0, 1, 300);
  pass(1500);
  swipe(s, 1, 0, ms);
  for (let i = 0; i < 200; i++) { follow(s, 8); seen.push(s.at.get()); }
  expect(Math.min(...seen)).toBeGreaterThan(-1e-3);
  expect(s.at.get()).toBe(0);
});

it('hurries without trembling, and leans over before she turns', () => {
  const { s } = stage();
  const way = [...swipe(s, 0, 1, 117), ...swipe(s, 1, 0, 117), ...follow(s, 1500).slice(1)];
  // Feet on the ground at most every 130 ms, in height and lean no jump between two frames.
  const landed = way.flatMap((p, i) => (i && i < way.length - 1 && p.z < way[i - 1].z && p.z <= way[i + 1].z ? [i] : []));
  for (let i = 1; i < landed.length; i++) expect(landed[i] - landed[i - 1]).toBeGreaterThanOrEqual(15);
  for (let i = 1; i < way.length; i++) {
    expect(Math.abs(way[i].z - way[i - 1].z)).toBeLessThan(2.5);
    expect(Math.abs(way[i].tilt - way[i - 1].tilt)).toBeLessThan(2.5);
  }
  expect([Math.min(...way.map((p) => p.tilt)) < -2, Math.max(...way.map((p) => p.tilt)) > 2]).toEqual([true, true]);
});

it('turns round where she is when the goal changes on the way', () => {
  const { s } = stage();
  goTo(s, 1);
  const before = follow(s, 150);
  goTo(s, 0);
  const after = follow(s, 1800);
  expect(after[0]).toEqual(before.at(-1));
  steady([...before, ...after.slice(1)], 20);
  expect(after.at(-1)).toMatchObject({ y: 200, z: 0 });
  expect(after.at(-1)!.x).toBeCloseTo(300, 0);
});

it('stays in the last place that has a spot for her, and walks on once the next has one', () => {
  const { s } = stage();
  s.spots.set([{ x: 300, y: 200 }, null, null]);
  goTo(s, 2);
  pass(2500);
  // She is where she was: two screens away.
  expect(whereSheIs(s)).toMatchObject({ x: 300 - 2 * W, y: 200, z: 0 });
  goTo(s, 1);
  pass(2500);
  expect(whereSheIs(s)).toMatchObject({ x: 300 - W, z: 0 });
  come(s, [{ x: 300, y: 200 }, { x: 150, y: 400 }, null]);
  const way = follow(s, 2500);
  steady(way, 30);
  expect(way.at(-1)).toMatchObject({ y: 400, z: 0, o: 1 });
});

it('walks to a spot that was moved, and does not jump there', () => {
  const { s } = stage();
  come(s, [{ x: 100, y: 260 }, { x: 150, y: 400 }, null]);
  const way = follow(s, 2000);
  expect(way[0].x).toBeCloseTo(300);
  steady(way, 20);
  expect(way.at(-1)).toMatchObject({ x: 100, y: 260 });
});

describe('while her home is covered', () => {
  const shut = (known = false, reduced = false) => {
    const all = stage(), own = all.s.own.get();
    own.shut = { from: 0, rooms: 2, ready: 0, known };
    own.bar = spring(0, 0.5, 0.1);
    all.s.light.set(-1);
    all.s.bar.set(0);
    if (reduced) all.s.feel.set({ response: 0.42, reduced, depth: 0 });
    come(all.s, all.s.spots.get());
    return all;
  };

  it('hops on the spot and answers no finger until the place in front is there; then it lights up', () => {
    const { s, lit } = shut(), own = s.own.get();
    const waiting = follow(s, 1500);
    expect(Math.max(...waiting.map((p) => p.z))).toBeGreaterThan(10);
    expect(new Set(waiting.map((p) => p.x)).size).toBe(1);
    down(s, 1, 200, 600);
    drag(s, 100);
    goTo(s, 1);
    expect([own.finger, s.goal.get(), s.bar.get(), s.light.get()]).toEqual([null, 0, 0, -1]);
    own.there = [0, now];
    pass(300);
    expect(s.light.get()).toBe(-1);
    // The other places may still be missing.
    own.there = [now, 0];
    pass(150);
    expect(s.light.get()).toBeGreaterThanOrEqual(0);
    expect(lit).toHaveLength(1);
    // From here on it answers. She finishes her hop and stands.
    goTo(s, 1);
    expect(s.goal.get()).toBe(1);
    pass(1000 * Math.max(LIGHT_S, HOP_S) + 2500);
    expect([s.light.get(), s.bar.get(), whereSheIs(s).z]).toEqual([LIT, 1, 0]);
    expect(frames).toHaveLength(0);
  });

  it('lets the camera be moved while it lights up, but presses only what is already to be seen', () => {
    const { s, taps } = shut(), own = s.own.get(), press = (x: number, y: number) => { down(s, 1, x, y); up(s, x, y, false); };
    own.there = [now, now];
    while (s.light.get() < 0) pass(5);
    // She stands at the right; this one is far to the left of her.
    press(X, Y);
    expect([taps, s.press.get()]).toEqual([[], null]);
    s.controls.set([[control('near', 100, { y: 75 }), control('drink', 10)], [], []]);
    pass(290);
    press(105 * B, 80 * B);
    expect(taps.map((t) => t.id)).toEqual(['near']);
    press(X, Y);
    expect(taps).toHaveLength(1);
    pass(500);
    press(X, Y);
    expect(taps).toHaveLength(2);
    const again = shut();
    again.s.own.get().there = [now, now];
    while (again.s.light.get() < 0) pass(5);
    down(again.s, 1, 200, 600);
    drag(again.s, 200);
    drag(again.s, 100);
    expect(again.s.own.get().cam.x).toBeGreaterThan(0.2);
  });

  it('goes where it was asked to while it was covered', () => {
    const { s, settled } = shut();
    goTo(s, 1);
    pass(300);
    expect(s.at.get()).toBe(0);
    s.own.get().there = [now, now];
    pass(3000);
    expect([s.at.get(), settled.at(-1)]).toEqual([1, 1]);
  });

  it('does not take a place that failed for one that is there', () => {
    const { s, lit } = shut(), own = s.own.get();
    own.there = [now, 0];
    giveUp(s, 1);
    pass(200);
    expect([lit.length, own.lacking]).toEqual([1, 1]);
  });

  it('is uncovered at once when all of it was shown before, or when nothing may glide', () => {
    for (const { s } of [shut(true), shut(false, true)]) {
      s.own.get().there = [now, now];
      expect(Math.max(...follow(s, 70).map((p) => p.z))).toBe(0);
      pass(80);
      expect([s.light.get(), s.bar.get()]).toEqual([LIT, 1]);
    }
  });

  it('waits neither for a place that cannot be shown nor for ever, and stops when the page is left', () => {
    const one = shut();
    one.s.own.get().there = [now, 0];
    giveUp(one.s, 1);
    pass(200);
    expect(one.lit).toHaveLength(1);
    const two = shut();
    pass(SHUT_MOST_MS - 200);
    expect(two.lit).toEqual([]);
    pass(400);
    expect(two.lit).toHaveLength(1);
    frames = [];
    const { s } = shut();
    pass(100);
    expect(frames).toHaveLength(1);
    leave(s);
    pass(50);
    expect(frames).toHaveLength(0);
  });
});

it('cuts instead of gliding with reduced motion, and still follows the finger', () => {
  const { s, settled } = stage();
  s.feel.set({ response: 0.42, reduced: true, depth: 0 });
  goTo(s, 2);
  pass(20);
  expect(s.at.get()).toBe(2);
  pass(20);
  expect(settled).toEqual([2]);
});

it('finds a thing where it is drawn when the page stands in the middle of a wide screen', () => {
  for (const rtl of [false, true]) {
    const { s, taps } = stage(rtl);
    s.size.set({ w: 800, h: 800, B, count: 3, rtl });
    s.insets.set([160, 160, 0]);
    // A right-to-left page is laid out from the left like any other; only the row of places is turned.
    const x = 160 + 70 * B;
    down(s, 1, x, Y);
    up(s, x, Y, false);
    expect(taps.map((t) => t.id)).toEqual(['fish']);
    pass(300);
    down(s, 1, x - 160, Y);
    up(s, x - 160, Y, false);
    pass(300);
    expect(taps.map((t) => t.id)).toEqual(['fish', 'drink']);
    down(s, 1, 160 + 12 * B, 104 * B);
    up(s, 160 + 12 * B, 104 * B, false);
    expect(taps.at(-1)).toMatchObject({ id: 'drink', x: 2, y: 4 });
  }
});

it('moves the text of a control one frame after the control, down and back', () => {
  const { s } = stage();
  const seen: [boolean, boolean][] = [];
  down(s, 1, X, Y);
  for (let i = 0; i < 8; i++) {
    pass(10);
    seen.push([!!s.press.get()?.sunk, !!s.carried.get()]);
  }
  letGo(s);
  for (let i = 0; i < 4; i++) {
    pass(10);
    seen.push([!!s.press.get()?.sunk, !!s.carried.get()]);
  }
  const art = seen.map(([a]) => a), text = seen.map(([, b]) => b);
  // It sinks inside a frame, so the text waits for the next; it is let go between two, so both are in the next.
  expect(text.indexOf(true)).toBe(art.indexOf(true) + 1);
  expect(text.lastIndexOf(true)).toBe(art.lastIndexOf(true));
  expect(frames).toHaveLength(0);
});

it('keeps a sunk look long enough to be drawn, however quickly it is let go', () => {
  for (const end of [(s: Stage) => up(s, X, Y, false), (s: Stage) => letGo(s)]) {
    const { s } = stage();
    down(s, 1, X, Y);
    while (!s.press.get()?.sunk) pass(5);
    const sank = now;
    end(s);
    expect(s.press.get()?.sunk).toBe(true);
    while (s.press.get()) pass(5);
    // Three frames of a slow screen: picture and text have both been down.
    expect(now - sank).toBeGreaterThanOrEqual(50);
    expect(now - sank).toBeLessThan(90);
    pass(50);
    expect(s.carried.get()).toBeNull();
  }
});

it('parts near and far only while the camera is on its way, and the same way as the places go', () => {
  for (const rtl of [false, true]) {
    const { s } = stage(rtl), sign = rtl ? -1 : 1;
    s.feel.set({ response: 0.42, reduced: false, depth: 0.1 });
    expect(aside(s, 0)).toBeCloseTo(0);
    expect(Math.abs(aside(s, 1))).toBeCloseTo(0.1 * W);
    s.at.set(0.5);
    expect(aside(s, 0)).toBeCloseTo(-0.05 * W * sign);
    expect(aside(s, 1)).toBeCloseTo(0.05 * W * sign);
    s.at.set(1);
    expect(aside(s, 1)).toBeCloseTo(0);
  }
});

describe('she can be touched', () => {
  const [HX, HY] = [310, 220];
  const here = (loose: boolean) => {
    const all = stage();
    all.s.hers.set({ there: true, loose: [loose, false, false] });
    return all;
  };

  it('answers a tap and a long press, and goes nowhere where she stands by herself', () => {
    const { s, taps, hers } = here(false);
    expect(down(s, 1, HX, HY)).toBe(true);
    up(s, HX, HY, false);
    down(s, 1, HX, HY);
    rest(s);
    up(s, HX, HY, false);
    down(s, 1, HX, HY);
    carry(s, HX - 100, HY);
    expect(s.grab.get()).toBeNull();
    up(s, HX - 100, HY, false);
    expect(hers.map(([what]) => what)).toEqual(['tap', 'hold', 'lift']);
    expect(taps).toEqual([]);
    expect(s.at.get()).toBe(0);
  });

  it('comes along with the finger, and walks from there to where she is put', () => {
    const { s, hers } = here(true);
    down(s, 1, HX, HY);
    carry(s, HX - 5, HY);
    expect(s.grab.get()).toBeNull();
    carry(s, 120, 400);
    const held = whereSheIs(s);
    expect([held.x + (21 * B) / 2, held.y + (21 * B) / 2]).toEqual([120, 400]);
    // A page that changes under her does not take her out of the hand.
    come(s, [{ x: 0, y: 0 }, null, null]);
    expect(whereSheIs(s)).toMatchObject({ x: held.x, y: held.y });
    up(s, 120, 400, false);
    expect(hers.at(-1)).toEqual(['drop', 120, 400]);
    come(s, [{ x: 100, y: 390, fixed: true }, null, null]);
    expect(Math.abs(whereSheIs(s).x - held.x)).toBeLessThan(1);
    pass(3000);
    expect(whereSheIs(s)).toMatchObject({ x: 100, y: 390 });
    // She stands on the screen now, not on the page.
    s.scrolls[0].set(200);
    expect(whereSheIs(s).y).toBe(390);
  });

  it('is out of reach while she makes way for a page that scrolls, or is elsewhere', () => {
    const { s } = here(true);
    s.duck.set(1);
    expect(down(s, 1, HX, HY)).toBe(false);
    up(s, HX, HY, true);
    s.duck.set(0);
    s.hers.set({ there: false, loose: [true] });
    expect(down(s, 1, HX, HY)).toBe(false);
  });
});

it('hands a long press on the page over, and lifting the finger is then no tap', () => {
  const { s, taps, holds } = stage();
  s.scrolls[0].set(30);
  down(s, 1, X, Y - 30);
  rest(s);
  expect(s.press.get()).toBeNull();
  up(s, X, Y - 30, false);
  pass(300);
  expect(holds).toEqual([[0, 20, 105]]);
  expect(taps).toEqual([]);
});

it('leaves the controls of a live page alone, but a finger still moves the camera there', () => {
  const { s, taps } = stage();
  s.hosted.set([true, false, true]);
  down(s, 1, X, Y);
  expect(s.press.get()).toBeNull();
  up(s, X, Y, false);
  expect(taps).toEqual([]);
  down(s, 1, 200, 600);
  drag(s, 200);
  drag(s, 100);
  expect(s.own.get().cam.x).toBeCloseTo(100 / W);
});

it('has nothing to touch in a place that is hidden, and everything again once it is not', () => {
  const { s, taps, holds } = stage(), { doubt } = s.veils[1], other = 20 * B;
  goTo(s, 1);
  pass(2500);
  const tap = () => {
    down(s, 1, other, Y);
    const pressed = s.press.get()?.id ?? null;
    up(s, other, Y, false);
    pass(200);
    return pressed;
  };
  expect(tap()).toBe('water');
  expect(taps).toHaveLength(1);
  // Somewhere else a record changes; the user comes back before the new picture is there.
  goTo(s, 0);
  pass(2500);
  beginDoubt(doubt, false, 1);
  goTo(s, 1);
  pass(2500);
  expect(hiddenBy(s.veils[1])).toBe(true);
  expect(tap()).toBeNull();
  down(s, 1, other, Y);
  rest(s);
  up(s, other, Y, false);
  expect([taps.length, holds.length]).toEqual([1, 0]);
  // A finger still moves the camera there.
  down(s, 1, 200, 600);
  drag(s, 200);
  drag(s, 260);
  expect(s.own.get().held).toBe(true);
  up(s, 200, 600, true);
  goTo(s, 1);
  pass(2500);
  endDoubt(doubt, 1);
  pass(100);
  expect(tap()).toBe('water');
  expect(taps).toHaveLength(2);
});

it('lets what is looked at change in view, but nobody comes back to it as it was', () => {
  const { s } = stage(), { doubt } = s.veils[0];
  beginDoubt(doubt, true, 1);
  expect(hiddenBy(s.veils[0])).toBe(false);
  goTo(s, 1);
  pass(2500);
  expect(hiddenBy(s.veils[0])).toBe(true);
  // The end of an older doubt does not uncover it while a newer one lasts.
  endDoubt(doubt, 1);
  beginDoubt(doubt, false, 2);
  pass(100);
  expect(hiddenBy(s.veils[0])).toBe(true);
  endDoubt(doubt, 2);
  pass(100);
  expect(hiddenBy(s.veils[0])).toBe(false);
});
