import { skyClock } from '../skyClock';

it('notifies subscribers on the local minute boundary and releases the timer', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 10, 26, 12, 34, 42, 0));
  const updates: number[] = [];
  const stop = skyClock.subscribe(() => updates.push(skyClock.read()));
  try {
    expect(skyClock.read()).toBe(12 + 34 / 60);
    jest.advanceTimersByTime(17999);
    expect(updates).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(updates).toEqual([12 + 35 / 60]);
    jest.advanceTimersByTime(59999);
    expect(updates).toHaveLength(1);
  } finally {
    stop();
    expect(jest.getTimerCount()).toBe(0);
    jest.useRealTimers();
  }
});
