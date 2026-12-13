/** The demo player with a fake recording and a fake model (design_agent §4.10). */
import { abortError } from '../../agent/foundation/clock';
import type { Item, Meta, ModelAdapter, ModelEvent, ModelRequest } from '../../agent/model/types';
import { DemoPlayer } from '../player';
import type { DemoCall, DemoRecording } from '../recording';

const meta = (source: Meta['source']): Meta => ({ turn: 't', at: '', source });
const user = (text: string): Item => ({ type: 'message', role: 'user', text, meta: meta('user') });
const system = (text: string): Item => ({ type: 'message', role: 'user', text, meta: meta('system') });
const call = (id: string): Item => ({ type: 'tool-call', call: id, name: 'room.change', args: '{}', meta: meta('her') });
const output = (id: string, ok: boolean, text = ''): Item => ({ type: 'tool-output', call: id, ok, output: text, meta: meta('tool') });
const req = (...history: Item[]): ModelRequest =>
  ({ model: 'm', layers: { constitution: '', persona: '', manual: '', known: '' }, history, tools: [], toolChoice: 'auto', effort: 'low', cacheKey: '', maxOutputTokens: 1 });

const say = (text: string): DemoCall['events'] => [
  { t: 10, event: { kind: 'message', text } },
  { t: 20, event: { kind: 'done', stop: 'end' } },
];
const calls = (id: string): DemoCall['events'] => [
  { t: 10, event: { kind: 'tool-call', call: id, name: 'room.change', args: '{}' } },
  { t: 20, event: { kind: 'done', stop: 'tool-calls' } },
];

/** Five lines; line 3 builds and asks first, and the user allowed it. */
const RECORDING: DemoRecording = {
  v: 1, language: 'en', character: 'juni', date: '2026-12-10',
  lines: [
    { time: '15:00', text: 'one', calls: [{ start: 'user', outputs: [], events: say('noted') }] },
    { time: '16:30', text: 'two', calls: [{ start: 'user', outputs: [], events: calls('a') }, { outputs: [true], events: say('list made') }] },
    {
      time: '18:00', text: 'three', calls: [
        { start: 'user', outputs: [], events: calls('b') },
        { outputs: [true], events: say('may I?') },
        { start: 'allowed', outputs: [], events: say('built') },
      ],
    },
    { time: '18:40', text: 'four', calls: [{ start: 'user', outputs: [], events: say('lamps on') }] },
    { time: '20:00', text: 'five', calls: [{ start: 'user', outputs: [], events: say('thanks') }] },
  ],
};

let notes: string[] = [];
beforeEach(() => (notes = []));

function makePlayer(over: Partial<ConstructorParameters<typeof DemoPlayer>[0]> = {}) {
  return new DemoPlayer({
    recording: RECORDING, total: 5, onChange: () => {}, sleep: async () => {},
    note: (what) => notes.push(what),
    ...over,
  });
}

async function run(p: DemoPlayer, r: ModelRequest, signal = new AbortController().signal): Promise<ModelEvent[]> {
  const out: ModelEvent[] = [];
  for await (const e of p.stream(r, signal)) out.push(e);
  return out;
}
const words = (events: ModelEvent[]) => events.flatMap((e) => (e.kind === 'message' ? [e.text] : []));

it('plays the five lines, a consent among them, and ends', async () => {
  const p = makePlayer();
  p.begin(0, RECORDING.lines[0]);
  expect(words(await run(p, req(user('one'))))).toEqual(['noted']);
  expect([p.phase, p.line]).toEqual(['ready', 1]);

  p.begin(1, RECORDING.lines[1]);
  await run(p, req(user('two')));
  expect(p.phase).toBe('playing');
  expect(words(await run(p, req(user('two'), call('a'), output('a', true))))).toEqual(['list made']);
  expect(p.line).toBe(2);

  p.begin(2, RECORDING.lines[2]);
  await run(p, req(user('three')));
  await run(p, req(user('three'), call('b'), output('b', true, 'waiting for consent: c1')));
  // She asked first: the next line waits for the answer.
  expect(p.phase).toBe('waiting');
  expect(words(await run(p, req(system('[They allowed what you asked: x]'))))).toEqual(['built']);
  expect([p.phase, p.line]).toEqual(['ready', 3]);

  for (const [i, text] of [[3, 'four'], [4, 'five']] as const) {
    p.begin(i, RECORDING.lines[i]);
    await run(p, req(user(text)));
  }
  expect(p.phase).toBe('done');
});

it('meets a typed message with the app’s notice, not her words, and the script goes on', async () => {
  const p = makePlayer();
  expect(words(await run(p, req(user('hello?'))))).toEqual([]);
  expect(notes).toEqual(['not_the_line']);
  expect(p.phase).toBe('ready');
  p.begin(0, RECORDING.lines[0]);
  expect(words(await run(p, req(user('one'))))).toEqual(['noted']);
});

it('stops off script when the consent is answered otherwise', async () => {
  const p = makePlayer({ line: 2 });
  p.begin(2, RECORDING.lines[2]);
  await run(p, req(user('three')));
  await run(p, req(user('three'), call('b'), output('b', true)));
  expect(words(await run(p, req(system('[They declined what you asked: x]'))))).toEqual([]);
  expect([p.phase, notes]).toEqual(['off', ['off_script']]);
});

it('stops off script when a tool goes another way', async () => {
  const p = makePlayer({ line: 1 });
  p.begin(1, RECORDING.lines[1]);
  await run(p, req(user('two')));
  expect(words(await run(p, req(user('two'), call('a'), output('a', false))))).toEqual([]);
  expect([p.phase, notes]).toEqual(['off', ['off_script']]);
});

it('stops off script when the viewer writes while she speaks', async () => {
  const controller = new AbortController();
  const p = makePlayer({ sleep: async (_ms, signal) => { if (signal.aborted) throw abortError(); } });
  p.begin(0, RECORDING.lines[0]);
  controller.abort();
  await expect(run(p, req(user('one')), controller.signal)).rejects.toThrow('Aborted');
  expect(p.phase).toBe('off');
});

it('stops at once when a reload cut a line short', () => {
  expect(makePlayer({ line: 2, cut: true }).phase).toBe('off');
});

it('stays quiet in a turn the script did not start', async () => {
  const p = makePlayer();
  expect(await run(p, req(system('[They opened the app]')))).toEqual([{ kind: 'done', stop: 'end' }]);
  expect(p.phase).toBe('ready');
});

describe('recording', () => {
  const blank = (): DemoRecording => ({ v: 1, language: 'en', character: '', date: '2026-12-10', lines: [] });
  const model = (script: (ModelEvent[] | Error)[]): ModelAdapter => {
    let i = 0;
    return {
      kind: 'openai-responses',
      async *stream() {
        const next = script[i++];
        if (next instanceof Error) throw next;
        yield* next;
      },
    };
  };

  it('keeps only calls that finish, so a retry takes a failed one’s place', async () => {
    const taken = blank();
    const p = makePlayer({
      recording: taken,
      live: model([new Error('network'), [{ kind: 'message', text: 'hi' }, { kind: 'reasoning', opaque: 1 }, { kind: 'done', stop: 'end' }]]),
    });
    p.begin(0, { time: '15:00', text: 'one' });
    await expect(run(p, req(user('one')))).rejects.toThrow('network');
    expect(taken.lines[0].calls).toEqual([]);
    // The runner retries the same turn.
    await run(p, req(user('one')));
    expect(taken.lines[0].calls).toHaveLength(1);
    expect(taken.lines[0].calls[0].start).toBe('user');
    expect(taken.lines[0].calls[0].events.map((e) => e.event.kind)).toEqual(['message', 'done']);
    expect(p.line).toBe(1);
  });

  it('keeps the consent’s turn in the line it belongs to', async () => {
    const taken = blank();
    const p = makePlayer({
      recording: taken,
      live: model([
        [{ kind: 'tool-call', call: 'b', name: 'room.change', args: '{}' }, { kind: 'done', stop: 'tool-calls' }],
        [{ kind: 'message', text: 'may I?' }, { kind: 'done', stop: 'end' }],
        [{ kind: 'message', text: 'built' }, { kind: 'done', stop: 'end' }],
      ]),
    });
    p.begin(0, { time: '18:00', text: 'three' });
    await run(p, req(user('three')));
    await run(p, req(user('three'), call('b'), output('b', true, 'waiting for consent: c1')));
    expect(p.phase).toBe('waiting');
    await run(p, req(system('[They allowed what you asked: x]')));
    expect(taken.lines[0].calls.map((c) => c.start ?? null)).toEqual(['user', null, 'allowed']);
    expect([p.phase, p.line]).toEqual(['ready', 1]);
  });
});

describe('follow-ups', () => {
  const live = (events: ModelEvent[]): ModelAdapter => ({ kind: 'openai-responses', async *stream() { yield* events; } });

  it('records what the author writes after a line as part of that line', async () => {
    const taken: DemoRecording = { ...RECORDING, lines: [] };
    const p = makePlayer({ recording: taken, live: live([{ kind: 'message', text: 'ok' }, { kind: 'done', stop: 'end' }]) });
    p.begin(0, RECORDING.lines[0]);
    await run(p, req(user('one')));
    expect([p.phase, p.line]).toEqual(['ready', 1]);
    await run(p, req(user('one'), user('give it a face')));
    expect([p.phase, p.line]).toEqual(['ready', 1]);
    expect(notes).toEqual([]);
    expect(taken.lines[0].calls.map((c) => c.said ?? null)).toEqual([null, 'give it a face']);
  });

  it('sends the follow-up by itself in a replay, then goes on', async () => {
    const withMore: DemoRecording = {
      ...RECORDING,
      lines: [{ ...RECORDING.lines[0], calls: [...RECORDING.lines[0].calls, { start: 'user', said: 'and a face', outputs: [], events: say('drawn') }] }, ...RECORDING.lines.slice(1)],
    };
    const p = makePlayer({ recording: withMore });
    p.begin(0, withMore.lines[0]);
    await run(p, req(user('one')));
    expect([p.phase, p.line]).toEqual(['following', 0]);
    expect(p.takeFollowUp()).toBe('and a face');
    expect(p.takeFollowUp()).toBeNull();
    expect(words(await run(p, req(user('one'), user('and a face'))))).toEqual(['drawn']);
    expect([p.phase, p.line]).toEqual(['ready', 1]);
    expect(notes).toEqual([]);
  });
});

it('still takes a follow-up for the last line after a reload while recording', async () => {
  const taken: DemoRecording = { ...RECORDING, lines: [{ ...RECORDING.lines[0], calls: [...RECORDING.lines[0].calls] }] };
  const p = makePlayer({ recording: taken, line: 1, live: { kind: 'openai-responses', async *stream() { yield { kind: 'done', stop: 'end' }; } } });
  await run(p, req(user('one'), user('more')));
  expect(notes).toEqual([]);
  expect(taken.lines[0].calls.at(-1)?.said).toBe('more');
});

it('records from a later line: the lines before it play as recorded, the rest are taken live', async () => {
  const taken: DemoRecording = { ...RECORDING, lines: RECORDING.lines.slice(0, 3) };
  let asked = 0;
  const live: ModelAdapter = { kind: 'openai-responses', async *stream() { asked++; yield { kind: 'message', text: 'new lamps' }; yield { kind: 'done', stop: 'end' }; } };
  const p = makePlayer({ recording: taken, live, liveFrom: 3 });
  p.begin(0, RECORDING.lines[0]);
  expect(words(await run(p, req(user('one'))))).toEqual(['noted']);
  // A message typed during a played line is not a follow-up to record.
  await run(p, req(user('one'), user('more')));
  expect(notes).toEqual(['not_the_line']);
  p.begin(1, RECORDING.lines[1]);
  await run(p, req(user('two')));
  await run(p, req(user('two'), call('a'), output('a', true)));
  p.begin(2, RECORDING.lines[2]);
  await run(p, req(user('three')));
  await run(p, req(user('three'), call('b'), output('b', true, 'waiting for consent: c1')));
  await run(p, req(system('[They allowed what you asked: x]')));
  expect([p.phase, p.line, asked]).toEqual(['ready', 3, 0]);
  p.begin(3, RECORDING.lines[3]);
  expect(words(await run(p, req(user('four'))))).toEqual(['new lamps']);
  await run(p, req(user('four'), user('brighter')));
  expect(asked).toBe(2);
  expect(taken.lines.slice(0, 3)).toEqual(RECORDING.lines.slice(0, 3));
  expect(taken.lines[3].calls.map((c) => c.said ?? null)).toEqual([null, 'brighter']);
});
