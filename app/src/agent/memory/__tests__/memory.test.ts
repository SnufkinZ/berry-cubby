import { ManualClock } from '../../foundation/clock';
import { seededRandom } from '../../foundation/random';
import { memoryFiles } from '../../log/files';
import { readHistory, readMessages, SessionLog } from '../../log/sessionLog';
import type { MindEvent, Perception } from '../../mind';
import { OPENAI_PROFILE } from '../../model/client';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../../model/types';
import { CHARACTERS } from '../../prompts';
import { AgentMind } from '../../runner/agentMind';
import { compactionThreshold, dropOldestTurns, replacement, SUMMARY_PREFIX } from '../../runner/compaction';
import { memoryTools } from '../../tools/memoryTools';
import { ChatIndex } from '../chatIndex';
import { MemoryPipeline, parsePhase1, rank } from '../pipeline';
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
  let deletion: Promise<void> = Promise.resolve();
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
    onDeleted: (ids, ref) => {
      chat.invalidate(ref.session);
      deletion = pipeline.deleted(ids, ref);
    },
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
  return { files, clock, log, store, chat, pipeline, mind, send, requests, refreshSummary, deletion: () => deletion };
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
    expect((await w.store.claims())[0]).toMatchObject({ text: 'They said: I drink jasmine tea every morning', lost: false });
    expect(await w.store.summary()).toContain('jasmine tea');
    expect(await w.store.hasDiary('2026-11-28')).toBe(true);
  });

  it('deleting a stated preference removes it everywhere: history, search, session file, claims and summary', async () => {
    const w = world();
    const pref = await w.send('I hate coffee, never suggest it');
    await w.send('I like jasmine tea');
    w.clock.advance(26 * 60 * 60 * 1000);
    await w.pipeline.trigger(true);
    expect(await w.store.summary()).toContain('coffee');

    await w.mind.deleteMessages([pref]);
    await w.deletion();

    const [ref] = await w.log.sessions();
    const lines = await w.log.read(ref);
    const visible = JSON.stringify([readMessages(lines), readHistory(lines)]);
    expect(visible).not.toContain('coffee');
    expect(await w.chat.search('coffee')).toEqual([]);
    expect(await w.store.readSession(ref.session)).not.toContain('coffee');
    expect(JSON.stringify(await w.store.claims())).not.toContain('coffee');
    const summary = await w.store.summary();
    expect(summary).not.toContain('coffee');
    expect(summary).toContain('jasmine tea');

    // A new session carries over the last messages through the same filter.
    await w.refreshSummary();
    await w.send('morning!');
    const last = w.requests.filter((r) => r.layers.constitution.includes('You are a companion')).at(-1)!;
    expect(JSON.stringify(last.history)).not.toContain('coffee');
    expect(last.layers.known).not.toContain('coffee');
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
    expect(await w.store.summary()).toContain('## About you');
    expect(Object.keys(await w.store.index())).toHaveLength(7);
  });
});
