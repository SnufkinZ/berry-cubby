import { parseScore } from '../abc';
import { scoreIssues } from '../checks';
import { frac } from '../fraction';
import { applyHand } from '../hand';
import { loudness, loudnessText, planLimiter } from '../loudness';
import { gridStep, wallGrid } from '../wall';
import { RAINY_NIGHT } from './rainyNight';

const midis = (text: string) => parseScore(text).events.map((e) => e.midi);
const codes = (text: string) => scoreIssues(parseScore(text)).map((i) => i.code);

describe('reading a score', () => {
  it('reads pitches in octaves, keys and bars', () => {
    expect(midis('C C, C,, c c\' |')).toEqual([60, 48, 36, 72, 84]);
    expect(midis('K:D\nF G =F F | F |')).toEqual([66, 67, 65, 65, 66]);
  });

  it('reads a drum the same in every key and bar', () => {
    const text = 'K:D\nV:1 name=drums\nC,, ^F,, F,, D,, |';
    expect(midis(text)).toEqual([36, 42, 41, 38]);
    expect(codes(text)).toContain('unknown-drum');
    expect(codes('V:1 name=drums\nC,, D,, ^F,, ^C, |')).toEqual([]);
  });

  it('plays a repeat twice, each section in turn', () => {
    const score = parseScore('L:1/4\n|: C4 :|: D4 :| E4 |');
    expect(score.events.map((e) => e.midi)).toEqual([60, 60, 62, 62, 64]);
    expect(score.bars).toBe(5);
    expect(parseScore('L:1/4\nC4 | D4 :| E4 |').events.map((e) => e.midi)).toEqual([60, 62, 60, 62, 64]);
  });

  it('joins ties across bars, and applies dynamics and hairpins', () => {
    const score = parseScore('L:1/4\n!p! C4- | C2 !<(! D2 | E2 F2 !<)! |');
    expect(score.events.map((e) => [e.midi, e.dur.n / e.dur.d])).toEqual([[60, 1.5], [62, 0.5], [64, 0.5], [65, 0.5]]);
    expect(score.events.map((e) => Math.round(e.db))).toEqual([-12, -12, -10, -8]);
  });

  it('refuses sizes the wall and the player cannot hold', () => {
    expect(codes('L:1/1000000\nC1000000 |')).toContain('score-limit');
    expect(codes('C/3 |')).toContain('score-limit');
    expect(codes('Q:1/4=500\nC |')).toContain('score-limit');
    expect(codes(`L:1/4\n${'C4 | '.repeat(300)}`)).toContain('score-limit');
  });

  it('refuses a zero meter, beat or length instead of looping or throwing', () => {
    for (const text of ['M:0/4\nC |', 'M:4/0\nC |', 'Q:0/4=72\nC |', 'L:1/4\nC/0 |', 'L:1/4\nC0 |']) {
      const issues = scoreIssues(parseScore(text));
      expect(issues.find((i) => i.level === 'error')).toMatchObject({ code: 'score-syntax' });
    }
  });

  it('names what it cannot read, with its line', () => {
    const [issue] = scoreIssues(parseScore('T:x\nC D & |'));
    expect(issue).toMatchObject({ level: 'error', code: 'score-syntax', line: 2 });
    expect(codes('V:1 name=kazoo\nC |')).toContain('unknown-instrument');
  });

  it('reads the rainy night tune without a problem', () => {
    const score = parseScore(RAINY_NIGHT);
    expect(scoreIssues(score)).toEqual([]);
    expect(score.voices.map((v) => v.instrument)).toEqual(['piano', 'violin', 'guitar', 'tongue', 'drums']);
    expect(score.bars).toBe(28);
  });
});

describe('warnings', () => {
  it('warns about short bars, voices of different lengths, range and clashes', () => {
    expect(codes('L:1/4\nC2 | C3 | C4 |')).toEqual(['bar-length']);
    expect(codes('V:1\nC8 |\nV:2\nC8 | C8 |')).toContain('voice-bars');
    expect(codes('V:1 name=violin\nC,8 |')).toContain('out-of-range');
    expect(codes('V:1 name=tongue\n^C8 |')).toContain('fixed-notes');
    expect(codes('[C^C]8 |')).toContain('clash');
  });
});

describe('the wall', () => {
  it('cuts time as finely as the notes need', () => {
    expect(gridStep(parseScore('C/2 D/2 E3 F4 |'))).toEqual(frac(1, 16));
    const grid = wallGrid(parseScore('V:1\nC2 E2 G4 |\nV:2 name=drums\nC,,4 D,,4 |'));
    expect(grid.step).toEqual(frac(1, 8));
    expect(grid.columns).toBe(8);
    expect(grid.rowNotes.map((r) => r.midi)).toEqual([67, 66, 65, 64, 63, 62, 61, 60, 38, 36]);
    expect(grid.runs).toContainEqual({ voice: 0, row: 0, from: 4, to: 8 });
    expect(grid.runs).toContainEqual({ voice: 1, row: 9, from: 0, to: 4 });
  });
});

describe('her hand on the wall', () => {
  const bar = 'L:1/8\nM:4/4\nV:1 name=piano\nC/2 D/2 E3 F4 |';
  it('lifts a short note exactly', () => {
    expect(applyHand(bar, { op: 'wall.lift', score: 's', voice: '1', at: '1/2', pitch: 'D' }))
      .toEqual({ ok: true, text: 'L:1/8\nM:4/4\nV:1 name=piano\nC/ z/ E3 F4 |' });
  });

  it('places a note on a held one as a chord, the held note tied around it', () => {
    const r = applyHand(bar, { op: 'wall.place', score: 's', voice: '1', at: '2', pitch: 'G', len: '1' });
    expect(r).toEqual({ ok: true, text: 'L:1/8\nM:4/4\nV:1 name=piano\nC/ D/ E- [E-G] E F4 |' });
    if (r.ok) expect(parseScore(r.text).events.map((e) => [e.midi, e.dur.n / e.dur.d])).toEqual([[60, 1 / 16], [62, 1 / 16], [64, 3 / 8], [67, 1 / 8], [65, 1 / 2]]);
  });

  it('refuses a run that meets a repeated bar, and names its line', () => {
    const r = applyHand(`${bar}|: G8 :|`, { op: 'wall.place', score: 's', voice: '1', at: '7', pitch: 'A', len: '2' });
    expect(r).toMatchObject({ ok: false, reason: 'not-allowed', message: expect.stringContaining('line 4') });
  });

  it('cuts the same note where a new one covers it, ties across a bar, and extends the voice', () => {
    const r = applyHand('L:1/4\nK:D\nC4 |', { op: 'wall.place', score: 's', voice: '1', at: '1', pitch: 'F', len: '5' });
    expect(r).toEqual({ ok: true, text: 'L:1/4\nK:D\nC- [CF-]3 | F2 z2 |' });
    const cut = applyHand('L:1/4\nC4 |', { op: 'wall.place', score: 's', voice: '1', at: '1', pitch: 'C', len: '1' });
    expect(cut).toEqual({ ok: true, text: 'L:1/4\nC C C2 |' });
  });

  it('keeps the bar\'s marks and comments, and other bars as written', () => {
    const r = applyHand('L:1/4\n!p! C4 % soft\n| D  E  F  G |', { op: 'wall.lift', score: 's', voice: '1', at: '0', pitch: 'C' });
    expect(r).toEqual({ ok: true, text: 'L:1/4\n!p! z4 % soft\n| D  E  F  G |' });
  });

  it('says what it cannot find', () => {
    expect(applyHand(bar, { op: 'wall.lift', score: 's', voice: '1', at: '1', pitch: 'D' })).toMatchObject({ ok: false, reason: 'not-found' });
    expect(applyHand(bar, { op: 'wall.lift', score: 's', voice: '9', at: '0', pitch: 'C' })).toMatchObject({ ok: false, reason: 'not-found' });
    expect(applyHand(bar, { op: 'wall.place', score: 's', voice: '1', at: '1/3', pitch: 'C', len: '1' })).toMatchObject({ ok: false, reason: 'bad-value' });
  });
});

describe('loudness', () => {
  it('reads each voice per four bars, and the limiter\'s cut', () => {
    const score = parseScore('L:1/4\nV:1\n!mf! C4 | C4 | C4 | C4 | !p! [CEGc]4 |\nV:2 vol=50\nz4 | z4 | z4 | z4 | z4 |');
    const table = loudness(score);
    expect(table.levels).toEqual([[0, -6], [null, null]]);
    expect(table.limiter).toEqual([0, 0]);
    const loud = parseScore('L:1/4\n!ff! [CEGc]4 |');
    expect(loudness(loud).limiter[0]).toBe(-9);
    expect(planLimiter(loud).at(-1)!.gain).toBeCloseTo(0.356, 2);
    expect(loudnessText(score)).toBe([
      'loudness dB per 4 bars:       1-4    5-5',
      'voice 1 piano                   0     -6',
      'voice 2 piano                   -      -',
      'limiter                         0      0',
    ].join('\n'));
  });
});
