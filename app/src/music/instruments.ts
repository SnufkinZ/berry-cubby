/** The official instruments (docs/design_music.md §4.3). */
import type { BlockRef } from '../blocks/types';

export type InstrumentName = 'piano' | 'guitar' | 'violin' | 'tongue' | 'drums';

export interface Instrument {
  name: InstrumentName;
  /** The lowest and highest MIDI note it plays, when it is not fixed. */
  range?: [number, number];
  /** The only notes it has, for a fixed-note instrument. */
  fixed?: number[];
  /** The block its notes are drawn in on a music wall. */
  block: BlockRef;
}

/** Ranges are what the samples reach, each shifted at most 3 semitones (§5.1). */
export const INSTRUMENTS: Record<InstrumentName, Instrument> = {
  piano: { name: 'piano', range: [30, 102], block: 'wool:lilac' },
  guitar: { name: 'guitar', range: [40, 84], block: 'wool:honey' },
  violin: { name: 'violin', range: [55, 99], block: 'wool:berry' },
  tongue: { name: 'tongue', fixed: [48, 50, 52, 53, 55, 57, 58, 60, 62, 64, 65], block: 'glass:sky' },
  drums: { name: 'drums', fixed: [36, 38, 42, 45, 46, 47, 49, 50, 51], block: 'metal:brass' },
};

export const isInstrument = (name: string): name is InstrumentName => Object.hasOwn(INSTRUMENTS, name);

/** The drum kit, low to high: the order of its rows on a wall. */
export const DRUMS: { name: string; midi: number; abc: string }[] = [
  { name: 'kick', midi: 36, abc: 'C,,' },
  { name: 'snare', midi: 38, abc: 'D,,' },
  { name: 'closed hi-hat', midi: 42, abc: '^F,,' },
  { name: 'low tom', midi: 45, abc: 'A,,' },
  { name: 'open hi-hat', midi: 46, abc: '^A,,' },
  { name: 'mid tom', midi: 47, abc: 'B,,' },
  { name: 'crash', midi: 49, abc: '^C,' },
  { name: 'high tom', midi: 50, abc: 'D,' },
  { name: 'ride', midi: 51, abc: '^D,' },
];

/** Whether a note can sound on an instrument. */
export function plays(instrument: Instrument, midi: number): boolean {
  if (instrument.fixed) return instrument.fixed.includes(midi);
  return midi >= instrument.range![0] && midi <= instrument.range![1];
}
