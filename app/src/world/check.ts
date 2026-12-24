/**
 * The engine's own test (docs/ui/design_world_engine.md §7.1, §7.3). It touches
 * the world through the same functions as a finger, on the UI thread. When an
 * answer was shown is worked out from the system's own record of the frames
 * where there is one; a slow-motion video says whether that is right. An answer
 * that is missing counts as a failure, and a test whose conditions were not
 * there says nothing.
 */
import { runOnUIAsync, scheduleOnUI } from 'react-native-worklets';

import { spread, type Spread } from '../render/speed';
import { covered, flowOf, flows, framesFromTicks, framesOf, shownAfter, type Flow, type Frame, type Span } from './frames';
import { frameTimes } from './frameTimes';
import type { Home } from './home';
import { forgetLumps, lumpsSeen, productsRun, type Lump } from './products';
import { down, drag, goTo, letGo, noAnswers, up, type Answer, type Answers, type Stage } from './stage';

const SWIPE_MS = 10_000;
/** The same while a place is prepared. */
const BUSY_SWIPE_MS = 4_000;
const PRESSES = 20;
const HARD_PRESSES = 100;
const SWITCHES = 20;
const STRIKES = 10;
const ECHOES = 8;
/** Shorter than a hurried finger, and longer than it takes a control to sink. */
const HARD_EVERY_MS = 90;
/** How long the JS thread is kept busy while the world is touched. */
export const BLOCK_MS = 500;
/** What §7.3 asks for. */
const MOST_FRAMES = 2;
const MOST_WAIT_MS = 50;
/** So much of a test has to pass while a place is really being prepared. */
const ENOUGH_WORK = 0.8;
/** The camera at rest, whatever it did before. */
const REST_MS = 1_500;

/** Answers: how many there were, and how long they took to reach the display. */
export interface Answered { frames: Spread; ms: Spread; done: number; wanted: number }
export interface EngineReport {
  /** The system's own record of the frames was there; without it the times are the engine's own and prove nothing. */
  recorded: boolean;
  /** The highest rate of the screen; 0 when unknown. */
  best: number;
  swipe: Flow;
  press: Answered;
  /** The same with the JS thread busy. */
  busyPress: Answered;
  /** The hard button of the second place: how often it was seen sunk. */
  hard: { sunk: number; wanted: number };
  /** Products that ran because of the presses. */
  products: number;
  move: Answered;
  /** After the quick switches the camera is where the last one sent it. */
  landed: boolean;
  /** Strikes whose sound was handed to the system, by whom, and whether the sound was running meanwhile. */
  knocks: { wanted: number; direct: number; later: number; silent: number; running: boolean | null; ms: Spread };
  /** While another place is prepared again and again: `times` to the end, and for what part of each test it went on. */
  preparing: { times: number; work: { swipe: number; press: number; echo: number }; swipe: Flow; press: Answered; echo: Spread; echoAlone: Spread; echoes: number };
  /** What held a thread in one go while a place was prepared. */
  lumps: ReadonlyMap<string, Lump>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Keeps this thread from doing anything else. */
export function block(ms: number) {
  const until = performance.now() + ms;
  while (performance.now() < until);
}

export function answered(answers: readonly Answer[], by: 'view' | 'picture', frames: readonly Frame[], wanted: number): Answered {
  const seen = answers.flatMap((a) => shownAfter(a, by, frames) ?? []);
  return { frames: spread(seen.map((s) => s.frames)), ms: spread(seen.map((s) => s.ms)), done: seen.length, wanted };
}
const quick = (a: Answered) => a.wanted > 0 && a.done >= a.wanted && a.frames.p95 <= MOST_FRAMES;

export type Verdict = boolean | null;
/** What §7.3 says to each line; null when this phone could not say. */
export function verdicts(r: EngineReport) {
  const sure = (ok: boolean): Verdict => (r.recorded ? ok : null);
  const { knocks: k, preparing: p } = r;
  // What passes while nothing was prepared has not passed that test; what fails has failed all the same.
  const working = (part: number) => p.times > 0 && part >= ENOUGH_WORK;
  const under = (part: number, ok: Verdict): Verdict => (ok && !working(part) ? null : ok);
  return {
    swipe: flows(r.swipe),
    press: sure(quick(r.press)),
    busy: sure(quick(r.busyPress)),
    hard: r.hard.sunk === r.hard.wanted,
    products: r.press.done > 0 && r.products === 0,
    move: sure(quick(r.move)),
    landed: r.landed,
    // Handed over is not heard: a sound that did not go out is a failure, one that did still wants an ear.
    knocks: k.direct !== k.wanted || k.running === false ? false : null,
    prepareWork: working(p.work.swipe) && working(p.work.press) && working(p.work.echo),
    prepareSwipe: under(p.work.swipe, flows(p.swipe)),
    preparePress: under(p.work.press, sure(quick(p.press))),
    prepareEcho: under(p.work.echo, p.echoes === ECHOES && p.echoAlone.count === ECHOES && p.echo.p95 - p.echoAlone.median <= MOST_WAIT_MS),
  };
}

/** Taps a control at its middle, `times` times, on the UI thread's own clock. */
function tapOften(s: Stage, place: number, id: string, times: number, every: number, lift: boolean) {
  'worklet';
  const c = s.controls.get()[place]?.find((k) => k.id === id);
  if (!c) return;
  const { B } = s.size.get();
  const x = (c.x + c.w / 2) * B + (s.insets.get()[place] ?? 0), y = (c.y + c.h / 2) * B - s.scrolls[place].get();
  for (let i = 0; i < times; i++) {
    setTimeout(() => down(s, 1, x, y), i * every);
    // Lifted as a cancelled touch, so nothing in the room is set off.
    setTimeout(() => up(s, x, y, !lift), i * every + every * 0.75);
  }
}
/** To the far end and back in 1.6 s, always at the same speed, so that every frame has something new to show. */
function swing(s: Stage, from: number, until: number, x: number, count: number) {
  'worklet';
  const now = performance.now();
  if (now >= until) {
    up(s, x, 0, true);
    return;
  }
  const turn = ((now - from) / 1600) % 1;
  drag(s, x - (turn < 0.5 ? 2 * turn : 2 - 2 * turn) * (count - 1) * s.size.get().w);
  requestAnimationFrame(() => swing(s, from, until, x, count));
}

/** Hands over what was counted and starts anew. */
const take = (s: Stage): Promise<Answers> => runOnUIAsync(() => {
  'worklet';
  const own = s.own.get(), got = own.answers;
  own.answers = noAnswers();
  return got ?? noAnswers();
});
/** The time of the sound's output, in seconds; it stands still when nothing is played out. */
const soundClock = (s: Stage): Promise<number | null> => runOnUIAsync(() => {
  'worklet';
  return s.knock.get()?.native?.context.currentTime ?? null;
});

/** Controls of the places, and the thing that is struck. */
export const CHECKED = { control: { place: 0, id: 'drink' }, struck: { place: 0, id: 'fish' }, hard: { place: 1, id: 'water' } };

export async function checkEngine(s: Stage, home: Home, stopped: () => boolean): Promise<EngineReport | null> {
  const recorded = (await frameTimes?.start().catch(() => false)) ?? false;
  try {
    const got = await run(s, home, stopped);
    if (!got) return null;
    const frames = recorded ? framesOf(await frameTimes!.stop()) : framesFromTicks(got.ticks);
    const best = recorded ? await frameTimes!.best().catch(() => 0) : 0;
    const { swipe, press, busyPress, move, preparing: p, ...rest } = got.seen;
    return {
      ...rest, recorded: recorded && frames.length > 0, best,
      swipe: flowOf(frames, ...swipe),
      press: answered(press, 'picture', frames, PRESSES),
      busyPress: answered(busyPress, 'picture', frames, PRESSES),
      move: answered(move, 'view', frames, SWITCHES),
      preparing: { ...p, swipe: flowOf(frames, ...p.swipe), press: answered(p.press, 'picture', frames, PRESSES) },
    };
  } finally {
    if (recorded) void frameTimes!.stop().catch(() => undefined);
    scheduleOnUI(() => {
      'worklet';
      const own = s.own.get();
      if (own.finger) up(s, own.finger.x, own.finger.y, true);
      letGo(s);
      own.answers = null;
      goTo(s, 0);
    });
  }
}

async function run(s: Stage, home: Home, stopped: () => boolean) {
  const { count, w } = s.size.get();
  const ticks: number[] = [];
  const taken = async () => {
    const got = await take(s);
    ticks.push(...got.ticks);
    return got;
  };
  const settle = async (place: number) => {
    scheduleOnUI(goTo, s, place);
    await wait(REST_MS);
    await taken();
  };
  const presses = async (at: { place: number; id: string }, times: number, every: number, busy = false) => {
    await taken();
    const start = performance.now(), end = start + times * every + 200;
    scheduleOnUI(tapOften, s, at.place, at.id, times, every, false);
    // Nearly all of the presses fall into a time in which this thread answers nobody.
    if (busy) while (performance.now() < end - BLOCK_MS) { await wait(30); block(BLOCK_MS); }
    await wait(Math.max(200, end - performance.now()));
    return taken();
  };
  const swipe = async (ms: number): Promise<[number, number]> => {
    const span = await runOnUIAsync((): [number, number] => {
      'worklet';
      const own = s.own.get(), from = performance.now();
      own.finger = { id: 1, x: w / 2, y: 0, mode: 'camera', from: 0, place: 0, control: null, trail: [{ x: w / 2, at: from }] };
      own.held = true;
      swing(s, from, from + ms, w / 2, count);
      return [from, from + ms];
    });
    await wait(ms + 300);
    await taken();
    // The first frame of all may still be the one of rest.
    return [span[0] + 50, span[1]];
  };
  const echoes = async () => {
    const waits: number[] = [];
    for (let i = 0; i < ECHOES; i++) {
      const ms = await home.echo(CHECKED.control.place, CHECKED.control.id);
      if (ms !== null) waits.push(ms);
      await wait(120);
    }
    return waits;
  };

  await settle(0);
  // What is prepared in the background is not the presses' doing: it is over by now.
  const before = productsRun();
  const { press } = await presses(CHECKED.control, PRESSES, 120);
  const products = productsRun() - before;
  if (stopped()) return null;
  const { press: busyPress } = await presses(CHECKED.control, PRESSES, 120, true);
  if (stopped()) return null;

  const clock = await soundClock(s), clockAt = performance.now();
  const { knocks } = await presses(CHECKED.struck, STRIKES, 90, true);
  const later = await soundClock(s), passed = (performance.now() - clockAt) / 1000;
  if (stopped()) return null;

  let last = 0;
  for (let i = 0; i < SWITCHES; i++) {
    last = (last + 1 + (i % (count - 1))) % count;
    scheduleOnUI(goTo, s, last);
    await wait(110);
  }
  await wait(REST_MS);
  const { move } = await taken();
  const landed = s.at.get() === last;
  if (stopped()) return null;

  await settle(CHECKED.hard.place);
  const { sunk } = await presses(CHECKED.hard, HARD_PRESSES, HARD_EVERY_MS);
  if (stopped()) return null;

  await settle(0);
  const swiped = await swipe(SWIPE_MS);
  if (stopped()) return null;

  // The other place is made anew, over and over, while the first is used.
  await settle(0);
  const echoAlone = await echoes();
  forgetLumps();
  let over = false, times = 0;
  const worked: Span[] = [];
  const preparing = (async () => {
    while (!over && !stopped()) {
      const from = performance.now(), whole = await home.rehearse(1, () => over || stopped());
      if (whole) times++;
      // One that was cut short by the end of the test was work until then; one that failed was none.
      if (whole || over) worked.push([from, performance.now()]);
      await wait(20);
    }
  })();
  let busy;
  try {
    const from = performance.now();
    const { press: pressed } = await presses(CHECKED.control, PRESSES, 120);
    const afterPress = performance.now(), echo = await echoes();
    const afterEcho = performance.now(), swiped = await swipe(BUSY_SWIPE_MS);
    busy = { press: pressed, echo, swipe: swiped, spans: { press: [from, afterPress], echo: [afterPress, afterEcho], swipe: [afterEcho, performance.now()] } satisfies Record<string, Span> };
  } finally {
    over = true;
    await preparing.catch(() => undefined);
  }
  if (stopped()) return null;

  const work = { press: covered(busy.spans.press, worked), echo: covered(busy.spans.echo, worked), swipe: covered(busy.spans.swipe, worked) };
  const how = (kind: string) => knocks.filter((k) => k.how === kind).length;
  return {
    ticks,
    seen: {
      swipe: swiped, press, busyPress, products, move, landed,
      hard: { sunk, wanted: HARD_PRESSES },
      knocks: {
        wanted: STRIKES, direct: how('direct'), later: how('later'), silent: STRIKES - how('direct') - how('later'),
        running: clock === null || later === null ? null : later - clock > 0.5 * passed, ms: spread(knocks.map((k) => k.ms)),
      },
      preparing: { times, work, swipe: busy.swipe, press: busy.press, echo: spread(busy.echo), echoAlone: spread(echoAlone), echoes: busy.echo.length },
      lumps: lumpsSeen(),
    },
  };
}
