/** Who is served first when images are filled (docs/ui/design_world_engine.md §5.2). */
import type { SharedValue } from 'react-native-reanimated';
import { STAND_BACK_MS, noPours, putJob, type Haste, type Job } from '../pour';
import type { Stage } from '../stage';

jest.mock('@shopify/react-native-skia', () => ({ Skia: { Surface: {} }, FilterMode: {}, MipmapMode: {} }));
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
  /** Each strip takes `ms` of the frame. */
  const job = (name: string, steps: number, haste: () => Haste, ms = 4): Job => {
    let left = steps;
    return { haste, done: () => left === 0, step: () => { log.push(name); left--; now += ms; return true; } };
  };
  const touch = (on: boolean) => { s.own.get().finger = on ? { id: 1 } as never : null; };
  return { s, pours, log, job, touch };
}

it('takes a little of each frame, the place in front first, and rests when it is done', () => {
  const { s, pours, log, job } = setUp();
  putJob(s, pours, 1, job('other', 2, () => 'later'));
  putJob(s, pours, 0, job('front', 2, () => 'soon'));
  for (let i = 1; i <= 4; i++) { frame(); expect(log).toHaveLength(i); }
  expect(log).toEqual(['front', 'front', 'other', 'other']);
  frame();
  frame();
  expect(frames).toHaveLength(0);
  expect(pours.get().running).toBe(false);
  // Quick ones go together, as many as fit.
  putJob(s, pours, 0, job('quick', 5, () => 'soon', 1));
  frame();
  expect(log.slice(4)).toHaveLength(3);
});

it('puts a place in view that has no picture before everything, wherever the camera is going', () => {
  const { s, pours, log, job, touch } = setUp();
  touch(true);
  putJob(s, pours, 0, job('front', 5, () => 'soon'));
  putJob(s, pours, 1, job('bare', 3, () => 'now', 2));
  frame();
  frame();
  frame();
  expect(log.slice(0, 4)).toEqual(['bare', 'bare', 'bare', 'front']);
});

it('stands back for a finger, but not for ever, and never when the user waits for it', () => {
  const { s, pours, log, job, touch } = setUp();
  putJob(s, pours, 1, job('later', 1000, () => 'later', 1));
  frame();
  expect(log).toHaveLength(3);
  touch(true);
  for (let t = 0; t < STAND_BACK_MS - 16; t += 8) frame();
  expect(log).toHaveLength(3);
  for (let i = 0; i < 4; i++) frame();
  const slow = log.length;
  frame();
  // Less of a frame than at rest.
  expect(log.length - slow).toBe(2);
  touch(false);
  frame();
  touch(true);
  const count = log.length;
  frame();
  expect(log).toHaveLength(count);
  putJob(s, pours, 0, job('tap', 1, () => 'soon'));
  frame();
  expect(log.at(-1)).toBe('tap');
});

it('lets some frames go by after one that came late', () => {
  const { s, pours, log, job } = setUp();
  putJob(s, pours, 1, job('later', 100, () => 'later', 0.5));
  for (let i = 0; i < 4; i++) frame();
  const before = log.length;
  frame(40);
  for (let i = 0; i < 2; i++) frame();
  expect(log).toHaveLength(before);
  for (let i = 0; i < 3; i++) frame();
  expect(log.length).toBeGreaterThan(before);
});

it('goes on with the new work of a place instead of the old', () => {
  const { s, pours, log, job } = setUp();
  const old = job('old', 5, () => 'later');
  putJob(s, pours, 1, old);
  frame();
  putJob(s, pours, 1, job('new', 1, () => 'later'));
  frame();
  frame();
  expect(log).toEqual(['old', 'new']);
});
