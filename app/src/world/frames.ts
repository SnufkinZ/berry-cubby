/**
 * What the frames say (docs/ui/design_world_engine.md §7.1): how many the display could have
 * shown, how many it did, and which of them was the first with the answer to a touch. Pure.
 */
import type { Answer } from './stage';

/** One frame of the window. Milliseconds on the clock of `performance.now()`. */
export interface Frame {
  /** The display's tick it was meant for, and the one it was begun with. */
  meant: number;
  begun: number;
  /** From `meant` until it was handed to the display. */
  took: number;
  /** What the system gave it; 0 when unknown. */
  allowed: number;
  /** Frames a second the system let the app draw then; 0 when unknown. */
  rate: number;
  /** Frames missing from the record right before it. */
  lost: number;
}
export const FRAME_NUMBERS = 6;
export function framesOf(numbers: readonly number[]): Frame[] {
  const frames: Frame[] = [];
  for (let i = 0; i + FRAME_NUMBERS <= numbers.length; i += FRAME_NUMBERS) {
    const [meant, begun, took, allowed, rate, lost] = numbers.slice(i, i + FRAME_NUMBERS);
    frames.push({ meant, begun, took, allowed, rate, lost });
  }
  return frames;
}

export type Span = readonly [from: number, to: number];

/** A frame longer than this is a stop, whatever the display's rate (§7.3). */
export const LONG_FRAME_MS = 34;

export interface Flow {
  /** Frames shown, and how many a second that was. */
  shown: number;
  fps: number;
  /** The lowest and highest rate the system allowed meanwhile; null when nobody could say. */
  rate: { low: number; high: number } | null;
  /** Ticks of the display that passed without a new frame, and frames that were ready too late for theirs. */
  missed: number;
  late: number;
  /** Gaps over `LONG_FRAME_MS`, and the longest one. */
  long: number;
  longest: number;
  /** The longest one, from tick to tick. */
  stop: Span;
}

/** While something moved the whole time, from `from` to `to`. */
export function flowOf(all: readonly Frame[], from: number, to: number): Flow {
  const frames = all.filter((f) => f.begun >= from && f.begun <= to);
  const rates = frames.map((f) => f.rate).filter((r) => r > 0);
  let missed = 0, late = 0, long = 0, longest = 0, stop: Span = [from, from];
  // What came before the first and after the last is a gap too: the picture stood still.
  const ends = [...frames.map((f) => f.begun), to];
  let last = from;
  ends.forEach((at, i) => {
    const gap = at - last, frame = frames[Math.min(i, frames.length - 1)];
    if (gap > longest) stop = [last, at];
    last = at;
    if (frame?.rate) missed += Math.max(0, Math.round((gap * frame.rate) / 1000) - 1 - frame.lost);
    if (gap > LONG_FRAME_MS) long++;
    longest = Math.max(longest, gap);
  });
  for (const f of frames) if (f.allowed && f.took > f.allowed) late++;
  return {
    shown: frames.length, fps: to > from ? (frames.length * 1000) / (to - from) : 0,
    rate: rates.length ? { low: Math.min(...rates), high: Math.max(...rates) } : null,
    missed, late, long, longest, stop,
  };
}
/** §7.3: no stop, and fewer than one in a hundred of the ticks without its frame. Null when the display's rate is unknown. */
export function flows(f: Flow): boolean | null {
  if (!f.rate) return null;
  return f.shown > 0 && f.long === 0 && f.missed + f.late < 0.01 * (f.shown + f.missed);
}

/** How long after an answer was drawn a frame may still be the one that shows it. */
const SHOWN_WITHIN_MS = 100;
/** Without a rate of its own a frame is counted as one of these. */
const USUAL_RATE = 60;
/** More than this many ticks to draw one frame is late, whatever the system allows. */
const MOST_ALLOWED_TICKS = 2;

/**
 * From a touch to the display, as far as the record tells. It is worked out, not seen: the record
 * says when each frame of the window was ready, not what was in it. A moved view is taken to be in
 * the frame that was being made; a drawn picture in the next one that begins. A frame that is ready
 * in the time it was given is shown at its own tick, any other as many ticks later as it was late.
 * Null when there is no such frame.
 */
export function shownAfter({ at, drawn }: Answer, by: 'view' | 'picture', frames: readonly Frame[]): { frames: number; ms: number } | null {
  const ready = (f: Frame) => f.meant + f.took;
  const frame = by === 'picture' ? frames.find((f) => f.begun > drawn) : frames.findLast((f) => f.begun <= drawn && ready(f) >= drawn);
  if (!frame || ready(frame) <= at || Math.abs(frame.begun - drawn) > SHOWN_WITHIN_MS) return null;
  const tick = 1000 / (frame.rate || USUAL_RATE);
  const allowed = Math.min(frame.allowed || tick, MOST_ALLOWED_TICKS * tick);
  const wait = frame.meant - at + Math.max(0, frame.took - allowed);
  // A tick is never quite even, so a hair over is not one more.
  return { frames: Math.max(1, Math.ceil(wait / tick - 0.05)), ms: ready(frame) - at };
}

/** The frames as a thread of our own saw them begin: each is taken to last until the next. An estimate, without a rate. */
export const framesFromTicks = (ticks: readonly number[]): Frame[] =>
  ticks.map((at, i) => ({ meant: at, begun: at, took: (ticks[i + 1] ?? at + 1000 / USUAL_RATE) - at, allowed: 0, rate: 0, lost: 0 }));

/** The part of a span during which the work of `spans` went on, from 0 to 1. The spans do not overlap. */
export function covered([from, to]: Span, spans: readonly Span[]): number {
  if (to <= from) return 0;
  return spans.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0) / (to - from);
}

/** What went on during a span, by name, the longest first; `skew` takes the times of the other thread to this one's clock. */
export function during([from, to]: Span, work: readonly { name: string; from: number; to: number; ours: boolean }[], skew: number): { name: string; ms: number }[] {
  const sums = new Map<string, number>();
  for (const w of work) {
    const move = w.ours ? skew : 0, ms = Math.min(to, w.to + move) - Math.max(from, w.from + move);
    if (ms > 0) sums.set(w.name, (sums.get(w.name) ?? 0) + ms);
  }
  return [...sums].map(([name, ms]) => ({ name, ms })).sort((a, b) => b.ms - a.ms);
}
