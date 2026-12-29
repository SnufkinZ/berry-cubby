/** What the engine's test makes of what it saw (docs/ui/design_world_engine.md §7.1, §7.3). */
import type { Control } from '../place';
import { answered, openedWell, toPress, verdicts, type Moving } from '../check';
import { covered, during, flowOf, flows, framesFromTicks, framesOf, shownAfter, type Frame } from '../frames';
import { stepped } from '../sky';

jest.mock('react-native-reanimated', () => ({ useSharedValue: jest.fn() }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn(), scheduleOnUI: jest.fn(), runOnUIAsync: jest.fn() }));

/** A frame every `every` ms on a screen of `rate`, each ready after `took`. */
const steady = (every: number, rate: number, took = 5, ms = 10_000): Frame[] =>
  Array.from({ length: Math.round(ms / every) }, (_, i) => ({ meant: i * every, begun: i * every, took, allowed: 1000 / rate, rate, lost: 0 }));

it('calls a swipe smooth by what the screen allows, not by its own habit', () => {
  const good = flowOf(steady(1000 / 120, 120), 0, 10_000);
  expect(good).toMatchObject({ missed: 0, late: 0, long: 0, rate: { low: 120, high: 120 } });
  expect(good.fps).toBeCloseTo(120);
  expect(flows(good)).toBe(true);
  // Thirty frames a second without a single uneven one.
  const slow = flowOf(steady(1000 / 30, 120), 0, 10_000);
  expect(slow.fps).toBeCloseTo(30);
  expect(slow.missed).toBeGreaterThan(890);
  expect(flows(slow)).toBe(false);
  // The same on a screen the phone holds at sixty.
  expect(flows(flowOf(steady(1000 / 60, 60), 0, 10_000))).toBe(true);
  expect(flows(flowOf(steady(1000 / 60, 120), 0, 10_000))).toBe(false);
});

it('sees frames that began in time but were ready too late, a stop, and a picture that stood still to the end', () => {
  expect(flowOf(steady(1000 / 120, 120, 12), 0, 10_000)).toMatchObject({ missed: 0, late: 1200 });
  expect(flows(flowOf(steady(1000 / 120, 120, 12), 0, 10_000))).toBe(false);
  const stopped = steady(1000 / 120, 120).filter((f) => f.begun < 5000 || f.begun > 5050);
  const held = flowOf(stopped, 0, 10_000);
  expect(held).toMatchObject({ long: 1 });
  expect([held.stop[0] < 5000, held.stop[1] > 5050]).toEqual([true, true]);
  expect(flows(flowOf(stopped, 0, 10_000))).toBe(false);
  expect(flowOf(steady(1000 / 120, 120, 5, 6000), 0, 10_000).longest).toBeCloseTo(4000, -2);
  expect(flows(flowOf([], 0, 10_000))).not.toBe(true);
  // Without the screen's rate nobody can tell.
  expect(flows(flowOf(steady(1000 / 120, 0), 0, 10_000))).toBeNull();
});

it('does not take frames lost from the record for frames that were not shown', () => {
  const frames = steady(1000 / 120, 120).filter((_, i) => i !== 600 && i !== 601);
  frames[600] = { ...frames[600], lost: 2 };
  expect(flowOf(frames, 0, 10_000).missed).toBe(0);
});

it('counts from the touch to the frame that shows the answer', () => {
  const frames = steady(10, 100, 6, 1000);
  // Touched and drawn between two ticks: the next frame has it.
  expect(shownAfter({ at: 101, drawn: 104 }, 'picture', frames)).toEqual({ frames: 1, ms: 15 });
  // Drawn while the frame of 110 was made: a picture is in the one of 120, a moved view in this one.
  expect(shownAfter({ at: 101, drawn: 113 }, 'picture', frames)).toEqual({ frames: 2, ms: 25 });
  expect(shownAfter({ at: 101, drawn: 113 }, 'view', frames)).toEqual({ frames: 1, ms: 15 });
  // Drawn, and never shown.
  expect(shownAfter({ at: 101, drawn: 113 }, 'picture', frames.filter((f) => f.begun < 110))).toBeNull();
  expect(answered([{ at: 101, drawn: 104 }, { at: 5000, drawn: 5003 }], 'picture', frames, 3)).toMatchObject({ done: 1, wanted: 3 });
});

it('counts a frame that was slow to draw for as long as it took', () => {
  // A press every half second on a screen of 120, drawn at once, in a frame that takes 80 ms.
  const tick = 1000 / 120, slow = steady(tick, 120, 80), quickly = steady(tick, 120, 7);
  const presses = Array.from({ length: 20 }, (_, i) => ({ at: 60 * i * tick + 0.3, drawn: 60 * i * tick + 1 }));
  const seen = answered(presses, 'picture', slow, 20);
  expect(seen.ms.median).toBeCloseTo(88, 0);
  expect(seen.frames.median).toBe(10);
  expect(verdicts({ ...good, press: seen }).press).toBe(false);
  const fine = answered(presses, 'picture', quickly, 20);
  expect([fine.frames.p95, verdicts({ ...good, press: fine }).press]).toEqual([1, true]);
  // Late by one tick is two frames, by two is three; the system cannot allow more than two ticks.
  const late = (took: number, allowed = tick) => shownAfter(presses[0], 'picture', slow.map((f) => ({ ...f, took, allowed })))!.frames;
  expect([late(8), late(12), late(20), late(80, 90)]).toEqual([1, 2, 3, 9]);
});

it('never answers before the touch: a frame that was over by then shows nothing of it', () => {
  // The only frame near was ready 45 ms before the finger came.
  const old: Frame[] = [{ meant: 50, begun: 50, took: 5, allowed: 8, rate: 120, lost: 0 }];
  expect(shownAfter({ at: 100, drawn: 101 }, 'view', old)).toBeNull();
  expect(shownAfter({ at: 100, drawn: 101 }, 'picture', old)).toBeNull();
  // Touched while a frame is made, and moved in that same frame.
  expect(shownAfter({ at: 52, drawn: 53 }, 'view', old)).toEqual({ frames: 1, ms: 3 });
  // Seeds of all kinds: never no time, never less than a frame.
  for (let i = 0; i < 500; i++) {
    const frames = steady(8, 125, (i * 7) % 40, 400), at = (i * 13) % 380, drawn = at + (i % 17);
    for (const by of ['view', 'picture'] as const) {
      const s = shownAfter({ at, drawn }, by, frames);
      if (s) expect(s.ms > 0 && s.frames >= 1).toBe(true);
    }
  }
});

it('takes the ticks of our own thread for frames that last until the next', () => {
  const frames = framesFromTicks([0, 16, 32]);
  expect(frames.map((f) => Math.round(f.took))).toEqual([16, 16, 17]);
  expect(shownAfter({ at: 10, drawn: 17 }, 'view', frames)).toMatchObject({ frames: 1, ms: 22 });
});

it('says for what part of a test the work went on', () => {
  expect(covered([10, 20], [[0, 12], [15, 18], [30, 40]])).toBeCloseTo(0.5);
  expect(covered([10, 20], [[0, 50]])).toBe(1);
  expect(covered([10, 20], [])).toBe(0);
  expect(covered([10, 10], [[0, 50]])).toBe(0);
});

it('reads the record of the system', () => {
  expect(framesOf([1, 2, 3, 4, 120, 0, 5, 6, 7, 8, 60, 1, 9])).toEqual([
    { meant: 1, begun: 2, took: 3, allowed: 4, rate: 120, lost: 0 }, { meant: 5, begun: 6, took: 7, allowed: 8, rate: 60, lost: 1 }]);
});

const spreadOf = (v: number) => ({ count: 20, median: v, p95: v, max: v });
const quick = { frames: spreadOf(1), ms: spreadOf(9), done: 20, wanted: 20 };
const smooth = { flow: flowOf(steady(1000 / 120, 120), 0, 10_000), blank: 0, stop: [] };
const good: Moving = {
  recorded: true, best: 120, swipe: smooth, press: quick, busyPress: quick, move: quick, landed: true,
  prepared: { ...smooth, times: 3, work: 0.95, press: quick, pressWork: 0.9 },
};

it('passes only what was seen', () => {
  expect(Object.values(verdicts(good)).every((v) => v === true)).toBe(true);
  expect(verdicts({ ...good, press: { ...quick, done: 19 } }).press).toBe(false);
  expect(verdicts({ ...good, press: { ...quick, frames: spreadOf(3) } }).press).toBe(false);
  // An empty room in view is a failure however even the frames were, also where nobody records them.
  expect(verdicts({ ...good, recorded: false, swipe: { ...smooth, blank: 8 } }).swipe).toBe(false);
  // Without the system's record the times prove nothing, good or bad.
  expect(verdicts({ ...good, recorded: false })).toMatchObject({ press: null, busyPress: null, move: null, preparedPress: null });
  // Nothing in these rooms could be pressed.
  expect(verdicts({ ...good, press: answered([], 'picture', [], 0) }).press).toBeNull();
});

it('passes nothing that was not there while rooms were to be prepared, and forgives no failure for it', () => {
  const idle = { ...good.prepared, times: 0, work: 0, pressWork: 0 };
  expect(verdicts({ ...good, prepared: idle })).toMatchObject({ preparedSwipe: null, preparedPress: null });
  expect(verdicts({ ...good, prepared: { ...idle, blank: 5, press: { ...quick, done: 0 } } })).toMatchObject({ preparedSwipe: false, preparedPress: false });
});

it('takes three seconds behind the cover for a failure, but not rooms that are still being made then', () => {
  const opened = { ...smooth, recorded: true, wait: 1400, lacking: 0, places: [] };
  expect([opened, { ...opened, wait: 3100 }, { ...opened, lacking: 1 }].map(openedWell)).toEqual([true, false, true]);
});

it('presses the largest control that is in view and that she does not stand on', () => {
  const c = (id: string, x: number, y: number, w: number, more: Partial<Control> = {}): Control => ({ id, x, y, w, h: 10, rank: 1, ours: true, origin: { x, y }, ...more });
  const view = { top: 60, bottom: 600 };
  const all = [c('small', 10, 40, 20), c('large', 10, 60, 80), c('lamp', 0, 80, 100, { ours: false }), c('below', 0, 195, 100), c('above', 0, 15, 100)];
  expect(toPress(all, 3, 12, view, null)).toEqual({ id: 'large', x: 162, y: 195 });
  expect(toPress(all, 3, 12, view, { x: 140, y: 180 })?.id).toBe('small');
  expect(toPress(undefined, 3, 0, view, null)).toBeNull();
});

it('says what went on during a stop, whichever thread did it', () => {
  // The other clock is 1000 ahead.
  const work = [{ name: 'picture', from: 100, to: 160, ours: true }, { name: 'fill', from: 1130, to: 1150, ours: false }, { name: 'fill', from: 1190, to: 1230, ours: false }, { name: 'read', from: 300, to: 400, ours: true }];
  expect(during([1120, 1200], work, 1000)).toEqual([{ name: 'picture', ms: 40 }, { name: 'fill', ms: 30 }]);
  expect(during([1500, 1600], work, 1000)).toEqual([]);
});

it('moves the light on in steps', () => {
  let hour = 10 + 9 / 60;
  const listeners = new Set<() => void>(), told = jest.fn();
  const clock = stepped({ read: () => hour, subscribe: (l) => { listeners.add(l); return () => void listeners.delete(l); } }, 10);
  const stop = clock.subscribe(told);
  const minute = (m: number) => { hour = 10 + m / 60; listeners.forEach((l) => l()); };
  expect(clock.read()).toBe(10);
  for (let m = 10; m < 20; m++) { minute(m); expect(clock.read()).toBeCloseTo(10 + 1 / 6); }
  expect(told).toHaveBeenCalledTimes(1);
  minute(20);
  expect(told).toHaveBeenCalledTimes(2);
  stop();
  expect(listeners.size).toBe(0);
});
