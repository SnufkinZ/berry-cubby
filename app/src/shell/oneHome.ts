/**
 * The app lives in one window at a time, because there is one of her
 * (docs/design_agent.md §4.13). Android and iOS have one window; on web the
 * first tab holds a lock, and the others can call her over.
 */
import { Platform } from 'react-native';

export type Home = 'checking' | 'here' | 'elsewhere' | 'coming';

interface Locks {
  request(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, work: (lock: unknown) => Promise<void> | void): Promise<void>;
}
interface Channel {
  postMessage(message: string): void;
  onmessage: ((e: { data: string }) => void) | null;
}
export interface Window {
  locks?: Locks;
  channel?: () => Channel;
  reload: () => void;
}

const NAME = 'berrycubby.home';
/** Time for the tab that called to be the next in line. */
const STEP_ASIDE = 5000;

/** `leave` resolves once she may move. */
export function createOneHome(w: Window, leave: () => Promise<void>, stepAside = STEP_ASIDE) {
  let state: Home = w.locks ? 'checking' : 'here';
  let called = false;
  let leaving = false;
  let started = false;
  let channel: Channel | undefined;
  let waiting: AbortController | undefined;
  let aside: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const set = (next: Home) => {
    state = next;
    listeners.forEach((l) => l());
  };
  /** Kept until the tab closes or reloads. */
  const hold = () => {
    waiting = undefined;
    set('here');
    return new Promise<void>(() => {});
  };
  const wait = () => {
    if (waiting) return;
    waiting = new AbortController();
    // Stepping aside aborts the request, which is no error.
    w.locks!.request(NAME, { signal: waiting.signal }, hold).catch(() => undefined);
  };
  const stepAsideFor = () => {
    if (state === 'here' || state === 'checking') return;
    waiting?.abort();
    waiting = undefined;
    called = false;
    set('elsewhere');
    clearTimeout(aside);
    aside = setTimeout(wait, stepAside);
  };

  return {
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start() {
      if (started || !w.locks) return;
      started = true;
      channel = w.channel?.();
      if (channel) {
        channel.onmessage = () => {
          if (state !== 'here') return stepAsideFor();
          if (leaving) return;
          leaving = true;
          void leave().then(w.reload);
        };
      }
      void w.locks.request(NAME, { ifAvailable: true }, (lock) => {
        if (lock) return hold();
        set('elsewhere');
        wait();
      }).catch(() => set('here'));
    },
    call() {
      if (state !== 'elsewhere') return;
      clearTimeout(aside);
      called = true;
      wait();
      set('coming');
      channel?.postMessage('call');
    },
    /** Whether she is here because this tab called her; true once. */
    takeCalled() {
      const was = called;
      called = false;
      return was;
    },
  };
}

function browser(): Window {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return { reload: () => {} };
  const locks = (globalThis.navigator as { locks?: Locks } | undefined)?.locks;
  return {
    locks,
    channel: typeof BroadcastChannel === 'undefined' ? undefined : () => new BroadcastChannel(NAME) as unknown as Channel,
    reload: () => window.location.reload(),
  };
}

let finish: () => Promise<void> = async () => {};
/** What she does before she moves to another window. */
export const beforeLeaving = (work: () => Promise<void>) => {
  finish = work;
};
export const oneHome = createOneHome(browser(), () => finish());
// Replaced code still holds the lock; a reload gives it back.
if (__DEV__ && Platform.OS === 'web') (module as { hot?: { dispose(fn: () => void): void } }).hot?.dispose(() => window.location.reload());
export const takeCalledOver = oneHome.takeCalled;
