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
import { covered, during, flowOf, flows, framesFromTicks, framesOf, shownAfter, type Flow, type Frame, type Span } from './frames';
import { frameTimes } from './frameTimes';
import type { Home } from './home';
import { fillsWhileMoving, forgetLumps, forgetTallies, keepDiary, lumpsSeen, picturesDropped, productsRun, takeDiary, type Lump } from './products';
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
const READY_WITHIN_MS = 3000;
/** The two the test compares, whatever is chosen: near and far in one piece, and parted. */
export const DEPTHS_TESTED = [0, 0.08] as const;
/** The swiping right after the page was opened anew. */
const COLD_SWIPE_MS = 3_000;
const COLD_MOST_MS = 10_000;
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
  /** With near and far in one piece, and parted. */
  swipes: { depth: number; flow: Flow }[];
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
  /** While another place is prepared again and again: how often it got to where it could be shown, and for what part of each test it went on. */
  preparing: {
    times: number;
    /** Pictures given up unfinished for a newer one, and the time from a picture worked out to its last image filled. */
    dropped: number; filling: Spread;
    /** Strips of images filled while the camera moved. */
    fills: number;
    work: { press: number; echo: number };
    swipes: { depth: number; flow: Flow; /** Finished while it was swiped. */ times: number; work: number; /** What went on during the longest stop, if it was one to be seen. */ stop: { name: string; ms: number }[] }[];
    press: Answered; echo: Spread; echoAlone: Spread; echoes: number;
  };
  /** What held a thread in one go while a place was prepared. */
  lumps: ReadonlyMap<string, Lump>;
  /** The page opened anew and swiped as soon as it was uncovered. */
  cold?: Cold;
}
/** `wait`: from opening the page to its places uncovered; `lacking`: how many had no picture even then. `blank`: how long a place without a picture was in front after that. */
export interface Cold { flow: Flow; wait: number; lacking: number; blank: number }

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
    swipes: r.swipes.map(({ flow }) => flows(flow)),
    press: sure(quick(r.press)),
    busy: sure(quick(r.busyPress)),
    hard: r.hard.sunk === r.hard.wanted,
    products: r.press.done > 0 && r.products === 0,
    move: sure(quick(r.move)),
    landed: r.landed,
    // Handed over is not heard: a sound that did not go out is a failure, one that did still wants an ear.
    knocks: k.direct !== k.wanted || k.running === false ? false : null,
    // Work that never gets to its end is none, however little it disturbs.
    prepareWork: working(p.work.press) && working(p.work.echo) && p.swipes.every((s) => working(s.work) && s.times > 0),
    prepareSwipes: p.swipes.map((s) => (s.times > 0 ? under(s.work, flows(s.flow)) : flows(s.flow) === false ? false : null)),
    preparePress: under(p.work.press, sure(quick(p.press))),
    prepareEcho: under(p.work.echo, p.echoes === ECHOES && p.echoAlone.count === ECHOES && p.echo.p95 - p.echoAlone.median <= MOST_WAIT_MS),
    cold: r.cold ? flows(r.cold.flow) : null,
    coldReady: r.cold ? r.cold.wait <= READY_WITHIN_MS && !r.cold.lacking : null,
    coldBlank: r.cold ? r.cold.blank === 0 && !r.cold.lacking : null,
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

/** Puts a finger on the world, wherever it is, and swings it. Returns when that began. */
function startSwing(s: Stage, ms: number): number {
  'worklet';
  const own = s.own.get(), from = performance.now(), { w, count } = s.size.get();
  own.finger = { id: 1, x: w / 2, y: 0, mode: 'camera', from: own.cam.x, place: 0, control: null, trail: [{ x: w / 2, at: from }] };
  own.held = true;
  swing(s, from, from + ms, w / 2, count);
  return from;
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

export async function checkEngine(s: Stage, home: Home, setDepth: (depth: number) => void, stopped: () => boolean): Promise<EngineReport | null> {
  const recorded = (await frameTimes?.start().catch(() => false)) ?? false;
  try {
    const got = await run(s, home, setDepth, stopped);
    if (!got) return null;
    const frames = recorded ? framesOf(await frameTimes!.stop()) : framesFromTicks(got.ticks);
    const best = recorded ? await frameTimes!.best().catch(() => 0) : 0;
    const { swipes, press, busyPress, move, preparing: { skew, ...p }, ...rest } = got.seen;
    return {
      ...rest, recorded: recorded && frames.length > 0, best,
      swipes: swipes.map(({ depth, span }) => ({ depth, flow: flowOf(frames, ...span) })),
      press: answered(press, 'picture', frames, PRESSES),
      busyPress: answered(busyPress, 'picture', frames, PRESSES),
      move: answered(move, 'view', frames, SWITCHES),
      preparing: { ...p, swipes: p.swipes.map(({ span, diary, ...more }) => {
        const flow = flowOf(frames, ...span);
        return { ...more, flow, stop: flow.long ? during(flow.stop, diary, skew) : [] };
      }), press: answered(p.press, 'picture', frames, PRESSES) },
    };
  } finally {
    void frameTimes?.stop().catch(() => undefined);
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

async function run(s: Stage, home: Home, setDepth: (depth: number) => void, stopped: () => boolean) {
  const { count } = s.size.get();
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
      const from = startSwing(s, ms);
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

  forgetTallies();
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

  /** Near and far parted so much, with everything that needs filled. */
  const depthOf = async (depth: number) => {
    setDepth(depth);
    await wait(150);
    await Promise.all(home.places.map((p) => p.untilFilled()));
    await settle(0);
  };
  const swipes: { depth: number; span: Span }[] = [];
  for (const depth of DEPTHS_TESTED) {
    await depthOf(depth);
    swipes.push({ depth, span: await swipe(SWIPE_MS) });
    if (stopped()) return null;
  }

  await settle(0);
  const echoAlone = await echoes();
  forgetLumps();
  // Two clocks may start at different times: read one between two readings of the other.
  const asked = performance.now(), there = await runOnUIAsync(() => {
    'worklet';
    return performance.now();
  });
  const skew = there - (asked + performance.now()) / 2, dropped = picturesDropped();
  /** When the other place was being made, over and over, and when it got to where it could be shown. */
  const worked: Span[] = [], done: number[] = [], filled: number[] = [];
  /** Does something while the other place is made anew. */
  const loaded = async <T,>(what: () => Promise<T>): Promise<T> => {
    let over = false;
    const preparing = (async () => {
      while (!over && !stopped()) {
        const from = performance.now(), ms = await home.rehearse(1, () => over || stopped());
        if (ms !== null) {
          done.push(performance.now());
          filled.push(ms);
        }
        // One that was cut short by the end of the test was work until then; one that failed was none.
        if (ms !== null || over) worked.push([from, performance.now()]);
        await wait(20);
      }
    })();
    try {
      return await what();
    } finally {
      over = true;
      await preparing.catch(() => undefined);
    }
  };
  const underLoad = await loaded(async () => {
    const from = performance.now(), { press: pressed } = await presses(CHECKED.control, PRESSES, 120);
    const between = performance.now(), echo = await echoes();
    return { press: pressed, echo, spans: { press: [from, between], echo: [between, performance.now()] } satisfies Record<string, Span> };
  });
  if (stopped()) return null;
  const loadedSwipes: { depth: number; span: Span; diary: ReturnType<typeof takeDiary>; on: Span }[] = [];
  // The one that is there already comes first.
  for (const depth of [...DEPTHS_TESTED].reverse()) {
    await depthOf(depth);
    loadedSwipes.unshift(await loaded(async () => {
      keepDiary();
      const from = performance.now(), span = await swipe(BUSY_SWIPE_MS);
      return { depth, span, diary: takeDiary(), on: [from, performance.now()] as Span };
    }));
    if (stopped()) return null;
  }

  const fills = fillsWhileMoving();
  const work = { press: covered(underLoad.spans.press, worked), echo: covered(underLoad.spans.echo, worked) };
  const how = (kind: string) => knocks.filter((k) => k.how === kind).length;
  return {
    ticks,
    seen: {
      swipes, press, busyPress, products, move, landed,
      hard: { sunk, wanted: HARD_PRESSES },
      knocks: {
        wanted: STRIKES, direct: how('direct'), later: how('later'), silent: STRIKES - how('direct') - how('later'),
        running: clock === null || later === null ? null : later - clock > 0.5 * passed, ms: spread(knocks.map((k) => k.ms)),
      },
      preparing: {
        times: done.length, dropped: picturesDropped() - dropped, filling: spread(filled), fills, skew, work,
        swipes: loadedSwipes.map(({ on, ...more }) => ({ ...more, times: done.filter((at) => at >= on[0] && at <= on[1]).length, work: covered(on, worked) })),
        press: underLoad.press, echo: spread(underLoad.echo), echoAlone: spread(echoAlone), echoes: underLoad.echo.length,
      },
      lumps: lumpsSeen(),
    },
  };
}

/** Waits for the places to be uncovered, and swipes from that very frame on. */
function swingWhenThere(s: Stage, ms: number, until: number) {
  'worklet';
  if (!s.own.get().shut) startSwing(s, ms);
  else if (performance.now() < until) requestAnimationFrame(() => swingWhenThere(s, ms, until));
}

/** The page has just been opened: swipes away as soon as it can be swiped. */
export async function checkCold(s: Stage, home: Home, stopped: () => boolean): Promise<Cold | null> {
  const recorded = (await frameTimes?.start().catch(() => false)) ?? false;
  try {
    await take(s);
    await runOnUIAsync(() => {
      'worklet';
      swingWhenThere(s, COLD_SWIPE_MS, performance.now() + COLD_MOST_MS);
    });
    const seen = () => runOnUIAsync(() => {
      'worklet';
      const own = s.own.get();
      return { from: own.litAt, lacking: own.lacking, blank: own.answers?.blank ?? 0 };
    });
    let now = await seen();
    for (let i = 0; i < COLD_MOST_MS / 100 && !now.from && !stopped(); i++) { await wait(100); now = await seen(); }
    if (!now.from || stopped()) return null;
    await wait(COLD_SWIPE_MS + 300);
    now = await seen();
    const { ticks } = await take(s);
    const frames = recorded ? framesOf(await frameTimes!.stop()) : framesFromTicks(ticks), { from } = now;
    if (stopped()) return null;
    return { flow: flowOf(frames, from + 50, from + COLD_SWIPE_MS), wait: home.opened ?? Infinity, lacking: now.lacking, blank: now.blank };
  } finally {
    void frameTimes?.stop().catch(() => undefined);
    scheduleOnUI(() => {
      'worklet';
      const own = s.own.get();
      if (own.finger) up(s, own.finger.x, own.finger.y, true);
      own.answers = null;
      goTo(s, 0);
    });
  }
}
