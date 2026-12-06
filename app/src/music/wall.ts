/** The music wall's cells, built from a score (docs/design_music.md §4.4). */
import type { Score } from './abc.ts';
import { add, div, frac, mul, num, type Fraction } from './fraction.ts';
import { DRUMS } from './instruments.ts';

/** The finest step the grid goes to, in parts of L. */
const FINEST = 16;

export interface WallRun {
  voice: number;
  /** Row 0 is the top: the highest note. */
  row: number;
  /** Columns, in steps: [from, to). */
  from: number;
  to: number;
}
export interface WallGrid {
  /** One column's time, in whole notes. */
  step: Fraction;
  columns: number;
  /** Pitched rows, high to low, then one row a drum used, high to low. */
  rows: number;
  /** The MIDI note of each row; a drum row's is the drum's. */
  rowNotes: { midi: number; drum: boolean }[];
  runs: WallRun[];
}

/** The largest power-of-two part of L, down to L/16, on which every note starts and ends. */
export function gridStep(score: Score): Fraction {
  for (let parts = 1; parts <= FINEST; parts *= 2) {
    const step = mul(score.unit, frac(1, parts));
    const fits = (t: Fraction) => div(t, step).d === 1;
    if (score.events.every((e) => fits(e.at) && fits(add(e.at, e.dur))) && fits(score.length)) return step;
  }
  return mul(score.unit, frac(1, FINEST));
}

export function wallGrid(score: Score): WallGrid {
  const step = gridStep(score);
  const columns = Math.ceil(num(div(score.length, step)) - 1e-9);
  const isDrum = (v: number) => score.voices[v]?.instrument === 'drums';
  const pitched = score.events.filter((e) => !isDrum(e.voice)).map((e) => e.midi);
  const high = pitched.length ? Math.max(...pitched) : 0;
  const low = pitched.length ? Math.min(...pitched) : 1;
  const drums = DRUMS.map((d) => d.midi).filter((m) => score.events.some((e) => isDrum(e.voice) && e.midi === m)).reverse();
  const rowNotes = [
    ...Array.from({ length: Math.max(0, high - low + 1) }, (_, i) => ({ midi: high - i, drum: false })),
    ...drums.map((midi) => ({ midi, drum: true })),
  ];
  const runs = score.events.map((e): WallRun => {
    const drum = isDrum(e.voice);
    const row = rowNotes.findIndex((r) => r.drum === drum && r.midi === e.midi);
    const from = Math.floor(num(div(e.at, step)) + 1e-9);
    const to = Math.max(from + 1, Math.ceil(num(div(add(e.at, e.dur), step)) - 1e-9));
    return { voice: e.voice, row, from, to };
  }).filter((r) => r.row >= 0);
  return { step, columns, rows: rowNotes.length, rowNotes, runs };
}

/** How many columns and rows share one cell when the wall must fit `w`×`h` cells. */
export function squeeze(grid: WallGrid, w: number, h: number): { x: number; y: number } {
  return { x: Math.max(1, Math.ceil(grid.columns / Math.max(1, w))), y: Math.max(1, Math.ceil(grid.rows / Math.max(1, h))) };
}
