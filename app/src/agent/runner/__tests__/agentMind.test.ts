import { ManualClock } from '../../foundation/clock';
import { seededRandom } from '../../foundation/random';
import { memoryFiles } from '../../log/files';
import { readMessages, SessionLog } from '../../log/sessionLog';
import type { MindEvent, Perception } from '../../mind';
import { OPENAI_PROFILE } from '../../model/client';
import { ModelError } from '../../model/errors';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../../model/types';
import { CHARACTERS } from '../../prompts';
import { meTools } from '../../tools/meTools';
import { AgentMind, MAX_SAMPLES, type Tool } from '../agentMind';

type Step = ModelEvent[] | Error | ((req: ModelRequest, signal: AbortSignal) => AsyncIterable<ModelEvent>);

/** A model that plays scripted steps, one per request, and remembers each request. */
function scripted(steps: Step[]) {
  const requests: ModelRequest[] = [];
  const model: ModelAdapter = {
    kind: 'openai-responses',
    async *stream(req, signal) {
      requests.push(JSON.parse(JSON.stringify(req)));
      const step = steps.shift();
      if (!step) throw new Error('script exhausted');
      if (step instanceof Error) throw step;
      if (typeof step === 'function') {
        yield* step(req, signal);
        return;
      }
      for (const e of step) yield e;
    },
  };
  return { model, requests };
}

const reply = (text: string): ModelEvent[] => [
  { kind: 'text-delta', text },
  { kind: 'message', text },
  { kind: 'usage', input: 10, cachedInput: 0, output: 5, reasoning: 0 },
  { kind: 'done', stop: 'end' },
];
const call = (id: string, name: string, args = '{}'): ModelEvent[] => [
  { kind: 'tool-call', call: id, name, args },
  { kind: 'done', stop: 'tool-calls' },
];

function setup(steps: Step[], options: { key?: boolean; tools?: Tool[]; files?: ReturnType<typeof memoryFiles>; clock?: ManualClock; seed?: number } = {}) {
  const clock = options.clock ?? new ManualClock();
  const files = options.files ?? memoryFiles();
  const log = new SessionLog(files, 'agent/juni', clock);
  const { model, requests } = scripted(steps);
  const mind = new AgentMind({
    client: model,
    profile: OPENAI_PROFILE,
    character: CHARACTERS[0],
    log,
    clock,
    random: seededRandom(options.seed ?? 1),
    hasKey: async () => options.key ?? true,
    tools: options.tools,
    locale: () => 'en',
    timeZone: 'UTC',
  });
  const events: MindEvent[] = [];
  mind.subscribe((e) => events.push(e));
  return { mind, events, requests, files, clock, log };
}

let n = 0;
const message = (text: string, extra: Partial<Extract<Perception, { kind: 'message' }>> = {}): Perception => ({
  kind: 'message',
  id: `u${++n}`,
  text,
  at: new Date(Date.UTC(2026, 10, 28, 9, 0, 0)).toISOString(),
  context: { room: 'today', page: 'main' },
  ...extra,
});

async function settle(events: MindEvent[], turns = 1) {
  for (let i = 0; i < 200; i++) {
    if (events.filter((e) => e.kind === 'turn-end').length >= turns) return;
    await new Promise((r) => setTimeout(r, 0));
  }
  throw new Error('turn did not end');
}

describe('AgentMind turns', () => {
  it('answers a message, streaming deltas, then says it', async () => {
    const t = setup([reply('Morning.\n\nTea first?')]);
    t.mind.perceive(message('hi'));
    await settle(t.events);
    expect(t.events.map((e) => e.kind)).toEqual(['turn-start', 'read', 'say-delta', 'say', 'turn-end']);
    expect(t.events.at(-1)).toMatchObject({ reason: 'done' });
    const history = t.requests[0].history;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ type: 'message', role: 'user' });
    expect((history[0] as { text: string }).text).toMatch(/^hi\n\n\[moment\]\nLocal time: .*\d:\d\d:\d\d/);
    expect(t.requests[0].layers.persona).toContain('You are Juni');
    const shown = await t.mind.messages();
    expect(shown.map((m) => [m.from, 'text' in m ? m.text : ''])).toEqual([
      ['user', 'hi'],
      ['her', 'Morning.'],
      ['her', 'Tea first?'],
    ]);
  });

  it('runs tools and samples again until a reply', async () => {
    const echo: Tool = {
      spec: { name: 'echo.say', description: 'Echo', parameters: { type: 'object', properties: { x: { type: 'string' } }, required: ['x'], additionalProperties: false } },
      run: async (args) => ({ ok: true, output: `echo ${(args as { x: string }).x}` }),
    };
    const t = setup([call('c1', 'echo.say', '{"x":"a"}'), call('c2', 'missing.tool'), call('c3', 'echo.say', '{"y":1}'), reply('done')], { tools: [echo] });
    t.mind.perceive(message('go'));
    await settle(t.events);
    const outputs = t.requests[3].history.filter((i) => i.type === 'tool-output');
    expect(outputs.map((o) => [o.ok, (o as { output: string }).output])).toEqual([
      [true, 'echo a'],
      [false, 'Unknown tool missing.tool'],
      [false, expect.stringContaining('$.x: is required')],
    ]);
    expect(t.events.filter((e) => e.kind === 'act')).toHaveLength(3);
  });

  it('stops at the sampling cap with one last tool-free request', async () => {
    const steps: Step[] = Array.from({ length: MAX_SAMPLES }, (_, i) => call(`c${i}`, 'missing.tool'));
    steps.push(reply('I got this far.'));
    const t = setup(steps);
    t.mind.perceive(message('loop'));
    await settle(t.events);
    expect(t.requests).toHaveLength(MAX_SAMPLES + 1);
    expect(t.requests.at(-1)!.toolChoice).toBe('none');
    expect(t.events.at(-1)).toMatchObject({ kind: 'turn-end', reason: 'step-cap' });
  });

  it('cancels a streaming request when a message arrives, and samples again with it', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = async function* (_req: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
      yield { kind: 'text-delta', text: 'Let me th' };
      await Promise.race([gate, new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('a'), { name: 'AbortError' }))))]);
      yield* reply('never');
    };
    const t = setup([slow, reply('Oh, the report. On it.')]);
    t.mind.perceive(message('can you check my day'));
    for (let i = 0; i < 20 && t.requests.length < 1; i++) await new Promise((r) => setTimeout(r, 0));
    t.mind.perceive(message('actually, the report first'));
    await settle(t.events);
    release();
    expect(t.requests).toHaveLength(2);
    const users = t.requests[1].history.filter((i) => i.type === 'message' && i.role === 'user');
    expect(users).toHaveLength(2);
    expect(t.requests[1].history.some((i) => i.type === 'message' && i.role === 'assistant')).toBe(false);
    expect(t.events.filter((e) => e.kind === 'say').map((e) => (e as { text: string }).text)).toEqual(['Oh, the report. On it.']);
  });

  it('tells her which words were withdrawn, and hides them from the conversation', async () => {
    const t = setup([reply('First.\n\nSecond.\n\nThird.'), reply('Sure.')]);
    t.mind.perceive(message('hello'));
    await settle(t.events);
    const say = t.events.find((e) => e.kind === 'say') as { message: string };
    t.mind.perceive(message('wait', { withdrawn: [{ message: say.message, from: 1, text: 'Second.\n\nThird.' }] }));
    await settle(t.events, 2);
    const last = t.requests[1].history.at(-1) as { text: string };
    expect(last.text).toContain('Not sent, because they wrote first (they never saw it): "Second.\n\nThird."');
    const shown = (await t.mind.messages()).filter((m) => m.from === 'her').map((m) => (m as { text: string }).text);
    expect(shown).toEqual(['First.', 'Sure.']);
  });
});

describe('AgentMind failures', () => {
  it('reports a missing key without calling the model, and keeps the message', async () => {
    const t = setup([], { key: false });
    t.mind.perceive(message('hi'));
    await settle(t.events);
    expect(t.requests).toHaveLength(0);
    expect(t.mind.status()).toBe('needs-key');
    expect(t.events.find((e) => e.kind === 'notice')).toMatchObject({ code: 'no-key' });
    expect((await t.mind.messages()).map((m) => m.from)).toEqual(['user', 'system']);
  });

  it.each([
    [new ModelError('network', 'down'), 'unreachable', 'offline'],
    [new ModelError('overloaded', '503'), 'provider-busy', 'ready'],
    [new ModelError('auth', '401'), 'bad-key', 'needs-key'],
    [new ModelError('rate-limit', '429'), 'rate-limited', 'ready'],
  ])('maps %s to a notice and status', async (error, code, status) => {
    const t = setup([error]);
    const p = message('hi');
    t.mind.perceive(p);
    await settle(t.events);
    expect(t.events.find((e) => e.kind === 'notice')).toMatchObject({ code, replyTo: (p as { id: string }).id });
    expect(t.mind.status()).toBe(status);
  });

  it('retries a kept message after a failure', async () => {
    const t = setup([new ModelError('network', 'down'), reply('Back now.')]);
    const p = message('hi') as { id: string };
    t.mind.perceive(p as Perception);
    await settle(t.events);
    t.mind.retry(p.id);
    await settle(t.events, 2);
    // The message once, then why the first try failed.
    expect(t.requests[1].history.map((i) => (i as { text: string }).text)).toEqual([expect.stringMatching(/^hi/), expect.stringContaining('Your connection dropped')]);
    expect(t.events.at(-2)).toMatchObject({ kind: 'say', text: 'Back now.' });
  });

  it('offers Retry when the turn fails after she already said something, and goes on from there', async () => {
    const said: ModelEvent[] = [{ kind: 'message', text: 'On it.' }, ...call('c1', 'missing.tool')];
    const t = setup([said, new ModelError('network', 'down'), reply('Done.')]);
    const p = message('build it') as { id: string };
    t.mind.perceive(p as Perception);
    await settle(t.events);
    expect(t.events.find((e) => e.kind === 'notice')).toMatchObject({ code: 'unreachable', replyTo: p.id });
    t.mind.retry(p.id);
    await settle(t.events, 2);
    expect(t.requests[2].history.some((i) => i.type === 'tool-output')).toBe(true);
    expect(t.events.at(-2)).toMatchObject({ kind: 'say', text: 'Done.' });
  });

  it('is told that her words arrived when the rest is tried again, however often, and not when she had said nothing', async () => {
    const said: ModelEvent[] = [{ kind: 'message', text: 'On it.' }, ...call('c1', 'missing.tool')];
    const down = () => new ModelError('network', 'down');
    const t = setup([down(), said, down(), down(), reply('Done.')]);
    const p = message('build it') as { id: string };
    t.mind.perceive(p as Perception);
    const told: string[] = [];
    for (let turn = 1; turn < 4; turn++) {
      await settle(t.events, turn);
      t.mind.retry(p.id);
      await settle(t.events, turn + 1);
      told.push((t.requests.at(-1)!.history.findLast((i) => i.type === 'message' && i.role === 'user') as { text: string }).text);
    }
    expect(told.map((text) => text.includes('did reach them'))).toEqual([false, true, true]);
  });

  it('retries once when a reply has no text, then reports reply-failed', async () => {
    const empty: ModelEvent[] = [{ kind: 'done', stop: 'end' }];
    const t = setup([empty, empty]);
    t.mind.perceive(message('hi'));
    await settle(t.events);
    expect(t.requests).toHaveLength(2);
    expect(t.events.find((e) => e.kind === 'notice')).toMatchObject({ code: 'reply-failed' });
  });
});

describe('AgentMind persistence', () => {
  it('restores the conversation after a restart', async () => {
    const files = memoryFiles();
    const clock = new ManualClock();
    const a = setup([reply('Hello there.')], { files, clock });
    a.mind.perceive(message('hi'));
    await settle(a.events);
    const b = setup([reply('Still here.')], { files, clock, seed: 2 });
    expect((await b.mind.messages()).map((m) => m.from)).toEqual(['user', 'her']);
    b.mind.perceive(message('again'));
    await settle(b.events);
    expect(b.requests[0].history.filter((i) => i.type === 'message')).toHaveLength(3);
  });

  it('answers a message that was logged but never taken, after a restart', async () => {
    const files = memoryFiles();
    const clock = new ManualClock();
    const log = new SessionLog(files, 'agent/juni', clock);
    const ref = await log.open({ t: 'meta', session: 's1', character: 'juni', model: 'm', prompts: {}, at: new Date(clock.now()).toISOString() });
    await log.append(ref, { t: 'perceived', at: new Date(clock.now()).toISOString(), perception: message('are you there?') as never });
    const t = setup([reply('Yes.')], { files, clock });
    await t.mind.start();
    await settle(t.events);
    expect(t.requests[0].history.at(-1)).toMatchObject({ role: 'user' });
    expect(t.events.find((e) => e.kind === 'say')).toMatchObject({ text: 'Yes.' });
  });

  it('resumes a turn that was cut off mid-way', async () => {
    const files = memoryFiles();
    const clock = new ManualClock();
    const log = new SessionLog(files, 'agent/juni', clock);
    const at = new Date(clock.now()).toISOString();
    const ref = await log.open({ t: 'meta', session: 's1', character: 'juni', model: 'm', prompts: {}, at });
    const p = message('hi') as Extract<Perception, { kind: 'message' }>;
    await log.append(
      ref,
      { t: 'perceived', at, perception: p },
      { t: 'turn-start', turn: 't1', at, cause: 'message' },
      { t: 'item', item: { type: 'message', role: 'user', text: 'hi', meta: { turn: 't1', at, source: 'user', perception: p.id, message: p.id } } },
    );
    const t = setup([reply('Sorry, where was I.')], { files, clock });
    await t.mind.start();
    await settle(t.events);
    expect(t.requests[0].history).toHaveLength(1);
    expect(t.events.find((e) => e.kind === 'say')).toBeDefined();
  });

  it('starts a new session after idle time, carrying over the last messages', async () => {
    const files = memoryFiles();
    const clock = new ManualClock();
    const t = setup([reply('One.'), reply('Two.')], { files, clock });
    t.mind.perceive(message('first'));
    await settle(t.events);
    clock.advance(4 * 60 * 60 * 1000);
    t.mind.perceive(message('later', { at: new Date(clock.now()).toISOString() }));
    await settle(t.events, 2);
    expect(await t.log.sessions()).toHaveLength(2);
    const second = t.requests[1].history.filter((i) => i.type === 'message').map((i) => (i as { text: string }).text.split('\n')[0]);
    expect(second).toEqual(['first', 'One.', 'later']);
  });

  it('keeps deleted messages out of every read', async () => {
    const t = setup([reply('Noted.')]);
    const p = message('my pin is 1234') as { id: string };
    t.mind.perceive(p as Perception);
    await settle(t.events);
    await t.mind.deleteMessages([p.id]);
    const sessions = await t.log.sessions();
    const shown = readMessages(await t.log.read(sessions[0]));
    expect(shown.map((m) => m.from)).toEqual(['her']);
  });
});

describe('talking and working', () => {
  const room: Tool = {
    spec: { name: 'room.view', description: '', parameters: { type: 'object', properties: {}, additionalProperties: false } },
    run: async () => ({ ok: true, output: 'a room' }),
  };
  /** A step that waits until it is let go, or cancelled. */
  const gate = (events: ModelEvent[]) => {
    let open = () => {};
    const opened = new Promise<void>((r) => (open = r));
    let started = () => {};
    const running = new Promise<void>((r) => (started = r));
    const step: Step = async function* (_req, signal) {
      started();
      await Promise.race([opened, new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))))]);
      yield* events;
    };
    return { step, open, running };
  };
  const texts = (req: ModelRequest) => req.history.flatMap((i) => (i.type === 'message' && i.role === 'user' ? [i.text.split('\n')[0]] : []));

  it('says she is on it, shows her words, and finishes a step at work before she reads a new message', async () => {
    const work = gate(call('c2', 'room.view'));
    const t = setup([
      [{ kind: 'message', text: 'On it.' }, ...call('c1', 'me.doing', '{"text":"measuring  the window"}')],
      work.step,
      reply('Done, and yes.'),
    ], { tools: [...meTools, room] });
    t.mind.perceive(message('build it'));
    await work.running;
    t.mind.perceive(message('ok?'));
    await new Promise((r) => setTimeout(r, 5));
    work.open();
    await settle(t.events);
    expect(t.requests).toHaveLength(3);
    expect(texts(t.requests[2])).toEqual(['build it', 'ok?']);
    expect(t.requests[2].history.filter((i) => i.type === 'tool-output')).toHaveLength(2);
    expect(t.events.map((e) => e.kind).filter((k) => ['read', 'say', 'doing', 'working'].includes(k))).toEqual(['read', 'say', 'doing', 'read', 'working', 'read', 'say']);
    expect(t.events.find((e) => e.kind === 'doing')).toMatchObject({ text: 'measuring the window' });
    const reads = t.events.flatMap((e) => (e.kind === 'read' ? [e.messages.length] : []));
    expect(reads).toEqual([1, 0, 1]);
  });

  it('answers once when the user writes while she words her last reply after work', async () => {
    const last = gate(reply('Old.'));
    const t = setup([call('c1', 'room.view'), last.step, reply('New, for both.')], { tools: [room] });
    t.mind.perceive(message('build it'));
    await last.running;
    t.mind.perceive(message('and blue'));
    await new Promise((r) => setTimeout(r, 5));
    last.open();
    await settle(t.events);
    expect(t.events.flatMap((e) => (e.kind === 'say' ? [e.text] : []))).toEqual(['New, for both.']);
    expect(texts(t.requests[2])).toEqual(['build it', 'and blue']);
    // Her work stays; the reply nobody saw is not in what she remembers of it.
    expect(t.requests[2].history.filter((i) => i.type === 'tool-output')).toHaveLength(1);
    expect(JSON.stringify(t.requests[2].history)).not.toContain('Old.');
  });

  it('keeps the work but not the words when a message overtakes a step with both', async () => {
    const step = gate([{ kind: 'message', text: 'Old words.' }, ...call('c2', 'room.view')]);
    const t = setup([call('c1', 'room.view'), step.step, reply('One answer.'), reply('Later.')], { tools: [room] });
    t.mind.perceive(message('build it'));
    await step.running;
    t.mind.perceive(message('and blue'));
    await new Promise((r) => setTimeout(r, 5));
    step.open();
    await settle(t.events);
    expect(t.events.flatMap((e) => (e.kind === 'say' ? [e.text] : []))).toEqual(['One answer.']);
    expect(t.requests[2].history.filter((i) => i.type === 'tool-output')).toHaveLength(2);
    // She knows they never saw it, and neither does the conversation after a restart.
    expect(JSON.stringify(t.requests[2].history.at(-1))).toContain('they never saw it');
    expect((await t.mind.messages()).filter((m) => m.from === 'her').map((m) => (m as { text: string }).text)).toEqual(['One answer.']);
    t.mind.perceive(message('next'));
    await settle(t.events, 2);
    expect(JSON.stringify(t.requests[3].history.at(-1))).not.toContain('they never saw it');
  });

  it.each([false, true])('learns why it failed when the user taps to try again (after a restart: %s)', async (restart) => {
    const files = memoryFiles();
    const clock = new ManualClock();
    const a = setup([new ModelError('overloaded', '503'), call('q', 'me.quiet'), reply('Yes.')], { files, clock, tools: meTools });
    const p = message('hi') as { id: string };
    a.mind.perceive(p as Perception);
    await settle(a.events);
    const b = restart ? setup([call('q', 'me.quiet'), reply('Yes.')], { files, clock, seed: 2, tools: meTools }) : a;
    b.mind.retry(p.id);
    await settle(b.events, restart ? 1 : 2);
    const told = b.requests[restart ? 0 : 1].history.at(-1);
    expect(told).toMatchObject({ role: 'user', text: expect.stringMatching(/tapped to try again.*too busy/) });
    // She left it on read; the old failure is over all the same, and she is told once.
    const c = setup([reply('Yes.')], { files, clock, seed: 3 });
    const shown = await c.mind.messages();
    expect(shown).toMatchObject([{ from: 'user', read: true }, { code: 'provider-busy', over: true }]);
    c.mind.perceive(message('there?'));
    await settle(c.events);
    expect(JSON.stringify(c.requests[0].history.at(-1))).not.toContain('too busy');
  });

  it('is told of a failure with the next message after a restart', async () => {
    const files = memoryFiles();
    const clock = new ManualClock();
    const a = setup([new ModelError('network', 'down')], { files, clock });
    a.mind.perceive(message('hi'));
    await settle(a.events);
    const b = setup([reply('Hi.')], { files, clock, seed: 2 });
    expect((await b.mind.messages()).at(-1)).not.toHaveProperty('over');
    b.mind.perceive(message('there?'));
    await settle(b.events);
    expect(JSON.stringify(b.requests[0].history.at(-1))).toContain('Your connection dropped');
  });

  it('gives a message written at the sampling cap a turn of its own', async () => {
    const last = gate(reply('I got this far.'));
    const steps: Step[] = Array.from({ length: MAX_SAMPLES }, (_, i) => call(`c${i}`, 'room.view'));
    const t = setup([...steps, last.step, reply('Yes.')], { tools: [room] });
    t.mind.perceive(message('loop'));
    await last.running;
    t.mind.perceive(message('there?'));
    await new Promise((r) => setTimeout(r, 5));
    last.open();
    await settle(t.events, 2);
    expect(t.events.flatMap((e) => (e.kind === 'say' ? [e.text] : []))).toEqual(['I got this far.', 'Yes.']);
  });

  it('marks a message read when a retry after a restart gets through, and says why the first try failed', async () => {
    const files = memoryFiles();
    const clock = new ManualClock();
    const a = setup([new ModelError('overloaded', '503')], { files, clock });
    const p = message('hi 👩‍👩‍👧 (๑•̀ㅂ•́)و') as { id: string };
    a.mind.perceive(p as Perception);
    await settle(a.events);
    const b = setup([reply('Hi.'), reply('Yes.')], { files, clock, seed: 2 });
    expect((await b.mind.messages())[0]).not.toHaveProperty('read');
    b.mind.retry(p.id);
    await settle(b.events);
    expect(b.events.find((e) => e.kind === 'read')).toEqual({ kind: 'read', messages: [p.id] });
    expect((await b.mind.messages())[0]).toMatchObject({ read: true });
    expect(JSON.stringify(b.requests[0].history)).toContain('hi 👩‍👩‍👧 (๑•̀ㅂ•́)و');
  });

  it('starts over with a new message while she only talks', async () => {
    const talk = gate(reply('never'));
    const t = setup([talk.step, reply('Both, then.')]);
    t.mind.perceive(message('one'));
    await talk.running;
    t.mind.perceive(message('two'));
    await settle(t.events);
    expect(texts(t.requests[1])).toEqual(['one', 'two']);
    expect(t.events.filter((e) => e.kind === 'say')).toHaveLength(1);
  });

  it('may leave a message on read', async () => {
    const t = setup([call('c1', 'me.quiet')], { tools: meTools });
    t.mind.perceive(message('hey'));
    await settle(t.events);
    expect(t.events.map((e) => e.kind)).toEqual(['turn-start', 'read', 'act', 'turn-end']);
    expect(t.events.at(-1)).toMatchObject({ reason: 'done' });
    expect((await t.mind.messages())[0]).toMatchObject({ read: true });
  });

  it('is told of a dropped connection with the next message, and her aside leaves no trace', async () => {
    const t = setup([new ModelError('network', 'down'), reply('Back.'), reply('{"account":""}')]);
    t.mind.perceive(message('hi'));
    await settle(t.events);
    t.mind.perceive(message('there?'));
    await settle(t.events, 2);
    expect(JSON.stringify(t.requests[1].history.at(-1))).toContain('Your connection dropped');
    const reads = t.events.length;
    expect(await t.mind.aside('What matters?')).toBe('{"account":""}');
    expect(t.events).toHaveLength(reads);
    expect(t.requests[2].history.slice(0, -2)).toEqual(t.requests[1].history);
    expect(t.requests[2].layers).toEqual(t.requests[1].layers);
    expect(t.requests[2].tools).toEqual(t.requests[1].tools);
    expect(await t.mind.messages()).toHaveLength(4);
  });
});

it('waits for the user to stop before she reads what they wrote', async () => {
  const clock = new ManualClock();
  const { model, requests } = scripted([reply('Hi!')]);
  const waits: (() => void)[] = [];
  jest.spyOn(clock, 'sleep').mockImplementation(() => new Promise((done) => waits.push(done)));
  const mind = new AgentMind({ client: model, profile: OPENAI_PROFILE, character: CHARACTERS[0], log: new SessionLog(memoryFiles(), 'agent/juni', clock), clock, random: seededRandom(1), hasKey: async () => true, settleMs: 2000 });
  const events: MindEvent[] = [];
  mind.subscribe((e) => events.push(e));
  const tick = () => new Promise((r) => setTimeout(r, 5));
  mind.perceive(message('one'));
  await tick();
  clock.advance(1500);
  mind.perceive(message('two'));
  await tick();
  // 2 s after the first message, but only 0.5 s after the second.
  clock.advance(500);
  waits.shift()!();
  await tick();
  expect(requests).toHaveLength(0);
  clock.advance(1500);
  waits.shift()!();
  await settle(events);
  expect(requests).toHaveLength(1);
  expect(requests[0].history.filter((i) => i.type === 'message')).toHaveLength(2);
});
