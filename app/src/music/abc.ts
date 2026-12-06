/**
 * The score text she writes: a subset of ABC (docs/design_music.md §4.1).
 * Pure: the same text gives the same score on every device. Times are exact
 * fractions of a whole note.
 */
import { add, cmp, div, eq, frac, isPowerOfTwo, lt, mul, sub, ZERO, type Fraction } from './fraction.ts';
import { isInstrument } from './instruments.ts';

export const LIMITS = { voices: 8, bytes: 16 * 1024, seconds: 300, bars: 256, notes: 2000, steps: 4096, minTempo: 20, maxTempo: 300, lengthDenominator: 64, unit: 64 };

export type IssueCode =
  | 'score-syntax' | 'score-limit' | 'unknown-instrument' | 'unknown-drum'
  | 'bar-length' | 'voice-bars' | 'out-of-range' | 'fixed-notes' | 'clash';
export interface Issue {
  level: 'error' | 'warning';
  code: IssueCode;
  /** 1-based line in the text, when the issue has one. */
  line?: number;
  text: string;
  fix?: string;
}

/** One note as written in a bar: a chord is one per pitch. Times are within the bar. */
export interface BarNote {
  at: Fraction;
  dur: Fraction;
  midi: number;
  /** Tied to the same pitch where it ends. */
  tie: boolean;
}
/** A dynamics mark or hairpin token, at its time within the bar. */
export interface Mark {
  at: Fraction;
  text: string;
}
export interface Bar {
  /** The bar's content in the text, without its bar lines: [start, end). */
  start: number;
  end: number;
  line: number;
  len: Fraction;
  notes: BarNote[];
  marks: Mark[];
  /** Comments inside the bar, kept when the bar is rewritten. */
  comments: string[];
  /** Inside |: … :|, so played twice. */
  repeated: boolean;
  /** Which repeated section, when repeated. */
  section?: number;
}
export interface Voice {
  id: string;
  instrument: string;
  vol: number;
  line: number;
  bars: Bar[];
}
export interface ScoreEvent {
  voice: number;
  midi: number;
  at: Fraction;
  dur: Fraction;
  /** Dynamics in dB against mf, before the voice's vol. */
  db: number;
}
export interface Key {
  name: string;
  /** Sharps (+1) and flats (-1) by letter. */
  acc: Record<string, number>;
  /** Whether the key spells with flats. */
  flats: boolean;
}
export interface Score {
  title: string;
  meter: Fraction;
  unit: Fraction;
  /** Seconds a whole note lasts. */
  secondsPerWhole: number;
  key: Key;
  voices: Voice[];
  /** Every note, repeats unfolded, ties joined. */
  events: ScoreEvent[];
  /** Whole notes, repeats unfolded. */
  length: Fraction;
  /** Bars of the longest voice, repeats unfolded. */
  bars: number;
  issues: Issue[];
}

const BASE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARPS = 'FCGDAEB';
const FLATS = 'BEADGCF';
const MAJOR: Record<string, number> = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
const MINOR: Record<string, number> = { A: 0, E: 1, B: 2, 'F#': 3, 'C#': 4, 'G#': 5, 'D#': 6, 'A#': 7, D: -1, G: -2, C: -3, F: -4, Bb: -5, Eb: -6, Ab: -7 };
/** Dynamics in dB against mf. */
export const DYNAMICS: Record<string, number> = { ppp: -24, pp: -18, p: -12, mp: -6, mf: 0, f: 4, ff: 8, fff: 12 };
/** How far a hairpin moves when no mark follows it. */
export const HAIRPIN_DB = 6;
const HAIRPIN_OPEN = new Set(['<(', '>(', 'crescendo(', 'diminuendo(']);
const HAIRPIN_CLOSE = new Set(['<)', '>)', 'crescendo)', 'diminuendo)']);

export function keyOf(text: string): Key | null {
  const m = /^([A-G][#b]?)(m|min)?$/.exec(text.trim());
  const n = m && (m[2] ? MINOR : MAJOR)[m[1]];
  if (n === undefined || n === null) return null;
  const acc: Record<string, number> = {};
  for (let i = 0; i < Math.abs(n); i++) acc[(n > 0 ? SHARPS : FLATS)[i]] = n > 0 ? 1 : -1;
  return { name: text.trim(), acc, flats: n < 0 };
}

function fractionField(text: string): Fraction | null {
  const t = text.trim();
  if (t === 'C') return frac(4, 4);
  if (t === 'C|') return frac(2, 2);
  const m = /^(\d+)\/(\d+)$/.exec(t);
  // A zero meter, unit or beat would make every later step zero.
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? frac(Number(m[1]), Number(m[2])) : null;
}

interface Line {
  text: string;
  at: number;
  n: number;
}

/** Parses a score. Never throws: what it cannot read becomes an issue. */
export function parseScore(text: string, name = 'Untitled'): Score {
  const issues: Issue[] = [];
  const error = (code: IssueCode, line: number | undefined, t: string, fix?: string) =>
    issues.push({ level: 'error', code, ...(line && { line }), text: t, ...(fix && { fix }) });
  if (new TextEncoder().encode(text).length > LIMITS.bytes) error('score-limit', undefined, `the score is longer than ${LIMITS.bytes / 1024} KB.`);

  const lines: Line[] = [];
  let offset = 0;
  text.split('\n').forEach((t, i) => {
    lines.push({ text: t, at: offset, n: i + 1 });
    offset += t.length + 1;
  });

  const head: Record<string, { value: string; line: number }> = {};
  const voices: { id: string; instrument: string; vol: number; line: number; parts: Line[] }[] = [];
  let current: (typeof voices)[number] | undefined;
  for (const line of lines) {
    const bare = line.text.replace(/%.*$/, '').trim();
    if (!bare) {
      if (current && line.text.includes('%')) current.parts.push(line);
      continue;
    }
    const field = /^([A-Za-z]):\s*(.*)$/.exec(bare);
    if (field && field[1] === 'V') {
      const id = field[2].split(/\s+/)[0] ?? '';
      if (!id) error('score-syntax', line.n, 'V: needs an id.');
      current = voices.find((v) => v.id === id);
      if (!current) {
        const nm = /\bname=(\S+)/.exec(field[2]);
        const vol = /\bvol=(\d+)/.exec(field[2]);
        current = { id, instrument: nm ? nm[1] : 'piano', vol: vol ? Math.min(100, Number(vol[1])) : 100, line: line.n, parts: [] };
        voices.push(current);
      }
      continue;
    }
    if (field && !current) {
      head[field[1]] = { value: field[2].trim(), line: line.n };
      continue;
    }
    if (field) {
      error('score-syntax', line.n, `${field[1]}: belongs in the header, before the first voice.`);
      continue;
    }
    if (!current) {
      current = { id: '1', instrument: 'piano', vol: 100, line: line.n, parts: [] };
      voices.push(current);
    }
    current.parts.push(line);
  }

  const meter = head.M ? fractionField(head.M.value) : frac(4, 4);
  if (!meter) error('score-syntax', head.M?.line, `M: "${head.M?.value}" is not a meter.`, 'Write it as 4/4, 3/4, 6/8.');
  const unit = head.L ? fractionField(head.L.value) : frac(1, 8);
  if (!unit || unit.n !== 1 || !isPowerOfTwo(unit.d) || unit.d > LIMITS.unit)
    error('score-limit', head.L?.line, `L: must be 1/1, 1/2, 1/4 … 1/${LIMITS.unit}.`);
  const L = unit && unit.n === 1 && isPowerOfTwo(unit.d) && unit.d <= LIMITS.unit ? unit : frac(1, 8);
  let secondsPerWhole = 60 / 100 / 0.25;
  if (head.Q) {
    const q = /^(?:(\d+\/\d+)\s*=\s*)?(\d+)$/.exec(head.Q.value);
    const beat = q?.[1] ? fractionField(q[1]) : frac(1, 4);
    const bpm = q ? Number(q[2]) : NaN;
    if (!q || !beat) error('score-syntax', head.Q.line, `Q: "${head.Q.value}" is not a tempo.`, 'Write it as 1/4=72.');
    else if (bpm < LIMITS.minTempo || bpm > LIMITS.maxTempo) error('score-limit', head.Q.line, `the tempo must be ${LIMITS.minTempo} to ${LIMITS.maxTempo} beats a minute.`);
    else secondsPerWhole = 60 / bpm / (beat.n / beat.d);
  }
  const key = head.K ? keyOf(head.K.value) : keyOf('C');
  if (!key) error('score-syntax', head.K?.line, `K: "${head.K?.value}" is not a key.`, 'Write a major key (D, Bb) or a minor one (Dm).');
  if (voices.length > LIMITS.voices) error('score-limit', voices[LIMITS.voices].line, `at most ${LIMITS.voices} voices.`);
  for (const v of voices)
    if (!isInstrument(v.instrument))
      error('unknown-instrument', v.line, `voice ${v.id}: no instrument "${v.instrument}".`, 'Instruments: piano, guitar, violin, tongue, drums.');

  const parsed: Voice[] = voices.map((v) => ({
    id: v.id, instrument: v.instrument, vol: v.vol, line: v.line,
    bars: readBars(v.parts, L, v.instrument === 'drums' ? null : (key ?? keyOf('C')!), `voice ${v.id}`, issues),
  }));

  const { events, length, bars } = unfold(parsed, issues);
  if (length.n / length.d * secondsPerWhole > LIMITS.seconds) error('score-limit', undefined, `the score is longer than ${LIMITS.seconds / 60} minutes.`);
  if (bars > LIMITS.bars) error('score-limit', undefined, `the score has ${bars} bars, repeats unfolded; at most ${LIMITS.bars}.`);
  if (events.length > LIMITS.notes) error('score-limit', undefined, `the score has ${events.length} notes, repeats unfolded; at most ${LIMITS.notes}.`);

  return {
    title: head.T?.value || name,
    meter: meter ?? frac(4, 4),
    unit: L,
    secondsPerWhole,
    key: key ?? keyOf('C')!,
    voices: parsed,
    events,
    length,
    bars,
    issues,
  };
}

/** Reads one voice's lines into bars, with where each bar sits in the text. */
function readBars(parts: Line[], L: Fraction, key: Key | null, who: string, issues: Issue[]): Bar[] {
  const bars: Bar[] = [];
  let bar: Bar | null = null;
  let barAcc: Record<string, number> = {};
  let open = false;
  let section: Bar[] = [];
  let sections = 0;
  /** Where a :| with no |: starts repeating from. */
  let boundary = 0;
  const startBar = (pos: number, line: number) => {
    bar ??= { start: pos, end: pos, line, len: ZERO, notes: [], marks: [], comments: [], repeated: false };
  };
  const closeBar = () => {
    if (bar) {
      bars.push(bar);
      section.push(bar);
    }
    bar = null;
    barAcc = {};
  };
  const syntax = (line: number, t: string) => issues.push({ level: 'error', code: 'score-syntax', line, text: `${who}: ${t}` });

  for (const part of parts) {
    const s = part.text;
    let i = 0;
    const readLen = (): Fraction | null => {
      let numText = '';
      let den = 1;
      while (/\d/.test(s[i] ?? '')) numText += s[i++];
      while (s[i] === '/') {
        i++;
        let d = '';
        while (/\d/.test(s[i] ?? '')) d += s[i++];
        den *= d ? Number(d) : 2;
      }
      const top = numText ? Number(numText) : 1;
      if (!top || !den) {
        issues.push({ level: 'error', code: 'score-syntax', line: part.n, text: `${who}: a length of zero is not a length.` });
        return null;
      }
      const len = frac(top, den);
      if (!isPowerOfTwo(len.d) || len.d > LIMITS.lengthDenominator) {
        issues.push({ level: 'error', code: 'score-limit', line: part.n, text: `${who}: a length's denominator must be a power of two, at most ${LIMITS.lengthDenominator}.` });
        return null;
      }
      return mul(len, L);
    };
    const readPitch = (): number | null => {
      let acc: number | null = null;
      if (s[i] === '^') { acc = 1; i++; if (s[i] === '^') { acc = 2; i++; } }
      else if (s[i] === '_') { acc = -1; i++; if (s[i] === '_') { acc = -2; i++; } }
      else if (s[i] === '=') { acc = 0; i++; }
      const c = s[i];
      if (!c || !/[A-Ga-g]/.test(c)) return null;
      i++;
      let octave = c === c.toUpperCase() ? 4 : 5;
      while (s[i] === "'" || s[i] === ',') octave += s[i++] === "'" ? 1 : -1;
      const letter = c.toUpperCase();
      let a: number;
      if (key === null) a = acc ?? 0; // a drum: no key, an accidental for its own note only
      else {
        if (acc !== null) barAcc[letter + octave] = acc;
        a = barAcc[letter + octave] ?? key.acc[letter] ?? 0;
      }
      return 12 * (octave + 1) + BASE[letter] + a;
    };
    while (i < s.length) {
      const c = s[i];
      if (c === '%') {
        // A comment inside a bar goes with it; one between bars stays where it is.
        if (bar) {
          (bar as Bar).comments.push(s.slice(i));
          (bar as Bar).end = part.at + s.length;
        }
        break;
      }
      if (/\s/.test(c)) { i++; continue; }
      if (c === '|' || c === ':') {
        let token = '';
        while (i < s.length && /[|:\]]/.test(s[i])) token += s[i++];
        const closing = token.startsWith(':');
        const opening = token.endsWith(':') && token.length > 1;
        if (closing) {
          if (bar) closeBar();
          const from = open ? section : bars.slice(boundary);
          const id = sections++;
          from.forEach((b) => {
            b.repeated = true;
            b.section = id;
          });
          open = false;
          section = [];
          boundary = bars.length;
        } else closeBar();
        if (opening) {
          open = true;
          section = [];
          boundary = bars.length;
        }
        continue;
      }
      const tokenStart = part.at + i;
      startBar(tokenStart, part.n);
      const b = bar!;
      const at = b.len;
      if (c === '!') {
        const j = s.indexOf('!', i + 1);
        const t = j < 0 ? s.slice(i + 1) : s.slice(i + 1, j);
        i = j < 0 ? s.length : j + 1;
        if (t in DYNAMICS || HAIRPIN_OPEN.has(t) || HAIRPIN_CLOSE.has(t)) b.marks.push({ at, text: `!${t}!` });
        else syntax(part.n, `unknown mark !${t}!.`);
      } else if (c === 'z' || c === 'x') {
        i++;
        const len = readLen();
        if (len) b.len = add(b.len, len);
      } else if (c === '[') {
        i++;
        const pitches: { midi: number; tie: boolean }[] = [];
        let inner: Fraction | null = null;
        while (i < s.length && s[i] !== ']') {
          if (/\s/.test(s[i])) { i++; continue; }
          const p = readPitch();
          if (p === null) { syntax(part.n, `unknown symbol "${s[i]}" in a chord.`); i++; continue; }
          const len = readLen();
          inner ??= len ? div(len, L) : frac(1);
          let tie = false;
          if (s[i] === '-') { tie = true; i++; }
          pitches.push({ midi: p, tie });
        }
        if (s[i] !== ']') syntax(part.n, 'a chord has no closing ].');
        i++;
        const outer = readLen();
        let tieAll = false;
        if (s[i] === '-') { tieAll = true; i++; }
        if (outer && inner) {
          const dur = mul(outer, inner);
          for (const p of pitches) b.notes.push({ at, dur, midi: p.midi, tie: p.tie || tieAll });
          b.len = add(b.len, dur);
        }
      } else {
        const p = readPitch();
        if (p === null) {
          syntax(part.n, `unknown symbol "${c}".`);
          i++;
          continue;
        }
        const len = readLen();
        let tie = false;
        if (s[i] === '-') { tie = true; i++; }
        if (len) {
          b.notes.push({ at, dur: len, midi: p, tie });
          b.len = add(b.len, len);
        }
      }
      b.end = part.at + i;
    }
  }
  closeBar();
  return bars;
}

/** Unfolds repeats into events, joins ties, and applies dynamics. */
function unfold(voices: Voice[], issues: Issue[]): { events: ScoreEvent[]; length: Fraction; bars: number } {
  const events: ScoreEvent[] = [];
  let length = ZERO;
  let barCount = 0;
  voices.forEach((v, vi) => {
    const order = playOrder(v.bars);
    barCount = Math.max(barCount, order.length);
    let t = ZERO;
    let db = 0;
    const seq: (ScoreEvent & { tie: boolean })[] = [];
    let hairpin: { up: boolean; from: number; at: Fraction; db: number } | null = null;
    const open = new Map<number, ScoreEvent & { tie: boolean }>();
    for (const bar of order) {
      const items = [...bar.marks.map((m) => ({ at: m.at, mark: m.text })), ...bar.notes.map((n) => ({ at: n.at, note: n }))]
        .sort((a, b) => cmp(a.at, b.at) || ('mark' in a ? -1 : 1));
      for (const item of items) {
        const when = add(t, item.at);
        if ('mark' in item && item.mark) {
          const tok = item.mark.slice(1, -1);
          if (tok in DYNAMICS) {
            if (hairpin) {
              closeHairpin(seq, hairpin, when, DYNAMICS[tok]);
              hairpin = null;
            }
            db = DYNAMICS[tok];
          } else if (HAIRPIN_OPEN.has(tok)) hairpin = { up: tok[0] === '<' || tok.startsWith('cresc'), from: seq.length, at: when, db };
          else if (hairpin) {
            const to = hairpin.db + (hairpin.up ? HAIRPIN_DB : -HAIRPIN_DB);
            closeHairpin(seq, hairpin, when, to);
            db = to;
            hairpin = null;
          }
          continue;
        }
        const n = (item as { note: BarNote }).note;
        const tied = open.get(n.midi);
        if (tied && eq(add(tied.at, tied.dur), when)) {
          tied.dur = add(tied.dur, n.dur);
          tied.tie = n.tie;
          if (!n.tie) open.delete(n.midi);
          continue;
        }
        const e = { voice: vi, midi: n.midi, at: when, dur: n.dur, db, tie: n.tie };
        seq.push(e);
        if (n.tie) open.set(n.midi, e);
        else open.delete(n.midi);
      }
      t = add(t, bar.len);
    }
    for (const e of seq) events.push({ voice: e.voice, midi: e.midi, at: e.at, dur: e.dur, db: e.db });
    if (lt(length, t)) length = t;
  });
  void issues;
  events.sort((a, b) => cmp(a.at, b.at) || a.voice - b.voice || a.midi - b.midi);
  return { events, length, bars: barCount };
}

function closeHairpin(seq: ScoreEvent[], h: { from: number; at: Fraction; db: number }, end: Fraction, to: number) {
  const span = sub(end, h.at);
  for (const e of seq.slice(h.from)) {
    const part = span.n ? Math.min(1, (e.at.n / e.at.d - h.at.n / h.at.d) / (span.n / span.d)) : 1;
    e.db = h.db + (to - h.db) * part;
  }
}

/** Bars in the order they play: a repeated section twice. */
export function playOrder(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  let i = 0;
  while (i < bars.length) {
    if (!bars[i].repeated) {
      out.push(bars[i++]);
      continue;
    }
    let j = i;
    while (j < bars.length && bars[j].repeated && bars[j].section === bars[i].section) j++;
    const section = bars.slice(i, j);
    out.push(...section, ...section);
    i = j;
  }
  return out;
}

/** Spells a MIDI note in ABC, octave marks included, without an accidental. */
export function letterOctave(letter: string, octave: number): string {
  if (octave >= 5) return letter.toLowerCase() + "'".repeat(octave - 5);
  return letter + ','.repeat(4 - octave);
}
