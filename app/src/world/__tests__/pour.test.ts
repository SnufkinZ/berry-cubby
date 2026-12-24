/** Who is served first when images are filled (docs/ui/design_world_engine.md §5.2). */
import type { SharedValue } from 'react-native-reanimated';
import { STAND_BACK_MS, nextStrip, noPours, putJob, type Haste, type Job } from '../pour';
import type { Stage } from '../stage';

jest.mock('@shopify/react-native-skia', () => ({ Skia: { Surface: {} }, ClipOp: {} }));
jest.mock('react-native-reanimated', () => ({ useSharedValue: jest.fn() }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));

const value = <T,>(v: T) => { const o = { value: v, get: () => o.value, set: (n: T) => { o.value = n; } }; return o as unknown as SharedValue<T>; };
let now = 0, frames: ((at: number) => void)[] = [];
beforeEach(() => {
  now = 1000;
  frames = [];
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  global.requestAnimationFrame = ((f: (at: number) => void) => frames.push(f)) as unknown as typeof requestAnimationFrame;
});
const frame = (ms = 8) => { now += ms; const due = frames; frames = []; due.forEach((f) => f(now)); };

function setUp() {
  const s = { goal: value(0), own: value({ cam: { x: 0, v: 0, to: 0 }, held: false, finger: null }) } as unknown as Stage;
  const pours = value(noPours()), log: string[] = [];
  const job = (name: string, steps: number, haste: () => Haste): Job => {
    let left = steps;
    const j = { haste, press: () => 1, done: () => left === 0, step: (blocks: number) => { log.push(`${name} ${blocks}`); left--; return true; } };
    return j;
  };
  const touch = (on: boolean) => { s.own.get().finger = on ? { id: 1 } as never : null; };
  return { s, pours, log, job, touch };
}

it('fills one strip a frame, the place in front first, and rests when it is done', () => {
  const { s, pours, log, job } = setUp();
  putJob(s, pours, 1, job('other', 2, () => 'later'));
  putJob(s, pours, 0, job('front', 2, () => 'soon'));
  for (let i = 1; i <= 4; i++) { frame(); expect(log).toHaveLength(i); }
  expect(log.map((l) => l.split(' ')[0])).toEqual(['front', 'front', 'other', 'other']);
  frame();
  frame();
  expect(frames).toHaveLength(0);
  expect(pours.get().running).toBe(false);
});

it('fills a place nobody can see anything of yet in one go, but only while nothing moves', () => {
  const { s, pours, log, job, touch } = setUp();
  putJob(s, pours, 0, job('empty', 3, () => 'now'));
  frame();
  expect(log).toEqual(Array(3).fill('empty Infinity'));
  // On the way into it, with the finger still down: large strips, at once, but one a frame.
  touch(true);
  putJob(s, pours, 0, job('entered', 3, () => 'now'));
  frame();
  frame();
  expect(log.slice(3)).toEqual(Array(2).fill('entered 6000'));
});

it('stands back for a finger, but not for ever, and never when the user waits for it', () => {
  const { s, pours, log, job, touch } = setUp();
  putJob(s, pours, 1, job('later', 1000, () => 'later'));
  frame();
  expect(log).toHaveLength(1);
  touch(true);
  for (let t = 0; t < STAND_BACK_MS - 8; t += 8) frame();
  expect(log).toHaveLength(1);
  for (let i = 0; i < 10; i++) frame();
  // Smaller strips than at rest.
  const small = Number(log.at(-1)!.split(' ')[1]);
  expect(log.length).toBeGreaterThan(5);
  expect(small).toBeLessThanOrEqual(800);
  touch(false);
  frame();
  touch(true);
  const count = log.length;
  frame();
  expect(log).toHaveLength(count);
  putJob(s, pours, 0, job('tap', 1, () => 'soon'));
  frame();
  expect(log.at(-1)).toMatch(/^tap/);
});

it('takes less at a time after a late frame, and more again bit by bit', () => {
  expect(nextStrip(1600, 25, 8.3)).toBe(800);
  expect(nextStrip(400, 25, 8.3)).toBe(390);
  expect(nextStrip(800, 8.4, 8.3)).toBeCloseTo(920);
  expect(nextStrip(1600, 8.4, 8.3)).toBe(1600);
});

it('goes on with the new work of a place instead of the old', () => {
  const { s, pours, log, job } = setUp();
  const old = job('old', 5, () => 'later');
  putJob(s, pours, 1, old);
  frame();
  putJob(s, pours, 1, job('new', 1, () => 'later'));
  frame();
  frame();
  expect(log.map((l) => l.split(' ')[0])).toEqual(['old', 'new']);
});
