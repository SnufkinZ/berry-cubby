/**
 * Measures her home as it is, with the user's own rooms (docs/ui/design_world_engine.md §7.1, §7.3).
 * It touches the world through the same functions as a finger, on the UI thread, and lifts every
 * press as a cancelled touch, so nothing in a room is set off. When an answer was shown is worked
 * out from the system's own record of the frames where there is one. An answer that is missing
 * counts as a failure, and a part whose conditions were not there says nothing.
 */
import { runOnUIAsync, scheduleOnUI } from 'react-native-worklets';

import { spread, type Spread } from '../render/speed';
import { covered, during, flowOf, flows, framesFromTicks, framesOf, shownAfter, type Flow, type Frame, type Span } from './frames';
import { frameTimes } from './frameTimes';
import type { Home, Readiness } from './home';
import type { Control } from './place';
import { keepDiary, takeDiary, type Worked } from './products';
import { down, drag, goTo, HER_WIDE, letGo, noAnswers, up, whereSheIs, type Answer, type Answers, type Stage } from './stage';

const SWIPE_MS = 8_000, BUSY_SWIPE_MS = 5_000, OPENED_SWIPE_MS = 3_000;
/** Presses in each room, and how far apart. */
const PRESSES = 8, PRESS_EVERY_MS = 120;
const SWITCHES = 16, SWITCH_EVERY_MS = 110;
/** How long the JS thread is kept busy while the world is touched. */
const BLOCK_MS = 500;
/** The camera at rest, whatever it did before. */
const REST_MS = 1_200;
const OPEN_MOST_MS = 12_000;
/** What §7.3 asks for. */
const MOST_FRAMES = 2, OPEN_WITHIN_MS = 3_000;
/** So much of a part has to pass while a room is really being prepared. */
const ENOUGH_WORK = 0.8;
// A worklet takes what it uses with it when it is defined, so this stands above them.
const TEST_FINGER = 1;
/** A pause between two rehearsals. */
const BREATH_MS = 20;

/** Answers: how many there were, and how long they took to reach the display. */
export interface Answered { frames: Spread; ms: Spread; done: number; wanted: number }
/** While the camera moved. `blank`: for how long a room without a picture was in view, in ms. `stop`: what went on during the longest stop, if there was one to be seen. */
export interface Swiped { flow: Flow; blank: number; stop: { name: string; ms: number }[] }
export interface Moving {
  /** The system's own record of the frames was there; without it the times are the engine's own and prove nothing. */
  recorded: boolean;
  /** The highest rate of the screen; 0 when unknown. */
  best: number;
  swipe: Swiped;
  press: Answered;
  /** The same with the JS thread busy. */
  busyPress: Answered;
  move: Answered;
  /** After the quick switches the camera is where the last one sent it. */
  landed: boolean;
  /** While other rooms are prepared over and over: how often one was ready, and for what part of the time that went on. */
  prepared: Swiped & { times: number; work: number; press: Answered; pressWork: number };
}
/** Her home opened anew, and swiped from the first frame it could be. `wait`: behind the cover; `lacking`: rooms that were still being made then. */
export interface Opened extends Swiped { recorded: boolean; wait: number; lacking: number; places: readonly Readiness[] }
/** What the user did by themselves while it was recorded. */
export interface Used { recorded: boolean; press: Answered; move: Answered; blank: number; frames: { shown: number; late: number } }

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Keeps this thread from doing anything else. */
function block(ms: number) {
  for (const until = performance.now() + ms; performance.now() < until;);
}

export function answered(answers: readonly Answer[], by: 'view' | 'picture', frames: readonly Frame[], wanted: number): Answered {
  const seen = answers.flatMap((a) => shownAfter(a, by, frames) ?? []);
  return { frames: spread(seen.map((s) => s.frames)), ms: spread(seen.map((s) => s.ms)), done: seen.length, wanted };
}
const quick = (a: Answered) => a.wanted > 0 && a.done >= a.wanted && a.frames.p95 <= MOST_FRAMES;

/** Null when this phone could not say, or the part was not tested. */
export type Verdict = boolean | null;
/** What §7.3 says to each line. A room without a picture in view is a failure on any phone. */
export function verdicts({ recorded, swipe, press, busyPress, move, landed, prepared: p }: Moving) {
  const sure = (a: Answered): Verdict => (recorded && a.wanted ? quick(a) : null);
  // What passes while nothing was prepared has not passed that part; what fails has failed all the same.
  const under = (part: number, ok: Verdict): Verdict => (ok && !(p.times > 0 && part >= ENOUGH_WORK) ? null : ok);
  return {
    swipe: smooth(swipe), press: sure(press), busyPress: sure(busyPress), move: sure(move), landed,
    preparedSwipe: under(p.work, smooth(p)), preparedPress: under(p.pressWork, sure(p.press)),
  };
}
export const smooth = ({ flow, blank }: Pick<Swiped, 'flow' | 'blank'>): Verdict => (blank > 0 ? false : flows(flow));
export const openedWell = (o: Opened): Verdict => o.wait <= OPEN_WITHIN_MS;

/** What of a room can be pressed for the test: the largest control of ours that is all in view and that she does not stand on. */
export function toPress(controls: readonly Control[] | undefined, B: number, inset: number, view: { top: number; bottom: number }, her: { x: number; y: number } | null): { id: string; x: number; y: number } | null {
  const size = HER_WIDE * B;
  const at = (c: Control) => ({ id: c.id, x: (c.x + c.w / 2) * B + inset, y: (c.y + c.h / 2) * B, area: c.w * c.h });
  const [best] = (controls ?? []).filter((c) => c.ours && c.y * B >= view.top && (c.y + c.h) * B <= view.bottom).map(at)
    .filter((p) => !her || p.x < her.x || p.x > her.x + size || p.y < her.y || p.y > her.y + size).sort((a, b) => b.area - a.area);
  return best ? { id: best.id, x: best.x, y: best.y } : null;
}

/** Presses a point `times` times, on the UI thread's own clock. Lifted as a cancelled touch, so nothing in the room is set off. */
function pressOften(s: Stage, x: number, y: number, times: number, every: number) {
  'worklet';
  for (let i = 0; i < times; i++) {
    setTimeout(() => down(s, 1, x, y), i * every);
    setTimeout(() => up(s, x, y, true), i * every + every * 0.75);
  }
}
/** To the far end and back, always at the same speed, so that every frame has something new to show. */
function swing(s: Stage, from: number, until: number, start: number, x: number) {
  'worklet';
  const now = performance.now(), { w, count, rtl } = s.size.get();
  // The user took it over, or it was ended.
  if (s.own.get().finger?.id !== TEST_FINGER) return;
  if (now >= until) {
    up(s, x, 0, true);
    return;
  }
  const far = count - 1, turn = (start + (now - from) / 800) % (2 * far), place = turn < far ? turn : 2 * far - turn;
  drag(s, x - (rtl ? -1 : 1) * (place - start) * w);
  requestAnimationFrame(() => swing(s, from, until, start, x));
}
/** Puts a finger on the world, wherever it is, and swings it. Returns when that began. */
function startSwing(s: Stage, ms: number): number {
  'worklet';
  const own = s.own.get(), from = performance.now(), x = s.size.get().w / 2;
  own.finger = { id: TEST_FINGER, x, y: 0, mode: 'camera', from: own.cam.x, goal: s.goal.get(), place: 0, control: null, trail: [{ x, at: from }] };
  own.held = true;
  swing(s, from, from + ms, own.cam.x, x);
  return from;
}
/** Waits for the places to be uncovered, and swipes from that very frame on. */
function swingWhenThere(s: Stage, ms: number, until: number) {
  'worklet';
  if (!s.own.get().shut) startSwing(s, ms);
  else if (performance.now() < until) requestAnimationFrame(() => swingWhenThere(s, ms, until));
}

/** Hands over what was counted and starts anew; `on` false ends it. */
const take = (s: Stage, on = true): Promise<Answers> => runOnUIAsync((goesOn: boolean) => {
  'worklet';
  const own = s.own.get(), got = own.answers;
  own.answers = goesOn ? noAnswers() : null;
  own.asked = null;
  return got ?? noAnswers();
}, on);
const startFrames = async () => (await frameTimes?.start().catch(() => false)) ?? false;
const framesNow = async (recorded: boolean, ticks: readonly number[]) => (recorded ? framesOf(await frameTimes!.stop()) : framesFromTicks(ticks));
/** Whatever went wrong, nothing is held, counted or recorded any more. */
function end(s: Stage, place?: number) {
  void frameTimes?.stop().catch(() => undefined);
  takeDiary();
  scheduleOnUI(() => {
    'worklet';
    const own = s.own.get();
    if (own.finger) up(s, own.finger.x, own.finger.y, true);
    letGo(s);
    own.answers = null;
    if (place !== undefined) goTo(s, place);
  });
}
function swiped(frames: readonly Frame[], { span, blank, diary, skew }: Swing): Swiped {
  const flow = flowOf(frames, ...span);
  return { flow, blank, stop: flow.long ? during(flow.stop, diary, skew) : [] };
}
/** What takes a time of the other thread to this one's clock: two clocks may start at different times, so one is read between two readings of the other. */
async function skewOf(): Promise<number> {
  const asked = performance.now(), there = await runOnUIAsync(() => {
    'worklet';
    return performance.now();
  });
  return there - (asked + performance.now()) / 2;
}
/** What the app takes of the phone's memory, in MB; null where nobody can say. */
export const memoryNow = async (): Promise<number | null> => (await frameTimes?.memory?.().catch(() => null)) ?? null;

/** `places`: how many of the row may be gone to and stopped at. */
export async function checkMoving(s: Stage, home: Home, view: { top: number; bottom: number }, places: number, stopped: () => boolean): Promise<Moving | null> {
  const recorded = await startFrames();
  try {
    const got = await run(s, home, view, places, stopped);
    if (!got) return null;
    const best = recorded ? await frameTimes!.best().catch(() => 0) : 0;
    const frames = await framesNow(recorded, got.ticks), { prepared: p } = got;
    return {
      recorded: recorded && frames.length > 0, best, landed: got.landed, swipe: swiped(frames, got.swing),
      press: answered(got.press.answers, 'picture', frames, got.press.wanted),
      busyPress: answered(got.busyPress.answers, 'picture', frames, got.busyPress.wanted),
      move: answered(got.move, 'view', frames, places > 1 ? SWITCHES : 0),
      prepared: { ...swiped(frames, p.swing), times: p.times, work: p.work, pressWork: p.pressWork, press: answered(p.press.answers, 'picture', frames, p.press.wanted) },
    };
  } finally {
    end(s, 0);
  }
}

interface Swing { span: Span; blank: number; diary: Worked[]; skew: number }
interface Pressed { answers: Answer[]; wanted: number }

async function run(s: Stage, home: Home, view: { top: number; bottom: number }, places: number, stopped: () => boolean) {
  const ticks: number[] = [], skew = await skewOf();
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
  const pressHere = async (place: number, busy = false): Promise<Pressed> => {
    const { B } = s.size.get(), her = whereSheIs(s), hosted = s.hosted.get()[place];
    const at = hosted ? null : toPress(s.controls.get()[place], B, s.insets.get()[place] ?? 0, view, her.o ? her : null);
    if (!at) return { answers: [], wanted: 0 };
    const last = performance.now() + PRESSES * PRESS_EVERY_MS + 200, y = at.y - s.scrolls[place].get();
    scheduleOnUI(pressOften, s, at.x, y, PRESSES, PRESS_EVERY_MS);
    // Nearly all of the presses fall into a time in which this thread answers nobody.
    if (busy) while (performance.now() < last - BLOCK_MS) { await wait(30); block(BLOCK_MS); }
    await wait(Math.max(200, last - performance.now()));
    return { answers: (await taken()).press, wanted: PRESSES };
  };
  const both = (a: Pressed, b: Pressed): Pressed => ({ answers: [...a.answers, ...b.answers], wanted: a.wanted + b.wanted });
  const swipe = async (ms: number): Promise<Swing> => {
    await taken();
    keepDiary();
    const from = await runOnUIAsync(startSwing, s, ms);
    await wait(ms + 300);
    // The first frame of all may still be the one of rest.
    return { span: [from + 50, from + ms], blank: (await taken()).blank, diary: takeDiary(), skew };
  };

  let press: Pressed = { answers: [], wanted: 0 }, busyPress = press;
  for (let i = 0; i < home.places.length; i++) {
    await settle(i);
    press = both(press, await pressHere(i));
    busyPress = both(busyPress, await pressHere(i, true));
    if (stopped()) return null;
  }

  let last = home.places.length - 1;
  for (let i = 0; places > 1 && i < SWITCHES; i++) {
    last = (last + 1 + (i % (places - 1))) % places;
    scheduleOnUI(goTo, s, last);
    await wait(SWITCH_EVERY_MS);
  }
  await wait(REST_MS);
  const { move } = await taken(), landed = s.at.get() === last;
  if (stopped()) return null;

  await settle(0);
  const swung = await swipe(SWIPE_MS);
  if (stopped()) return null;

  await settle(0);
  const worked: Span[] = [];
  let over = false, times = 0;
  const preparing = (async () => {
    // The rooms beside the one in front, in turn.
    for (let i = 1; !over && !stopped() && home.places.length > 1; i++) {
      const from = performance.now(), done = await home.rehearse(1 + (i % (home.places.length - 1)), () => over || stopped());
      if (done) times++;
      // One that was cut short by the end of the test was work until then; one that failed was none.
      if (done || over) worked.push([from, performance.now()]);
      await wait(BREATH_MS);
    }
  })();
  let under: Pressed, swing: Swing, pressSpan: Span, swingSpan: Span;
  try {
    const from = performance.now();
    under = await pressHere(0);
    pressSpan = [from, performance.now()];
    swing = await swipe(BUSY_SWIPE_MS);
    swingSpan = [pressSpan[1], performance.now()];
  } finally {
    over = true;
    await preparing.catch(() => undefined);
  }
  if (stopped()) return null;
  return { ticks, press, busyPress, move, landed, swing: swung,
    prepared: { swing, times, press: under, pressWork: covered(pressSpan, worked), work: covered(swingSpan, worked) } };
}

/** Her home has just been opened: swipes away as soon as it can be swiped. `recorded`: the record of the frames has begun. */
export async function checkOpened(s: Stage, home: Home, stopped: () => boolean): Promise<Opened | null> {
  const recorded = await startFrames();
  try {
    const skew = await skewOf();
    await take(s);
    keepDiary();
    await runOnUIAsync((ms: number, most: number) => {
      'worklet';
      swingWhenThere(s, ms, performance.now() + most);
    }, OPENED_SWIPE_MS, OPEN_MOST_MS);
    const seen = () => runOnUIAsync(() => {
      'worklet';
      const own = s.own.get();
      return { from: own.litAt, lacking: own.lacking };
    });
    let now = await seen();
    for (const until = performance.now() + OPEN_MOST_MS; !now.from && !stopped() && performance.now() < until; now = await seen()) await wait(100);
    if (!now.from || stopped()) return null;
    await wait(OPENED_SWIPE_MS + 300);
    const { ticks, blank } = await take(s), frames = await framesNow(recorded, ticks), { from, lacking } = now;
    if (stopped()) return null;
    return { ...swiped(frames, { span: [from + 50, from + OPENED_SWIPE_MS], blank, diary: takeDiary(), skew }), recorded: recorded && frames.length > 0, wait: home.opened ?? Infinity, lacking, places: [...home.readiness] };
  } finally {
    end(s, 0);
  }
}

/** Counts while the user uses the app as usual. Returns how to end that. */
export async function recordUse(s: Stage): Promise<() => Promise<Used>> {
  const recorded = await startFrames();
  await take(s);
  return async () => {
    const { press, move, blank, ticks } = await take(s, false), frames = await framesNow(recorded, ticks);
    return {
      recorded: recorded && frames.length > 0, blank, press: answered(press, 'picture', frames, press.length), move: answered(move, 'view', frames, move.length),
      frames: { shown: frames.length, late: frames.filter((f) => f.allowed && f.took > f.allowed).length },
    };
  };
}
