/**
 * The player (docs/design_music.md §5.1): official samples on the Web Audio
 * API, notes scheduled ahead on the audio clock, and the limiter planned
 * from the score and run as automation on one master gain.
 */
import type { AudioBuffer, AudioBufferSourceNode, AudioContext, GainNode } from 'react-native-audio-api';
import type { Score, ScoreEvent } from './abc';
import { num } from './fraction';
import { DRUMS, type InstrumentName } from './instruments';
import { noteDb, planLimiter } from './loudness';
import { SAMPLE_MANIFEST } from './generated/samples';

/** How far ahead notes are scheduled, and how often. */
const AHEAD_S = 1.2;
const TICK_MS = 250;
/** How long a note takes to fade after its end. */
const RELEASE_S: Record<InstrumentName, number> = { piano: 0.25, guitar: 0.3, violin: 0.2, tongue: 0.6, drums: 0 };
/** The furthest a sample is shifted, in semitones. */
export const MAX_SHIFT = 3;
const FADE_S = 0.15;

interface Sample {
  key: string;
  gain: number;
  peak: number;
  rate: number;
}

const dbToGain = (db: number) => 10 ** (db / 20);

/** The sample a note plays: the nearest pitch, or a drum's layer by loudness. */
export function sampleFor(instrument: InstrumentName, e: ScoreEvent, db: number): Sample | null {
  if (instrument === 'drums') {
    const layers = SAMPLE_MANIFEST.drums.notes[String(e.midi) as keyof typeof SAMPLE_MANIFEST.drums.notes];
    if (!layers) return null;
    const layer = db <= -9 ? 'soft' : db >= 4 ? 'hard' : 'mid';
    return { key: `drums/${e.midi}-${layer}`, gain: layers[layer].gain, peak: layers[layer].peak, rate: 1 };
  }
  const notes = SAMPLE_MANIFEST[instrument].notes as Record<string, { gain: number; peak: number }>;
  let best: number | null = null;
  for (const k of Object.keys(notes)) {
    const m = Number(k);
    if (best === null || Math.abs(m - e.midi) < Math.abs(best - e.midi)) best = m;
  }
  if (best === null || Math.abs(best - e.midi) > MAX_SHIFT) return null;
  const s = notes[String(best)];
  return { key: `${instrument}/${best}`, gain: s.gain, peak: s.peak, rate: 2 ** ((e.midi - best) / 12) };
}

/** The sample files a score needs. */
export function samplesNeeded(score: Score): string[] {
  const keys = new Set<string>();
  for (const e of score.events) {
    const instrument = score.voices[e.voice]?.instrument as InstrumentName;
    const s = instrument && sampleFor(instrument, e, noteDb(score, e));
    if (s) keys.add(s.key);
  }
  return [...keys];
}

/** A note's peak as the player sounds it, for the limiter and the loudness table. */
export const notePeak = (score: Score) => (e: ScoreEvent) => {
  const instrument = score.voices[e.voice]?.instrument as InstrumentName;
  const s = instrument && sampleFor(instrument, e, noteDb(score, e));
  return s ? s.peak : 0;
};

export interface Playing {
  /** Seconds since the start of this pass. */
  position(): number;
  stop(): void;
}

/**
 * Plays a score on a context whose buffers are loaded. `onEnd` runs when the
 * last note has sounded, unless it loops.
 */
export function playScore(ctx: AudioContext, buffers: Map<string, AudioBuffer>, score: Score, loop: boolean, onEnd: () => void, from = 0): Playing {
  const master: GainNode = ctx.createGain();
  master.connect(ctx.destination);
  const spw = score.secondsPerWhole;
  const length = num(score.length) * spw;
  const events = [...score.events].sort((a, b) => num(a.at) - num(b.at));
  const plan = planLimiter(score, notePeak(score));
  const live = new Set<AudioBufferSourceNode>();
  // A pass starts at t0 on the audio clock; a seek starts it in the past.
  const offset = Math.max(0, Math.min(from, length));
  let t0 = ctx.currentTime + 0.1 - offset;
  let next = events.findIndex((e) => num(e.at) * spw >= offset);
  if (next < 0) next = events.length;
  let stopped = false;

  /** The limiter's planned gain at a time into the pass. */
  const gainAt = (t: number) => {
    let i = 0;
    while (i + 1 < plan.length && plan[i + 1].t <= t) i++;
    const a = plan[i], b = plan[i + 1];
    if (!a) return 1;
    if (!b || b.t === a.t) return a.gain;
    return a.gain + (b.gain - a.gain) * Math.min(1, (t - a.t) / (b.t - a.t));
  };
  const automate = (start: number, skip: number) => {
    master.gain.setValueAtTime(gainAt(skip), start + skip);
    for (const p of plan) if (p.t > skip) master.gain.linearRampToValueAtTime(p.gain, start + p.t);
  };
  automate(t0, offset);

  /** Sounds one note; `into` seconds of it have passed, after a seek or a resume. */
  const sound = (e: ScoreEvent, into = 0) => {
    const instrument = score.voices[e.voice]?.instrument as InstrumentName;
    const db = noteDb(score, e);
    const s = sampleFor(instrument, e, db);
    const buffer = s && buffers.get(s.key);
    if (!s || !buffer) return;
    const start = t0 + num(e.at) * spw;
    const end = start + num(e.dur) * spw;
    const when = start + into;
    const loopSpan = instrument === 'violin' ? SAMPLE_MANIFEST.violin.loop : undefined;
    const loops = !!loopSpan && (end - start) * s.rate > loopSpan[1];
    // A hit, or a sample already sounded out, has nothing left to carry on.
    if (into > 0 && (instrument === 'drums' || (!loops && into * s.rate >= buffer.duration))) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = s.rate;
    const gain = ctx.createGain();
    const level = dbToGain(s.gain + db);
    gain.gain.setValueAtTime(level, when);
    src.connect(gain);
    gain.connect(master);
    if (loops && loopSpan) {
      src.loop = true;
      src.loopStart = loopSpan[0];
      src.loopEnd = loopSpan[1];
    }
    // A source starts before its stop is set: the web wrapper refuses the other order.
    src.start(when, into * s.rate);
    if (instrument !== 'drums') {
      const release = RELEASE_S[instrument];
      gain.gain.setValueAtTime(level, end);
      gain.gain.linearRampToValueAtTime(0, end + release);
      src.stop(end + release + 0.02);
    }
    live.add(src);
    src.onended = () => {
      live.delete(src);
      src.disconnect();
      gain.disconnect();
    };
  };
  // Notes that began before the start point and still sound carry on from inside.
  if (offset > 0)
    for (const e of events) {
      const at = num(e.at) * spw;
      if (at < offset && at + num(e.dur) * spw > offset) sound(e, offset - at);
    }

  const schedule = () => {
    if (stopped) return;
    const horizon = ctx.currentTime + AHEAD_S;
    while (next < events.length && t0 + num(events[next].at) * spw < horizon) sound(events[next++]);
    if (next >= events.length && ctx.currentTime > t0 + length) {
      if (loop) {
        t0 += length;
        next = 0;
        automate(t0, 0);
      } else {
        clearInterval(timer);
        onEnd();
      }
    }
  };
  const timer = setInterval(schedule, TICK_MS);
  schedule();

  return {
    position: () => Math.max(0, Math.min(length, ctx.currentTime - t0)),
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0, now + FADE_S);
      for (const src of live) {
        try {
          src.stop(now + FADE_S + 0.02);
        } catch {
          // A source that has not started cannot stop later than it ends.
        }
      }
      setTimeout(() => master.disconnect(), (FADE_S + 0.1) * 1000);
    },
  };
}

/** The kit's drums by name, for her and for the sheet. */
export const DRUM_NAMES = Object.fromEntries(DRUMS.map((d) => [d.midi, d.name]));
