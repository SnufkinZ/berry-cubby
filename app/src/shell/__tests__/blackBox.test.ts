/** What is known of a run of the app that has ended (design_agent §4.9). */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { endingOf, type Run } from '../blackBox';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
let mockPhone = { total: 8000, free: 3000, most: 256, low: false };
jest.mock('../../world/frameTimes', () => ({ frameTimes: { memory: async () => 700, phone: async () => mockPhone } }));
const KEY = 'berrycubby.blackBox';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The app started anew: the module keeps nothing. */
function start() {
  let box!: typeof import('../blackBox');
  jest.isolateModules(() => { box = jest.requireActual('../blackBox'); });
  return box;
}
const kept = async () => JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]') as Run[];
beforeEach(() => AsyncStorage.clear());

it('tells an error, an end in use and an end after the user had left apart', async () => {
  const one = start();
  one.step('today/');
  one.step('today/');
  one.step('today/list');
  await wait(300);
  expect((await kept())[0].steps.map((s) => s.what)).toEqual(['today/', 'today/list']);

  const two = start();
  // It says nothing of its end, so it was in use.
  expect(endingOf((await two.earlierRuns())[0])).toBe('gone');
  two.fault(new Error('no such picture'), true);
  await wait(50);

  const three = start(), runs = await three.earlierRuns();
  expect(runs.map(endingOf)).toEqual(['error', 'gone']);
  expect(runs[0].faults[0]).toMatchObject({ message: 'no such picture', fatal: true });
  expect(endingOf({ ...runs[1], away: true })).toBe('left');
  // It went on after the error, so that did not end it.
  expect(endingOf({ ...runs[0], steps: [{ at: new Date(Date.now() + 5_000).toISOString(), what: 'today/' }] })).toBe('gone');
});

it('keeps a few runs, and goes on when what is kept cannot be read', async () => {
  for (let i = 0; i < 8; i++) {
    const box = start();
    box.step('run ' + i);
    await wait(200);
  }
  const all = await kept();
  expect(all).toHaveLength(6);
  expect(all[0].steps[0].what).toBe('run 7');
  await AsyncStorage.setItem(KEY, '{broken');
  expect(await start().earlierRuns()).toEqual([]);
});

it('asks the phone for its memory, since Android does not say when it runs out', async () => {
  jest.useFakeTimers();
  try {
    const box = start(), low = jest.fn(), end = box.watchRun(), off = box.onLow(low);
    await jest.advanceTimersByTimeAsync(11_000);
    expect(low).not.toHaveBeenCalled();
    // Android does not call it low yet, but it is.
    mockPhone = { ...mockPhone, free: 400 };
    await jest.advanceTimersByTimeAsync(11_000);
    expect(low).toHaveBeenCalledTimes(1);
    expect(box.isLow()).toBe(true);
    expect(box.thisRun().steps.map((s) => s.what)).toContain('the phone ran low on memory');
    mockPhone = { ...mockPhone, free: 3000 };
    await jest.advanceTimersByTimeAsync(40_000);
    expect(box.isLow()).toBe(false);
    mockPhone = { ...mockPhone, low: true };
    await jest.advanceTimersByTimeAsync(6_000);
    expect(low).toHaveBeenCalledTimes(2);
    off();
    end();
  } finally {
    jest.useRealTimers();
  }
});
