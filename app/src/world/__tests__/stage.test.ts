import type { SharedValue } from 'react-native-reanimated';
import type { Control } from '../place';
import { SINK_MS, aside, come, down, drag, goTo, letGo, moving, noAnswers, pressShown, up, whereSheIs, type Stage, type Tap } from '../stage';
import { figure, poseOf } from '../figure';
import { spring } from '../springs';

jest.mock('react-native-reanimated', () => ({ useSharedValue: jest.fn() }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (f: (...a: unknown[]) => void, ...a: unknown[]) => f(...a) }));

const W = 390, B = 3;
const value = <T,>(v: T) => {
  const o = { value: v, get: () => o.value, set: (next: T) => { o.value = next; } };
  return o as unknown as SharedValue<T>;
};
const control = (id: string, x: number, more: Partial<Control> = {}): Control => ({ id, x, y: 100, w: 40, h: 15, rank: 1, ours: true, struck: false, origin: { x, y: 100 }, ...more });

let now = 0, frames: (() => void)[] = [];
function stage(rtl = false) {
  const taps: Tap[] = [], settled: number[] = [], knocks: number[] = [];
  const s = {
    at: value(0), head: value(0), tail: value(0), press: value(null), carried: value(null), insets: value([0, 0, 0]), bits: value([]), now: value(0),
    her: value(poseOf(figure(0))), spots: value([{ x: 300, y: 200 }, { x: 150, y: 400 }, null]), goal: value(0),
    controls: value([[control('drink', 10), control('fish', 60, { struck: true, ours: false })], [control('water', 10)], []]),
    scrolls: [value(0), value(0), value(0)], knock: value({ native: null, play: () => knocks.push(now) }),
    feel: value({ response: 0.42, reduced: false, depth: 0 }),
    own: value({ her: figure(0), cam: spring(0, 0.42), head: spring(0, 0.3), tail: spring(0, 0.5, 0.12), held: false, running: false, last: 0, finger: null, release: 0, settled: 0, asked: null, answers: null, shownPress: 0, sunkPress: 0, there: [] }),
    size: value({ w: W, B, count: 3, rtl }),
    told: { tap: (t: Tap) => taps.push(t), settled: (i: number) => settled.push(i) },
  } as unknown as Stage;
  return { s, taps, settled, knocks };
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

it('strikes at contact, once for each touch, with nothing left to do for the lift', () => {
  const { s, taps, knocks } = stage();
  for (let i = 0; i < 10; i++) {
    down(s, 1, 70 * B, Y);
    expect(knocks).toHaveLength(i + 1);
    pass(30);
    up(s, 70 * B, Y, false);
    pass(20);
  }
  pass(300);
  expect(knocks).toHaveLength(10);
  expect(taps.map((t) => t.id)).toEqual(Array(10).fill('fish'));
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

it('brings her along in a single leap, without a jerk, to her spot in the new place', () => {
  const { s } = stage();
  expect(whereSheIs(s)).toMatchObject({ x: 300, y: 200, z: 0, o: 1 });
  goTo(s, 1);
  const way = follow(s, 1500);
  expect(way.at(-1)).toMatchObject({ y: 400, z: 0, squash: 0, tilt: 0 });
  expect(way.at(-1)!.x).toBeCloseTo(150, 0);
  // Up once and down once.
  const ups = way.slice(1).filter((p, i) => p.z > 0 && way[i].z === 0).length;
  expect(ups).toBe(1);
  expect(Math.max(...way.map((p) => p.z))).toBeGreaterThan(30);
  // Never two frames with very different speeds, but where she takes off and lands.
  const speed = way.slice(1).map((p, i) => Math.hypot(p.x - way[i].x, p.y - p.z - way[i].y + way[i].z));
  const jerks = speed.slice(1).filter((v, i) => Math.abs(v - speed[i]) > 3).length;
  expect(jerks).toBeLessThanOrEqual(2);
  // She does not leave the screen on her way.
  expect(Math.min(...way.map((p) => p.x))).toBeGreaterThan(60);
  expect(Math.max(...way.map((p) => p.x))).toBeLessThan(330);
});

it('lets her ride with her place under the finger, and come back with it without a leap', () => {
  const { s } = stage();
  down(s, 1, 200, 600);
  drag(s, 200);
  drag(s, 80);
  follow(s, 16);
  expect(whereSheIs(s)).toMatchObject({ x: 300 - 120, y: 200, z: 0, tilt: 0 });
  drag(s, 170);
  up(s, 170, 600, true);
  expect(Math.max(...follow(s, 1200).map((p) => p.z))).toBe(0);
  expect(whereSheIs(s).x).toBeCloseTo(300, 0);
});

it('goes on from where she is, and as fast, when the goal changes in the air', () => {
  const { s } = stage();
  goTo(s, 1);
  const before = follow(s, 110);
  goTo(s, 0);
  const after = follow(s, 1500), last = before.at(-1)!;
  expect(after[0].x).toBeCloseTo(last.x, 5);
  expect([after[0].y, after[0].z]).toEqual([expect.closeTo(last.y, 5), last.z]);
  const was = last.x - before.at(-2)!.x, is = after[1].x - after[0].x;
  expect(Math.abs(is - was)).toBeLessThan(6);
  expect(after.at(-1)).toMatchObject({ y: 200, z: 0 });
  expect(after.at(-1)!.x).toBeCloseTo(300, 0);
});

it('stays in her place when the user goes to Chat, and follows as soon as a new place has a spot for her', () => {
  const { s } = stage();
  goTo(s, 2);
  pass(2500);
  // She is where she was: two screens away.
  expect(whereSheIs(s)).toMatchObject({ x: 300 - 2 * W, z: 0 });
  s.spots.set([{ x: 300, y: 200 }, null, null]);
  goTo(s, 1);
  pass(2500);
  expect(s.own.get().her.place).toBe(0);
  s.spots.set([{ x: 300, y: 200 }, { x: 150, y: 400 }, null]);
  come(s);
  pass(2500);
  expect(whereSheIs(s)).toMatchObject({ y: 400, z: 0, o: 1 });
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
    const { s, taps, knocks } = stage(rtl);
    s.size.set({ w: 800, B, count: 3, rtl });
    s.insets.set([160, 160, 0]);
    // A right-to-left page is laid out from the left like any other; only the row of places is turned.
    const x = 160 + 70 * B;
    down(s, 1, x, Y);
    up(s, x, Y, false);
    expect(knocks).toHaveLength(1);
    pass(300);
    down(s, 1, x - 160, Y);
    up(s, x - 160, Y, false);
    expect(knocks).toHaveLength(1);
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

it('counts an answer once it is seen or sounded, and only then', () => {
  const { s } = stage();
  s.own.get().answers = noAnswers();
  down(s, 1, X, Y);
  const p = s.press.get()!, { answers } = s.own.get();
  expect(answers!.press).toEqual([]);
  now += 5;
  pressShown(s.own, p, false);
  now += 40;
  pressShown(s.own, { ...p, sunk: true }, true);
  pressShown(s.own, { ...p, sunk: true }, true);
  expect(answers!.press).toEqual([{ at: p.at, drawn: p.at + 5 }]);
  expect(answers!.sunk).toBe(1);
  up(s, X, Y, true);
  pass(200);
  const strikeWith = (knock: unknown) => {
    s.knock.set(knock as never);
    down(s, 1, 70 * B, Y);
    up(s, 70 * B, Y, false);
    pass(200);
    return s.own.get().answers!.knocks.at(-1)!.how;
  };
  expect(strikeWith(null)).toBe('silent');
  expect(strikeWith({ native: null, play: () => undefined })).toBe('later');
  const source = { setBuffer: jest.fn(), connect: jest.fn(), start: jest.fn() };
  expect(strikeWith({ native: { context: { destination: {}, createBufferSource: () => source }, buffer: {} }, play: () => undefined })).toBe('direct');
  expect(source.start).toHaveBeenCalledTimes(1);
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
