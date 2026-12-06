/**
 * How loud the music is, from the score alone (docs/design_music.md §4.7,
 * §5.1): the loudness table she reads and the limiter's planned gain.
 */
import type { Score, ScoreEvent } from './abc.ts';
import { num } from './fraction.ts';

/** Under this sum of peaks, in dBFS, the music never clips. */
export const CEILING_DB = -1;
const ATTACK_S = 0.005;
/** How fast the limiter lets go, in dB a second. */
const RELEASE_DB_PER_S = 24;

/** A note's gain in dB, before calibration (every instrument is equally loud) and the limiter. */
export const noteDb = (score: Score, e: ScoreEvent) => e.db + 20 * Math.log10(Math.max(1, score.voices[e.voice]?.vol ?? 100) / 100);

/** A point of the limiter's master gain curve. */
export interface GainPoint {
  t: number;
  gain: number;
}

/** A calibrated `mf` note's peak, linear: −12 dBFS leaves room for a few notes at once. */
export const MF_PEAK = 10 ** (-12 / 20);

/**
 * The master gain the player applies: under the ceiling whenever the peaks
 * of the notes sounding together would pass it. `peak` is a note's peak
 * level at 0 dB, linear.
 */
export function planLimiter(score: Score, peak: (e: ScoreEvent) => number = () => MF_PEAK): GainPoint[] {
  const spw = score.secondsPerWhole;
  const edges = [...new Set(score.events.flatMap((e) => [num(e.at) * spw, (num(e.at) + num(e.dur)) * spw]))].sort((a, b) => a - b);
  const ceiling = 10 ** (CEILING_DB / 20);
  const points: GainPoint[] = [{ t: 0, gain: 1 }];
  let gain = 1;
  let since = 0;
  for (let i = 0; i < edges.length - 1; i++) {
    const [from, to] = [edges[i], edges[i + 1]];
    const sum = score.events
      .filter((e) => num(e.at) * spw <= from && (num(e.at) + num(e.dur)) * spw > from)
      .reduce((s, e) => s + peak(e) * 10 ** (noteDb(score, e) / 20), 0);
    const want = sum > ceiling ? ceiling / sum : 1;
    if (want < gain - 1e-6) {
      points.push({ t: Math.max(since, from - ATTACK_S), gain }, { t: from, gain: want });
      gain = want;
      since = from;
    } else if (want > gain + 1e-6) {
      // Let go slowly, toward what this stretch allows.
      const rise = 20 * Math.log10(want / gain);
      const reach = Math.min(to, from + rise / RELEASE_DB_PER_S);
      const next = gain * 10 ** ((RELEASE_DB_PER_S * (reach - from)) / 20);
      points.push({ t: from, gain }, { t: reach, gain: Math.min(want, next) });
      gain = Math.min(want, next);
      since = reach;
    }
  }
  return points;
}

/** The largest cut, in dB (0 or negative), the plan makes between two times. */
export function largestCut(plan: GainPoint[], from: number, to: number): number {
  let low = 1;
  for (let i = 0; i < plan.length; i++) {
    const p = plan[i];
    const nextT = plan[i + 1]?.t ?? Infinity;
    if (p.t < to && nextT > from) low = Math.min(low, p.gain);
  }
  return Math.round(20 * Math.log10(low));
}

export interface LoudnessTable {
  /** Bars per group. */
  group: number;
  /** By voice, by group: dB, or null where the voice is silent. */
  levels: (number | null)[][];
  /** By group: the limiter's largest cut, in dB. */
  limiter: number[];
}

/** Each voice's level per group of four bars, repeats unfolded (§4.7). */
export function loudness(score: Score, plan = planLimiter(score)): LoudnessTable {
  const barW = num(score.meter);
  const groupW = barW * 4;
  const groups = Math.max(1, Math.ceil(num(score.length) / groupW - 1e-9));
  const levels = score.voices.map((_, vi) =>
    Array.from({ length: groups }, (_, g) => {
      const from = g * groupW;
      const to = Math.min(from + groupW, num(score.length));
      let energy = 0;
      for (const e of score.events) {
        if (e.voice !== vi) continue;
        const overlap = Math.min(to, num(e.at) + num(e.dur)) - Math.max(from, num(e.at));
        if (overlap > 0) energy += 10 ** (noteDb(score, e) / 10) * (overlap / (to - from));
      }
      return energy > 0 ? Math.round(10 * Math.log10(energy)) : null;
    }));
  const spw = score.secondsPerWhole;
  const limiter = Array.from({ length: groups }, (_, g) => largestCut(plan, g * groupW * spw, (g + 1) * groupW * spw));
  return { group: 4, levels, limiter };
}

/** The table as she reads it. */
export function loudnessText(score: Score, table = loudness(score)): string {
  const groups = table.limiter.length;
  const label = (g: number) => `${g * 4 + 1}-${Math.min(g * 4 + 4, Math.max(score.bars, g * 4 + 1))}`;
  const row = (name: string, cells: string[]) => name.padEnd(26) + cells.map((c) => c.padStart(7)).join('');
  return [
    row('loudness dB per 4 bars:', Array.from({ length: groups }, (_, g) => label(g))),
    ...score.voices.map((v, i) => row(`voice ${v.id} ${v.instrument}`, table.levels[i].map((x) => (x === null ? '-' : String(x))))),
    row('limiter', table.limiter.map((x) => String(x === 0 ? 0 : x))),
  ].join('\n');
}
