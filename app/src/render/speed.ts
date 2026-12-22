/**
 * The speed test's recorder (docs/in_process/plan_feel.md §0): how long a touch
 * waits for its answer, where that time goes, and the frames that came late.
 * It keeps numbers only. Off, every call is one flag check.
 */
import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from 'react';

/** `first` and `again`: a switch by the bar to a page not yet, or already, seen since the app started. */
export const WAITS = ['press', 'first', 'again', 'page', 'sheet'] as const;
export type Wait = (typeof WAITS)[number];
export const STAGES = ['layout', 'scene', 'tiles', 'light'] as const;
export type Stage = (typeof STAGES)[number];
/** What one press set in motion: scenes built, tiles looked at and drawn anew, lightings prepared. */
export const COUNTS = ['scenes', 'checked', 'rebuilt', 'lights'] as const;
export type Count = (typeof COUNTS)[number];

export interface Spread { count: number; median: number; p95: number; max: number }
export interface Frames { count: number; late: number; frozen: number; longest: number }

interface Answers {
  /** The app has the frame ready. */
  ready: number[];
  /** The UI thread is through with drawing it. The GPU and the compositor come after. */
  drawn: number[];
  /** The place was in front with nothing in it. */
  blank: number[];
  /** Given up before the answer: how long it had been waited for. */
  missed: number[];
}
type PressWork = { ms: number } & Record<Count, number>;

/** One recording, as raw numbers, so that several can be put together. */
export interface Run {
  ms: number;
  waits: Partial<Record<Wait, Answers>>;
  stages: Partial<Record<Stage, number[]>>;
  presses: PressWork[];
  js: Frames;
  ui: Frames;
}

export interface SpeedReport {
  seconds: number;
  waits: Partial<Record<Wait, { ready: Spread; drawn: Spread; blank: Spread; missed: Spread }>>;
  stages: Partial<Record<Stage, Spread>>;
  pressMs: Spread;
  pressCounts: Record<Count, number>;
  js: Frames;
  ui: Frames;
}

/** A frame later than this is seen as a hitch; one later than `FROZEN_MS`, as a stop. */
const LATE_MS = 34;
const FROZEN_MS = 100;
/** Longer than any stall: the app was in the background. */
const AWAY_MS = 5_000;
/** A page opened by a room's code still belongs to the tap that ran it. */
const TOUCH_KEPT_MS = 1_500;

export const noFrames = (): Frames => ({ count: 0, late: 0, frozen: 0, longest: 0 });

export function countFrame(f: Frames, ms: number): Frames {
  'worklet';
  if (ms > AWAY_MS) return f;
  return { count: f.count + 1, late: f.late + (ms > LATE_MS ? 1 : 0), frozen: f.frozen + (ms > FROZEN_MS ? 1 : 0), longest: Math.max(f.longest, ms) };
}

export function spread(values: readonly number[]): Spread {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (part: number) => sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? 0;
  return { count: sorted.length, median: at(0.5), p95: at(0.95), max: sorted.at(-1) ?? 0 };
}

export function reportOf(runs: readonly Run[]): SpeedReport {
  const frames = (which: 'js' | 'ui') => runs.map((r) => r[which]).reduce((a, b) => ({
    count: a.count + b.count, late: a.late + b.late, frozen: a.frozen + b.frozen, longest: Math.max(a.longest, b.longest),
  }), noFrames());
  const waits: SpeedReport['waits'] = {};
  for (const wait of WAITS) {
    const all = runs.flatMap((r) => r.waits[wait] ?? []);
    if (!all.length) continue;
    const of = (key: keyof Answers) => spread(all.flatMap((a) => a[key]));
    waits[wait] = { ready: of('ready'), drawn: of('drawn'), blank: of('blank'), missed: of('missed') };
  }
  const stages: SpeedReport['stages'] = {};
  for (const stage of STAGES) {
    const all = runs.flatMap((r) => r.stages[stage] ?? []);
    if (all.length) stages[stage] = spread(all);
  }
  const presses = runs.flatMap((r) => r.presses);
  return {
    seconds: Math.round(runs.reduce((ms, r) => ms + r.ms, 0) / 1000),
    waits,
    stages,
    pressMs: spread(presses.map((p) => p.ms)),
    pressCounts: Object.fromEntries(COUNTS.map((c) => [c, spread(presses.map((p) => p[c])).median])) as Record<Count, number>,
    js: frames('js'),
    ui: frames('ui'),
  };
}

let run: (Omit<Run, 'ms' | 'ui'> & { since: number }) | null = null;
interface Press { since: number; work: PressWork }
let press: Press | null = null;
/** `asked`: when the app began to go there. Content mounted before that belongs to an earlier visit. */
let going: { wait: Wait; place: string; since: number; asked: number; shown: number | null } | null = null;
let touched: number | null = null;
let frame = 0;
let afterDraw: ((done: (at: number) => void) => void) | null = null;
const seen = new Set<string>();
const testers = new Map<string, PressTester>();
const listeners = new Set<() => void>();
let settling: (() => void)[] = [];
const now = () => performance.now();

/** Holds a control of a page down without setting it off, for the standard test. */
export interface PressTester { down(): boolean; up(): void }

/** When the finger moved, on this clock; a platform with another clock gets the moment it was heard. */
function touchTime(at?: number): number {
  const heard = now();
  return at !== undefined && at <= heard && heard - at < AWAY_MS ? at : heard;
}

function answers(wait: Wait): Answers {
  return (run!.waits[wait] ??= { ready: [], drawn: [], blank: [], missed: [] });
}

function settled() {
  const waiting = settling;
  settling = [];
  waiting.forEach((done) => done());
}

function answered(wait: Wait, since: number) {
  const to = answers(wait);
  const ready = now();
  to.ready.push(ready - since);
  afterDraw?.((at) => {
    const heard = now();
    to.drawn.push((at >= ready && at <= heard ? at : heard) - since);
  });
  settled();
}

function giveUpPress() {
  if (!press) return;
  answers('press').missed.push(now() - press.since);
  press = null;
  settled();
}

function giveUpGoing() {
  if (!going) return;
  answers(going.wait).missed.push(now() - going.since);
  going = null;
  settled();
}

function watchFrames() {
  let last = now();
  const next = () => {
    if (!run) return;
    const at = now();
    run.js = countFrame(run.js, at - last);
    last = at;
    frame = requestAnimationFrame(next);
  };
  frame = requestAnimationFrame(next);
}

export const speed = {
  on: () => run !== null,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  start() {
    cancelAnimationFrame(frame);
    run = { since: now(), waits: {}, stages: {}, presses: [], js: noFrames() };
    press = going = touched = null;
    watchFrames();
    listeners.forEach((l) => l());
  },
  /** Ends the recording; what is still waited for counts as missed. The UI thread counts its own frames, so they are handed in. */
  stop(ui: Frames): Run | null {
    if (!run) return null;
    giveUpPress();
    giveUpGoing();
    cancelAnimationFrame(frame);
    const { since, ...rest } = run;
    run = null;
    listeners.forEach((l) => l());
    return { ...rest, ms: now() - since, ui };
  },
  /** Who can tell when the UI thread has drawn. */
  drawWith(tell: typeof afterDraw) {
    afterDraw = tell;
  },
  /** Resolves once nothing is waited for; after `ms` the wait is given up. */
  async settled(ms: number): Promise<void> {
    if (!press && !going) return;
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        giveUpPress();
        giveUpGoing();
      }, ms);
      settling.push(() => {
        clearTimeout(timer);
        done();
      });
    });
  },

  /** A finger went down on something of the room. */
  pressed(at?: number) {
    if (!run) return;
    giveUpPress();
    press = { since: touchTime(at), work: { ms: 0, scenes: 0, checked: 0, rebuilt: 0, lights: 0 } };
  },
  /** The press going on, to be handed back with its answer. */
  thisPress: (): Press | null => press,
  /** The pressed look of that press is ready to draw. */
  pressShown(which: Press | null) {
    if (!run || !press || which !== press) return;
    const { since, work } = press;
    press = null;
    run.presses.push(work);
    answered('press', since);
  },
  /** The finger is up, or the page took the touch to scroll. */
  pressOver(scrolled = false) {
    if (!run) return;
    if (scrolled) {
      press = null;
      settled();
    } else giveUpPress();
  },

  /** A tap was completed; what it opens is measured from here. */
  tapped(at?: number) {
    if (run) touched = touchTime(at);
  },
  /** The app starts to go to a place. */
  leaving(how: 'dock' | 'page' | 'sheet', place: string) {
    if (!run) return;
    giveUpGoing();
    const asked = now();
    going = {
      wait: how === 'dock' ? (seen.has(place) ? 'again' : 'first') : how,
      place,
      since: touched !== null && asked - touched < TOUCH_KEPT_MS ? touched : asked,
      asked,
      shown: null,
    };
    touched = null;
  },
  /** The places open now, the front one last. It also catches a native back, which asks nobody. */
  open(places: readonly string[]) {
    const front = places.at(-1);
    if (front !== undefined) seen.add(front);
    if (!run || !going) return;
    if (places.includes(going.place)) going.shown ??= now();
    else if (going.shown !== null) giveUpGoing();
  },
  /** A place has its first complete content, mounted at `mounted`. */
  arrived(place: string, mounted: number) {
    if (!run || !going || going.place !== place || mounted < going.asked) return;
    const { wait, since, shown } = going;
    going = null;
    answers(wait).blank.push(shown === null ? 0 : now() - shown);
    answered(wait, since);
  },

  time<T>(stage: Stage, work: () => T): T {
    if (!run) return work();
    const from = now();
    const result = work();
    const took = now() - from;
    (run.stages[stage] ??= []).push(took);
    if (press) press.work.ms += took;
    return result;
  },
  count(what: Count, n: number) {
    if (press) press.work[what] += n;
  },

  offerPress(place: string, tester: PressTester) {
    testers.set(place, tester);
    return () => {
      if (testers.get(place) === tester) testers.delete(place);
    };
  },
  pressTester: (place: string) => testers.get(place),
};

export const useSpeedOn = () => useSyncExternalStore(speed.subscribe, speed.on, speed.on);

/** The place a screen is, so that its content can say where it arrived. */
export const SpeedPlace = createContext('');

/** Reports a newly mounted place once its content is there, in the frame that can draw it. */
export function useArrival(ready: boolean) {
  const place = useContext(SpeedPlace);
  const mounted = useRef(0);
  useEffect(() => {
    mounted.current = now();
  }, []);
  useEffect(() => {
    if (!ready || !speed.on()) return;
    const id = requestAnimationFrame(() => speed.arrived(place, mounted.current));
    return () => cancelAnimationFrame(id);
  }, [ready, place]);
}
