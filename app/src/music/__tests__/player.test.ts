/** The player on a stand-in audio context (design_music §5.1). */
import type { AudioBuffer, AudioContext } from 'react-native-audio-api';
import { parseScore } from '../abc';
import { INSTRUMENTS } from '../instruments';
import { SAMPLE_MANIFEST } from '../generated/samples';
import { MAX_SHIFT, playScore, samplesNeeded } from '../player';

function fakeContext() {
  const starts: { when: number; offset: number }[] = [];
  const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ connect() {}, disconnect() {} });
  const ctx = {
    currentTime: 0,
    destination: {},
    createGain: () => ({ ...node(), gain: param() }),
    createBufferSource: () => ({
      ...node(), buffer: null, loop: false, loopStart: 0, loopEnd: 0, playbackRate: param(), onended: null,
      start: (when: number, offset = 0) => starts.push({ when, offset }),
      stop() {},
    }),
  };
  return { ctx: ctx as unknown as AudioContext, starts };
}

it('carries on a note that is sounding where playback starts', () => {
  // One violin note of 2.4 s: 4 beats at 100 a minute.
  const score = parseScore('Q:1/4=100\nL:1/4\nV:1 name=violin\nA4 |');
  const buffers = new Map(samplesNeeded(score).map((k) => [k, { duration: 4 } as AudioBuffer]));
  const { ctx, starts } = fakeContext();
  const playing = playScore(ctx, buffers, score, false, () => {}, 1);
  playing.stop();
  expect(starts).toHaveLength(1);
  expect(starts[0].when).toBeCloseTo(0.1);
  expect(starts[0].offset).toBeCloseTo(1, 1);
});

it('does not replay a drum hit that has passed', () => {
  const score = parseScore('Q:1/4=60\nL:1/4\nV:1 name=drums\nC,,4 |');
  const buffers = new Map(samplesNeeded(score).map((k) => [k, { duration: 4 } as AudioBuffer]));
  const { ctx, starts } = fakeContext();
  playScore(ctx, buffers, score, false, () => {}, 1).stop();
  expect(starts).toHaveLength(0);
});

it('has a sample within reach of every note in each instrument’s range', () => {
  for (const name of ['piano', 'guitar', 'violin'] as const) {
    const have = Object.keys(SAMPLE_MANIFEST[name].notes).map(Number);
    const [low, high] = INSTRUMENTS[name].range!;
    for (let m = low; m <= high; m++) expect([name, m, have.some((h) => Math.abs(h - m) <= MAX_SHIFT)]).toEqual([name, m, true]);
  }
  const tongue = Object.keys(SAMPLE_MANIFEST.tongue.notes).map(Number);
  expect(INSTRUMENTS.tongue.fixed!.every((m) => tongue.includes(m))).toBe(true);
});
