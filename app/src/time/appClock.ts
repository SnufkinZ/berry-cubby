/**
 * The app's wall clock (design_agent §4.10). Everything that stores or shows
 * the time of day reads it here, not from `Date`, so the demo can set the
 * day and the hour. Durations, animation and audio keep their own clocks.
 */

let offset = 0;
const listeners = new Set<() => void>();

function changed() {
  for (const listener of [...listeners]) listener();
}

export const appClock = {
  /** Milliseconds since the Unix epoch, as the app sees it. */
  now: () => Date.now() + offset,
  date: () => new Date(Date.now() + offset),
  iso: () => new Date(Date.now() + offset).toISOString(),
  /** From now on the clock reads `at` and runs on from there. */
  set(at: number) {
    offset = at - Date.now();
    changed();
  },
  /** Called whenever the clock is set, not as it runs. */
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
