/**
 * The hour the prototype's places are lit for. The light moves on in steps, not every
 * minute: a step relights every place, and nobody sees a minute's difference.
 */
import { skyClock, type SkyClock } from '../blocks/skyClock';

const STEP_MIN = 10;

/** A clock that only tells of whole steps of another one. */
export function stepped(clock: SkyClock, minutes: number): SkyClock {
  const steps = 60 / minutes;
  // An hour is hours + minutes / 60, which may lie a hair under a whole step.
  const read = () => Math.floor(clock.read() * steps + 1e-6) / steps;
  return {
    read,
    subscribe(listener) {
      let last = read();
      return clock.subscribe(() => {
        const next = read();
        if (next === last) return;
        last = next;
        listener();
      });
    },
  };
}

export const worldClock = stepped(skyClock, STEP_MIN);
