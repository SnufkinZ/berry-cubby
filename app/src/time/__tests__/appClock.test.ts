/** The app's wall clock and the sky that follows it (design_agent §4.10). */
import { skyClock } from '../../blocks/skyClock';
import { appClock } from '../appClock';

afterEach(() => appClock.set(Date.now()));

it('reads the time it was set to and runs on from there', () => {
  const at = new Date(2026, 11, 10, 18, 0).getTime();
  appClock.set(at);
  expect(Math.abs(appClock.now() - at)).toBeLessThan(50);
  expect(appClock.date().getHours()).toBe(18);
  expect(appClock.iso()).toBe(new Date(appClock.now()).toISOString());
});

it('moves the sky when it is set', () => {
  appClock.set(new Date(2026, 11, 10, 15, 0).getTime());
  const seen: number[] = [];
  const stop = skyClock.subscribe(() => seen.push(skyClock.read()));
  appClock.set(new Date(2026, 11, 10, 18, 30).getTime());
  stop();
  expect(seen).toEqual([18.5]);
});
