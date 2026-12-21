import { ManualClock } from '../../foundation/clock';
import { seededRandom } from '../../foundation/random';
import { memoryFiles } from '../../log/files';
import { readHistory, readMessages, SessionLog, withoutDeleted, type LogLine } from '../../log/sessionLog';
import type { MindEvent, Perception } from '../../mind';
import { OPENAI_PROFILE } from '../../model/client';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../../model/types';
import { CHARACTERS } from '../../prompts';
import { AgentMind } from '../../runner/agentMind';
import { compactionThreshold, dropOldestTurns, replacement, SUMMARY_PREFIX } from '../../runner/compaction';
import { memoryTools } from '../../tools/memoryTools';
import { ChatIndex } from '../chatIndex';
import { MemoryPipeline, parsePhase1, rank } from '../pipeline';
import { readDiary, readMemory } from '../snapshot';
import { MemoryStore, safePath } from '../store';

const say = (text: string): ModelEvent[] => [{ kind: 'text-delta', text }, { kind: 'message', text }, { kind: 'done', stop: 'end' }];

/** A model that answers by purpose: phase 1 JSON, phase 2 summary, diary, compaction, or chat. */
function smartModel(chat: string[] = []) {
  const requests: ModelRequest[] = [];
  const model: ModelAdapter = {
    kind: 'openai-responses',
    async *stream(req) {
      requests.push(JSON.parse(JSON.stringify(req)));
      const input = req.history.map((i) => ('text' in i ? i.text : '')).join('\n');
      const instructions = req.layers.constitution + req.layers.known;
      if (instructions.includes('Answer with JSON only')) {
        const ids = [...input.matchAll(/^\[([^\]]+)\] \S+ User: (.*)$/gm)];
        const claims = ids.filter(([, , text]) => /tea|coffee/i.test(text)).map(([, id, text]) => ({ text: `They said: ${text}`, messages: [id] }));
        yield* say(JSON.stringify({ account: ids.map(([, , t]) => `They said: ${t}`).join('\n'), recap: 'A morning chat.', claims }));
      } else if (instructions.includes('You maintain summary.md')) {
        const removed = [...input.matchAll(/^- "(.*)"$/gm)].map((m) => m[1]);
        const old = /## Current summary.md\n([\s\S]*?)\n\n## New accounts/.exec(input)?.[1] ?? '';
        const facts = [...input.matchAll(/They said: [^"\n]*/g)].map((m) => m[0]);
        const lines = [...old.split('\n').filter((l) => l.startsWith('- ')), ...facts.map((f) => `- ${f}`)].filter((l) => !removed.some((r) => l.includes(r)));
        yield* say(`## About you\n${[...new Set(lines)].join('\n')}\n## What you've asked of me\n## Open threads\n## Our history`);
      } else if (instructions.includes('Write your diary')) {
        yield* say('We had tea and talked about the week.');
      } else if (input.includes('Pause the conversation')) {
        yield* say('We talked about the week.');
      } else {
        yield* say(chat.shift() ?? 'Mm.');
      }
    },
  };
  return { model, requests };
}

function world() {
  const files = memoryFiles();
  const clock = new ManualClock(Date.UTC(2026, 10, 28, 9, 0, 0));
  const log = new SessionLog(files, 'agent/juni', clock);
  const store = new MemoryStore(files, 'agent/juni/memory', clock);
  const { model, requests } = smartModel();
  let mind: AgentMind;
  const chat = new ChatIndex(log, () => mind.currentSession());
  const pipeline = new MemoryPipeline({ log, store, client: model, profile: () => OPENAI_PROFILE, character: CHARACTERS[0], clock, currentSession: () => mind.currentSession() });
  let summary = '';
  const events: MindEvent[] = [];
  mind = new AgentMind({
    client: model,
    profile: OPENAI_PROFILE,
    character: CHARACTERS[0],
    log,
    clock,
    random: seededRandom(3),
    hasKey: async () => true,
    tools: memoryTools(store, chat),
    known: () => summary,
    onDeleted: (_ids, ref) => chat.invalidate(ref.session),
  });
  mind.subscribe((e) => events.push(e));
  let n = 0;
  const send = async (text: string) => {
    const before = events.filter((e) => e.kind === 'turn-end').length;
    const p: Perception = { kind: 'message', id: `u${++n}`, text, at: new Date(clock.now()).toISOString(), context: { room: 'chat', page: '' } };
    mind.perceive(p);
    for (let i = 0; i < 200 && events.filter((e) => e.kind === 'turn-end').length <= before; i++) await new Promise((r) => setTimeout(r, 0));
    return (p as { id: string }).id;
  };
  const refreshSummary = async () => (summary = await store.summary());
  return { files, clock, log, store, chat, pipeline, mind, send, requests, refreshSummary, client: model };
}

describe('memory store', () => {
  it('keeps her writes inside notebook/ and refuses escapes', async () => {
    const w = world();
    expect(await w.store.writeNote('notebook/names.md', 'Call them Sam.', 'replace')).toMatchObject({ ok: true });
    expect(await w.store.writeNote('notebook/names.md', 'Likes mornings.', 'append')).toMatchObject({ ok: true });
    expect(await w.store.read('notebook/names.md')).toBe('Call them Sam.\nLikes mornings.');
    for (const bad of ['summary.md', '../x.md', 'notebook/../summary.md', 'notebook/a/b.md', '/notebook/x.md']) {
      expect((await w.store.writeNote(bad, 'x', 'replace')).ok).toBe(false);
    }
    expect(safePath('notebook/./x.md')).toBeNull();
  });

  it('keeps the last 5 summary versions', async () => {
    const w = world();
    for (let i = 1; i <= 7; i++) await w.store.writeSummary(`v${i}`);
    expect(await w.store.summary()).toBe('v7');
    const dump = w.files.dump();
    expect(dump['agent/juni/memory/summary.1.md']).toBe('v6');
    expect(dump['agent/juni/memory/summary.5.md']).toBe('v2');
    expect(dump['agent/juni/memory/summary.6.md']).toBeUndefined();
  });

  it('lists only what her tools may see, and counts reads of session files', async () => {
    const w = world();
    await w.store.writeSession('s1', '# A morning chat.\n\nbody');
    await w.store.writeSummary('## About you');
    await w.store.read('sessions/s1.md');
    expect((await w.store.list()).map((f) => f.path)).toEqual(['sessions/s1.md', 'summary.md']);
    expect((await w.store.index()).s1.uses).toBe(1);
  });
});

describe('compaction', () => {
  const meta = { turn: 't', at: '2026-11-28T09:00:00.000Z', source: 'user' as const };
  it('keeps recent user messages within budget, in order, then the summary', () => {
    const history = [
      { type: 'message' as const, role: 'user' as const, text: 'x'.repeat(20_000), meta },
      { type: 'message' as const, role: 'assistant' as const, text: 'ok', meta },
      { type: 'message' as const, role: 'user' as const, text: 'second', meta },
      { type: 'message' as const, role: 'user' as const, text: 'third', meta },
    ];
    const out = replacement(history, 'We talked.', meta);
    expect(out.map((i) => ('text' in i ? i.text.slice(0, 20) : ''))).toEqual(['second', 'third', SUMMARY_PREFIX.slice(0, 20)]);
  });

  it('drops whole turns when compaction fails, never splitting a call from its output', () => {
    const at = '2026-11-28T09:00:00.000Z';
    const history = [
      { type: 'tool-call' as const, call: 'c', name: 'n', args: '{}', meta: { turn: 'a', at, source: 'her' as const } },
      { type: 'tool-output' as const, call: 'c', ok: true, output: 'o', meta: { turn: 'a', at, source: 'tool' as const } },
      { type: 'message' as const, role: 'user' as const, text: 'b', meta: { turn: 'b', at, source: 'user' as const } },
    ];
    expect(dropOldestTurns(history, (h) => h.length <= 2).map((i) => i.meta.turn)).toEqual(['b']);
  });

  it('uses the lower of 70% of the window and the cap', () => {
    expect(compactionThreshold(272_000)).toBe(60_000);
    expect(compactionThreshold(50_000)).toBe(35_000);
  });

  it('compacts a long session before sampling and writes one compaction record', async () => {
    const w = world();
    (w.mind as unknown as { o: { compactionCap: number } }).o.compactionCap = 200;
    await w.send('a'.repeat(600));
    await w.send('and now?');
    const lines = await w.log.read((await w.log.sessions())[0]);
    expect(lines.filter((l) => l.t === 'compaction').length).toBeGreaterThan(0);
    const history = readHistory(lines);
    expect(history.some((i) => i.type === 'summary')).toBe(true);
    expect(w.requests.some((r) => r.model === OPENAI_PROFILE.aux)).toBe(true);
  });
});

describe('chat search', () => {
  it('finds past messages, newest first among equals, and honours deletions', async () => {
    const w = world();
    await w.send('I love jasmine tea');
    const id = await w.send('my sister is called Ana');
    expect((await w.chat.search('jasmine')).map((h) => h.text)).toEqual(['I love jasmine tea']);
    await w.mind.deleteMessages([id]);
    expect(await w.chat.search('sister')).toEqual([]);
  });

  it('splits CJK text so single words match', async () => {
    const w = world();
    await w.send('我喜欢喝茉莉花茶');
    expect((await w.chat.search('茉莉')).length).toBe(1);
  });
});

describe('memory pipeline', () => {
  it('parses phase-1 JSON wrapped in prose', () => {
    expect(parsePhase1('Here:\n{"account":"a","recap":"r","claims":[{"text":"t","messages":["u1",3]}]}')).toEqual({
      account: 'a', recap: 'r', claims: [{ text: 't', messages: ['u1'] }],
    });
  });

  it('forgets files unused for 90 days and older than 90 days, and ranks by use', () => {
    const now = Date.UTC(2026, 10, 28);
    const old = new Date(now - 100 * 86400000).toISOString();
    const out = rank([
      { session: 'a', generatedAt: old, uses: 0 },
      { session: 'b', generatedAt: old, uses: 3, lastUsed: new Date(now - 86400000).toISOString() },
      { session: 'c', generatedAt: new Date(now).toISOString(), uses: 0 },
    ], now);
    expect(out.map((e) => e.session)).toEqual(['b', 'c']);
  });

  it('turns an ended session into an account, claims, a summary and a diary', async () => {
    const w = world();
    await w.send('I drink jasmine tea every morning');
    w.clock.advance(26 * 60 * 60 * 1000);
    await w.pipeline.trigger(true);
    const [ref] = await w.log.sessions();
    expect(await w.store.readSession(ref.session)).toMatch(/^# A morning chat\./);
    expect((await w.store.claims())[0]).toMatchObject({ text: 'They said: I drink jasmine tea every morning' });
    expect(await w.store.summary()).toContain('jasmine tea');
    expect(await w.store.hasDiary('2026-11-28')).toBe(true);
  });

  it('reads a quiet conversation into memory while it lasts, then only what came after', async () => {
    const w = world();
    const asked: string[] = [];
    const summaries: boolean[] = [];
    const answer = (ids: string[]) => JSON.stringify({ account: `About ${ids.join(' ')}.`, recap: 'Tea talk.', claims: ids.map((id) => ({ text: `claim ${id}`, messages: [id, 'made-up'] })) });
    const pipeline = new MemoryPipeline({
      log: w.log, store: w.store, client: w.client, profile: () => OPENAI_PROFILE, character: CHARACTERS[0], clock: w.clock, currentSession: () => w.mind.currentSession(),
      aside: async (q) => (asked.push(q), answer([...q.matchAll(/^\[(u\d+)\]/gm)].map((m) => m[1]))),
      onSummary: (_text, current) => void summaries.push(current),
    });
    const a = await w.send('I like tea');
    w.clock.advance(1000);
    await pipeline.note();
    expect(asked).toHaveLength(1);
    // Nothing new was said, so nothing is asked.
    await pipeline.note();
    expect(asked).toHaveLength(1);
    const b = await w.send('Green tea, really');
    w.clock.advance(1000);
    await pipeline.note();
    expect(asked[1]).toContain('Green tea');
    expect(asked[1]).not.toContain('I like tea');
    expect((await w.store.claims()).map((c) => c.messages)).toEqual([[a], [b]]);
    const [ref] = await w.log.sessions();
    expect(await w.store.readSession(ref.session)).toMatch(/^# Tea talk\.[\s\S]*About u\d+\.[\s\S]*About u\d+\./);
    // The running conversation knows this already: layer 4 may wait.
    expect(summaries).toEqual([true, true]);

    // What was said after the last quiet moment is read once the session is over, and nothing twice.
    await w.send('Bye, tea time');
    w.clock.advance(26 * 60 * 60 * 1000);
    expect(await pipeline.waiting()).toBe(1);
    await pipeline.caughtUp();
    expect(summaries.at(-1)).toBe(false);
    expect(await w.store.claims()).toHaveLength(3);
    expect(await pipeline.waiting()).toBe(0);
    const before = w.requests.length;
    await pipeline.trigger(true);
    await pipeline.trigger(true);
    expect(w.requests.filter((r, i) => i >= before && r.layers.constitution.includes('You read one conversation'))).toHaveLength(0);
  });

  it('reads the log instead when her answer in a quiet moment is no use', async () => {
    const w = world();
    const pipeline = new MemoryPipeline({
      log: w.log, store: w.store, client: w.client, profile: () => OPENAI_PROFILE, character: CHARACTERS[0], clock: w.clock, currentSession: () => w.mind.currentSession(),
      aside: async () => 'Hm?',
    });
    await w.send('I like tea');
    w.clock.advance(1000);
    await pipeline.note();
    expect((await w.store.claims())[0]).toMatchObject({ text: 'They said: I like tea' });
    expect(await w.store.summary()).toContain('tea');
  });

  it('deleting a message takes the words from the chat, not from what she already remembers', async () => {
    const w = world();
    const pref = await w.send('I hate coffee, never suggest it');
    await w.send('I like jasmine tea');
    w.clock.advance(26 * 60 * 60 * 1000);
    await w.pipeline.trigger(true);
    const before = w.requests.length;

    await w.mind.deleteMessages([pref]);
    await w.pipeline.trigger(true);

    const lines = await w.log.read((await w.log.sessions())[0]);
    expect(JSON.stringify([readMessages(lines), readHistory(lines)])).not.toContain('coffee');
    expect(await w.chat.search('coffee')).toEqual([]);
    expect(await w.store.summary()).toContain('coffee');
    expect(w.requests).toHaveLength(before);

    const { facts } = await readMemory(w.store, w.pipeline, w.log);
    expect(facts.map((f) => [f.text, f.sources.map((s) => s?.text ?? null)])).toEqual([
      ['They said: I hate coffee, never suggest it', [null]],
      ['They said: I like jasmine tea', ['I like jasmine tea']],
    ]);

    // A new session still carries the summary, and no deleted words.
    await w.refreshSummary();
    await w.send('morning!');
    const last = w.requests.filter((r) => r.layers.constitution.includes('You are a companion')).at(-1)!;
    expect(JSON.stringify(last.history)).not.toContain('coffee');
    expect(last.layers.known).toContain('coffee');
  });

  it('never learns a message deleted before the session was read, and a fully deleted session holds nothing up', async () => {
    const w = world();
    const a = await w.send('I hate coffee');
    const lines = await w.log.read((await w.log.sessions())[0]);
    await w.mind.deleteMessages([a, ...readMessages(lines).map((m) => m.id)]);
    w.clock.advance(4 * 60 * 60 * 1000);
    await w.send('I like tea');
    w.clock.advance(26 * 60 * 60 * 1000);
    expect(await w.pipeline.waiting()).toBe(1);
    await w.pipeline.trigger(true);
    expect(await w.pipeline.waiting()).toBe(0);
    expect(JSON.stringify([await w.store.summary(), await w.store.claims()])).not.toContain('coffee');
    expect(await w.store.hasDiary('2026-11-28')).toBe(true);
    const calls = w.requests.length;
    await w.pipeline.trigger(true);
    expect(w.requests).toHaveLength(calls);
  });

  it('puts a session into the summary on the next run when the summary failed', async () => {
    const w = world();
    await w.send('I drink jasmine tea');
    w.clock.advance(26 * 60 * 60 * 1000);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(w.store, 'writeSummary').mockRejectedValueOnce(new Error('disk'));
    await w.pipeline.trigger(true);
    expect((await w.store.status()).error).toBe('disk');
    expect(await w.pipeline.waiting()).toBe(1);
    await w.pipeline.trigger(true);
    expect(await w.store.summary()).toContain('jasmine tea');
    expect(await w.pipeline.waiting()).toBe(0);
    expect((await w.store.status()).error).toBeUndefined();
    warn.mockRestore();
  });

  it('writes the diary with her current prompts, and sorts memories without them', async () => {
    const files = memoryFiles();
    const clock = new ManualClock(Date.UTC(2026, 10, 28, 9, 0, 0));
    const log = new SessionLog(files, 'agent/juni', clock);
    const { model, requests } = smartModel();
    const ref = await log.open({ t: 'meta', session: 's1', character: 'juni', model: 'm', prompts: {}, at: new Date(clock.now()).toISOString() });
    await log.append(ref, { t: 'perceived', at: new Date(clock.now()).toISOString(), perception: { kind: 'message', id: 'u1', text: 'hi', at: new Date(clock.now()).toISOString(), context: { room: 'today', page: 'main' } } });
    clock.advance(26 * 60 * 60 * 1000);
    const pipeline = new MemoryPipeline({
      log, store: new MemoryStore(files, 'agent/juni/memory', clock), client: model, profile: () => OPENAI_PROFILE, character: CHARACTERS[0], clock, currentSession: () => null,
      prompts: async () => ({ constitution: 'BASE', shared: 'SHARED', card: 'CARD' }),
    });
    await pipeline.trigger(true);
    const own = requests.filter((r) => r.layers.constitution === 'BASE');
    expect(own.map((r) => r.layers.persona)).toEqual(['SHARED\nCARD']);
    expect(own[0].layers.known).toContain('Write your diary');
    expect(requests.length).toBeGreaterThan(own.length);
  });

  it('catches up on missed diary days, a few a run', async () => {
    const w = world();
    for (let i = 0; i < 5; i++) {
      await w.send(`tea ${i}`);
      w.clock.advance(24 * 60 * 60 * 1000);
    }
    const days = async () => (await readDiary(w.store)).map((d) => d.day);
    await w.pipeline.trigger(true);
    expect(await days()).toEqual(['2026-12-02', '2026-12-01', '2026-11-30']);
    await w.pipeline.trigger(true);
    expect(await days()).toHaveLength(5);
    const calls = w.requests.length;
    await w.pipeline.trigger(true);
    expect(w.requests).toHaveLength(calls);
  });

  it('takes deleted words out of a copy that leaves the device, and nothing else', async () => {
    const w = world();
    const gone = await w.send('the SECRETWORD is here');
    await w.send('I like tea');
    w.clock.advance(4 * 60 * 60 * 1000);
    await w.send('morning'); // carries the last messages over
    await w.mind.deleteMessages([gone]);
    const raw = w.files.dump();
    expect(JSON.stringify(raw)).toContain('SECRETWORD');
    const copy = withoutDeleted(raw);
    expect(JSON.stringify(copy)).not.toContain('SECRETWORD');
    expect(Object.keys(copy)).toEqual(Object.keys(raw));
    for (const ref of await w.log.sessions()) {
      const lines = (text: string) => text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as LogLine);
      expect(readMessages(lines(copy[ref.path]))).toEqual(readMessages(lines(raw[ref.path])));
    }
  });

  it('keeps how the last run went, without a key in the error', async () => {
    const w = world();
    await w.send('tea');
    w.clock.advance(26 * 60 * 60 * 1000);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const read = jest.spyOn(w.store, 'writeSession').mockRejectedValueOnce(new Error('refused sk-test-0123456789'));
    await w.pipeline.trigger(true);
    expect(await w.store.status()).toMatchObject({ error: 'refused [key]', failedAt: expect.any(String) });
    await w.pipeline.trigger(true);
    expect(await w.store.status()).toEqual({ doneAt: expect.any(String) });
    read.mockRestore();
    warn.mockRestore();
  });

  it('a simulated week produces a summary and one diary per day with sessions', async () => {
    const w = world();
    for (let day = 0; day < 7; day++) {
      await w.send(day % 2 ? 'tea again today' : 'busy day at work');
      w.clock.advance(24 * 60 * 60 * 1000);
      await w.pipeline.trigger(true);
    }
    const diaries = (await w.files.list('agent/juni/memory/diary')).length;
    expect(diaries).toBeGreaterThanOrEqual(6);
    const read = await readDiary(w.store);
    expect(read).toHaveLength(diaries);
    expect(read.map((d) => d.day)).toEqual(read.map((d) => d.day).sort().reverse());
    expect(read[0].text).toContain('We had tea');
    expect(await w.store.summary()).toContain('## About you');
    expect(Object.keys(await w.store.index())).toHaveLength(7);
  });
});
