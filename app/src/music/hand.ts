/**
 * Her hand on the music wall (docs/design_music.md §4.4.1): placing and
 * lifting a note, written back into the score's text. Only the bars the
 * note falls in are rewritten.
 */
import { letterOctave, parseScore, type Bar, type Key, type Mark } from './abc.ts';
import { add, cmp, div, eq, isPowerOfTwo, lengthText, lt, max, min, mul, parseFraction, sub, ZERO, type Fraction } from './fraction.ts';
import { DRUMS } from './instruments.ts';

export type HandOp =
  | { op: 'wall.place'; score: string; voice: string; at: string; pitch: string; len: string }
  | { op: 'wall.lift'; score: string; voice: string; at: string; pitch: string };

export type HandResult = { ok: true; text: string } | { ok: false; reason: 'not-found' | 'not-allowed' | 'bad-value'; message: string };

interface Note {
  midi: number;
  at: Fraction;
  dur: Fraction;
}

const BASE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Reads a pitch as the score would: in the key, or a drum as the kit spells it. */
export function readPitch(pitch: string, key: Key | null): number | null {
  if (key === null) return DRUMS.find((d) => d.abc === pitch.trim())?.midi ?? null;
  const m = /^(\^\^|\^|__|_|=)?([A-Ga-g])([',]*)$/.exec(pitch.trim());
  if (!m) return null;
  const letter = m[2].toUpperCase();
  let octave = m[2] === letter ? 4 : 5;
  for (const c of m[3]) octave += c === "'" ? 1 : -1;
  const acc = m[1] === undefined ? key.acc[letter] ?? 0 : { '^^': 2, '^': 1, '__': -2, '_': -1, '=': 0 }[m[1]]!;
  return 12 * (octave + 1) + BASE[letter] + acc;
}

export function applyHand(text: string, op: HandOp): HandResult {
  const fail = (reason: 'not-found' | 'not-allowed' | 'bad-value', message: string): HandResult => ({ ok: false, reason, message });
  const score = parseScore(text);
  if (score.issues.some((i) => i.level === 'error')) return fail('not-allowed', 'the score has errors; fix its text first.');
  const vi = score.voices.findIndex((v) => v.id === op.voice);
  if (vi < 0) return fail('not-found', `the score has no voice ${op.voice}.`);
  const voice = score.voices[vi];
  const drums = voice.instrument === 'drums';
  const midi = readPitch(op.pitch, drums ? null : score.key);
  if (midi === null) return fail('bad-value', drums ? `"${op.pitch}" is not a drum of the kit.` : `"${op.pitch}" is not a pitch.`);
  const atUnits = parseFraction(op.at);
  if (!atUnits || !isPowerOfTwo(atUnits.d) || atUnits.d > 64) return fail('bad-value', `at "${op.at}" must be a length in units of L, like "6" or "3/2".`);
  const at = mul(atUnits, score.unit);

  // The voice in text order: its bars' times, and its notes with ties joined.
  const starts: Fraction[] = [];
  let t = ZERO;
  for (const b of voice.bars) {
    starts.push(t);
    t = add(t, b.len);
  }
  const end = t;
  const notes = joinTies(voice.bars, starts);

  let span: [Fraction, Fraction];
  let next: Note[];
  if (op.op === 'wall.place') {
    const lenUnits = parseFraction(op.len);
    if (!lenUnits || !lenUnits.n || !isPowerOfTwo(lenUnits.d) || lenUnits.d > 64) return fail('bad-value', `len "${op.len}" must be a length in units of L, more than 0.`);
    const len = mul(lenUnits, score.unit);
    span = [at, add(at, len)];
    next = notes.flatMap((n): Note[] => {
      if (n.midi !== midi) return [n];
      const nEnd = add(n.at, n.dur);
      if (!lt(span[0], nEnd) || !lt(n.at, span[1])) return [n];
      const out: Note[] = [];
      if (lt(n.at, span[0])) out.push({ midi, at: n.at, dur: sub(span[0], n.at) });
      if (lt(span[1], nEnd)) out.push({ midi, at: span[1], dur: sub(nEnd, span[1]) });
      return out;
    });
    next.push({ midi, at, dur: len });
  } else {
    const found = notes.find((n) => n.midi === midi && eq(n.at, at));
    if (!found) return fail('not-found', `voice ${op.voice} has no ${op.pitch} starting at ${op.at}.`);
    span = [found.at, add(found.at, found.dur)];
    next = notes.filter((n) => n !== found);
  }

  // Her hand does not touch a repeated section.
  const meets = voice.bars.findIndex((b, i) => b.repeated && lt(span[0], add(starts[i], b.len)) && lt(starts[i], span[1]));
  if (meets >= 0) return fail('not-allowed', `the note meets bar ${meets + 1} (line ${voice.bars[meets].line}), inside a repeat; change that bar with score.put.`);

  // Bars past the voice's end, of the meter's length, up to the note.
  const extra: Fraction[] = [];
  let e = end;
  while (lt(e, span[1])) {
    extra.push(e);
    e = add(e, score.meter);
  }

  const key = drums ? null : score.key;
  const edits: { from: number; to: number; text: string }[] = [];
  voice.bars.forEach((b, i) => {
    const before = barText(notes, starts[i], b.len, b.marks, key, score.unit);
    const after = barText(next, starts[i], b.len, b.marks, key, score.unit);
    if (before !== after) edits.push({ from: b.start, to: b.end, text: after + (b.comments.length ? ' ' + b.comments.join('\n') : '') });
  });
  if (extra.length) {
    const added = extra.map((s) => barText(next, s, score.meter, [], key, score.unit));
    const last = voice.bars.at(-1);
    let at0 = last ? last.end : text.length;
    const tail = text.slice(at0);
    const bar = /^\s*[|:\]]+/.exec(tail);
    if (bar) at0 += bar[0].length;
    const lead = !last ? '' : bar ? ' ' : ' | ';
    edits.push({ from: at0, to: at0, text: lead + added.join(' | ') + ' |' });
  }
  let out = text;
  for (const ed of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, ed.from) + ed.text + out.slice(ed.to);
  return { ok: true, text: out };
}

/** A voice's notes in text order (repeats folded), ties joined across bars. */
function joinTies(bars: Bar[], starts: Fraction[]): Note[] {
  const notes: Note[] = [];
  const open = new Map<number, Note>();
  bars.forEach((b, i) => {
    for (const n of [...b.notes].sort((x, y) => cmp(x.at, y.at))) {
      const at = add(starts[i], n.at);
      const tied = open.get(n.midi);
      let note: Note;
      if (tied && eq(add(tied.at, tied.dur), at)) {
        tied.dur = add(tied.dur, n.dur);
        note = tied;
      } else {
        note = { midi: n.midi, at, dur: n.dur };
        notes.push(note);
      }
      if (n.tie) open.set(n.midi, note);
      else open.delete(n.midi);
    }
  });
  return notes;
}

/** Writes one bar from the notes that sound in it, its marks at their times. */
export function barText(notes: Note[], start: Fraction, len: Fraction, marks: Mark[], key: Key | null, L: Fraction): string {
  const end = add(start, len);
  const inBar = notes
    .filter((n) => lt(n.at, end) && lt(start, add(n.at, n.dur)))
    .map((n) => ({ midi: n.midi, from: sub(max(n.at, start), start), to: sub(min(add(n.at, n.dur), end), start), past: lt(end, add(n.at, n.dur)) }));
  const cuts = [ZERO, len, ...inBar.flatMap((n) => [n.from, n.to]), ...marks.map((m) => m.at)]
    .filter((c) => !lt(c, ZERO) && !lt(len, c))
    .sort(cmp)
    .filter((c, i, all) => i === 0 || !eq(c, all[i - 1]));
  const acc: Record<string, number> = {};
  const parts: string[] = [];
  for (let i = 0; i < cuts.length; i++) {
    const from = cuts[i];
    for (const m of marks) if (eq(m.at, from)) parts.push(m.text);
    if (i === cuts.length - 1) break;
    const to = cuts[i + 1];
    const length = lengthText(div(sub(to, from), L));
    const sounding = inBar.filter((n) => !lt(from, n.from) && lt(from, n.to)).sort((a, b) => a.midi - b.midi);
    const tie = (n: (typeof sounding)[number]) => lt(to, n.to) || (eq(to, n.to) && n.past);
    if (!sounding.length) parts.push('z' + length);
    else if (sounding.length === 1) parts.push(spell(sounding[0].midi, key, acc) + length + (tie(sounding[0]) ? '-' : ''));
    else parts.push('[' + sounding.map((n) => spell(n.midi, key, acc) + (tie(n) ? '-' : '')).join('') + ']' + length);
  }
  return parts.join(' ');
}

/** Spells a note in the key, writing an accidental only where the key and the bar so far would read it otherwise. */
function spell(midi: number, key: Key | null, acc: Record<string, number>): string {
  if (key === null) return DRUMS.find((d) => d.midi === midi)?.abc ?? 'C,,';
  const pc = ((midi % 12) + 12) % 12;
  const letters = Object.keys(BASE);
  const read = (letter: string, octave: number) => acc[letter + octave] ?? key.acc[letter] ?? 0;
  // A letter the key already gives this pitch.
  const plain = letters.find((l) => (((BASE[l] + (key.acc[l] ?? 0)) % 12) + 12) % 12 === pc);
  const candidates: [string, number][] = [];
  if (plain) candidates.push([plain, key.acc[plain] ?? 0]);
  for (const l of letters) if (BASE[l] === pc) candidates.push([l, 0]);
  for (const l of letters) if ((BASE[l] + (key.flats ? -1 : 1) + 12) % 12 === pc) candidates.push([l, key.flats ? -1 : 1]);
  for (const l of letters) if ((BASE[l] + (key.flats ? 1 : -1) + 12) % 12 === pc) candidates.push([l, key.flats ? 1 : -1]);
  const [letter, a] = candidates[0];
  const octave = Math.floor((midi - BASE[letter] - a) / 12) - 1;
  const mark = read(letter, octave) === a ? '' : ({ 2: '^^', 1: '^', 0: '=', [-1]: '_', [-2]: '__' } as Record<number, string>)[a];
  if (mark) acc[letter + octave] = a;
  return mark + letterOctave(letter, octave);
}

