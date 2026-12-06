/** What is wrong with a score, beyond reading it (docs/design_music.md §7). */
import { letterOctave, playOrder, type Issue, type Score } from './abc.ts';
import { add, eq, frac, lt, mul, ZERO, type Fraction } from './fraction.ts';
import { DRUMS, INSTRUMENTS, isInstrument, plays } from './instruments.ts';

const SHOWN = 3;

/** The parse's issues and the score's warnings, errors first. */
export function scoreIssues(score: Score): Issue[] {
  const out: Issue[] = [...score.issues];
  const warn = (code: Issue['code'], text: string, line?: number, fix?: string) =>
    out.push({ level: 'warning', code, ...(line && { line }), text, ...(fix && { fix }) });

  // Bars that do not fill the meter; a short first bar is a pickup.
  for (const v of score.voices) {
    const wrong = v.bars.filter((b, i) => !eq(b.len, score.meter) && !(i === 0 && lt(b.len, score.meter)));
    wrong.slice(0, SHOWN).forEach((b) =>
      warn('bar-length', `voice ${v.id}, bar ${v.bars.indexOf(b) + 1}: ${units(b.len, score.unit)} units, the meter needs ${units(score.meter, score.unit)}.`, b.line));
    if (wrong.length > SHOWN) warn('bar-length', `voice ${v.id}: ${wrong.length - SHOWN} more bars do not fill the meter.`);
  }

  const counts = score.voices.map((v) => playOrder(v.bars).length);
  if (new Set(counts).size > 1)
    warn('voice-bars', `voices have different numbers of bars: ${score.voices.map((v, i) => `${v.id}=${counts[i]}`).join(', ')}.`);

  score.voices.forEach((v, vi) => {
    if (!isInstrument(v.instrument)) return;
    const instrument = INSTRUMENTS[v.instrument];
    const notes = score.events.filter((e) => e.voice === vi);
    const off = notes.filter((e) => !plays(instrument, e.midi));
    if (!off.length) return;
    if (v.instrument === 'drums')
      out.push({ level: 'error', code: 'unknown-drum', line: v.line, text: `voice ${v.id}: ${off.length} notes are not drums of the kit.`,
        fix: `Drums: ${DRUMS.map((d) => `${d.abc} ${d.name}`).join(', ')}.` });
    else if (instrument.fixed) warn('fixed-notes', `voice ${v.id}: ${off.length} notes the ${v.instrument} does not have.`, v.line,
      `It has: ${instrument.fixed.map(abcName).join(' ')}.`);
    else warn('out-of-range', `voice ${v.id}: ${off.length} notes outside what the ${v.instrument} can play.`, v.line,
      `It plays ${noteNames(instrument.range![0])} to ${noteNames(instrument.range![1])}.`);
  });

  out.push(...clashes(score));
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
}

/** On strong beats, two pitched notes a semitone or a major seventh apart sound harsh. */
function clashes(score: Score): Issue[] {
  const found: Issue[] = [];
  const pitched = score.events.filter((e) => score.voices[e.voice]?.instrument !== 'drums');
  const strong = score.meter.n % 2 === 0 ? mul(score.meter, frac(1, 2)) : score.meter;
  for (let t: Fraction = ZERO, i = 0; lt(t, score.length) && found.length < SHOWN; t = add(t, strong), i++) {
    const sounding = pitched.filter((e) => !lt(t, e.at) && lt(t, add(e.at, e.dur))).map((e) => e.midi);
    const harsh = sounding.some((a, x) => sounding.some((b, y) => y > x && [1, 11].includes(Math.abs(a - b) % 12)));
    if (harsh) {
      const bar = Math.floor((t.n / t.d) / (score.meter.n / score.meter.d));
      const middle = !eq(strong, score.meter) && i % 2 === 1;
      found.push({ level: 'warning', code: 'clash', text: `bar ${bar + 1}${middle ? ', middle' : ''} (repeats unfolded): two notes a semitone apart on a strong beat.` });
    }
  }
  return found;
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const midiName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
/** A MIDI note as a score writes it outside any key: 61 is ^C. */
export const abcName = (midi: number) => {
  const name = NAMES[midi % 12];
  return (name.length > 1 ? '^' : '') + letterOctave(name[0], Math.floor(midi / 12) - 1);
};
/** Both ways at once, for her: F#1 (^F,,,). */
export const noteNames = (midi: number) => `${midiName(midi)} (${abcName(midi)})`;
const units = (f: Fraction, L: Fraction) => {
  const u = f.n * L.d / (f.d * L.n);
  return Number.isInteger(u) ? String(u) : u.toFixed(2);
};
