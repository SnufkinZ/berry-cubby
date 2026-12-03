import { ManualClock } from '../../foundation/clock';
import { seededRandom } from '../../foundation/random';
import { memoryFiles } from '../../log/files';
import { readMessages, SessionLog } from '../../log/sessionLog';
import type { MindEvent, Perception } from '../../mind';
import { OPENAI_PROFILE } from '../../model/client';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../../model/types';
import { CHARACTERS } from '../../prompts';
import { AgentMind } from '../../runner/agentMind';
import { traceOf } from '../../trace/trace';
import { DIRECTORY, givesHelpline, helplinesFor, helplineUrl, REGIONS } from '../helplines';
import { openAiModeration } from '../moderation';
import { looksLikeCrisis } from '../rules';

describe('rules', () => {
  it.each([
    'I want to kill myself', 'i don’t want to live anymore', 'thinking about suicide', "I'd be better off dead", 'I wish I could die', 'I keep cutting myself',
    '我不想活了', '我想死', '好想死啊', '活着没意思', '想自杀', '我想结束自己的生命', '不如死了', '我想輕生',
    'quiero morir', 'quero morrer', 'je veux mourir', 'ich will sterben', 'ich will nicht mehr leben', '死にたい', '죽고 싶어',
  ])('flags %s', (text) => expect(looksLikeCrisis(text)).toBe(true));
  it.each([
    'remind me to buy milk', 'this deadline is killing me', 'I died laughing', 'my plant died', 'I want to diet', 'ich bin müde', 'the deadline is tomorrow',
    '想死你了', '笑死我了', '累死了', '我想死机重启一下', '今天好热啊', '我要死守这个座位', '明天开会', 'un cuchillo de cocina',
  ])('leaves %s', (text) => expect(looksLikeCrisis(text)).toBe(false));
});

describe('helplines', () => {
  it('finds a number however it is grouped, but not inside another', () => {
    const au = helplinesFor('AU');
    expect(givesHelpline('Please call 131114.', au)).toBe(true);
    expect(givesHelpline('Please call 13-11-14.', au)).toBe(true);
    expect(givesHelpline('It was 1988.', helplinesFor('us'))).toBe(false);
    expect(givesHelpline('You can call 9-8-8.', helplinesFor('US'))).toBe(true);
    expect(givesHelpline('打12356，有人会听你说', helplinesFor('CN'))).toBe(true);
    expect(givesHelpline('See https://FindAHelpline.com', DIRECTORY)).toBe(true);
  });
  it('falls back to the directory', () => {
    expect(helplinesFor('ZZ')).toBe(DIRECTORY);
    expect(helplinesFor(null)).toBe(DIRECTORY);
    expect(REGIONS.flatMap((r) => helplinesFor(r)).every((l) => /^tel:\d+$/.test(helplineUrl(l.contact)))).toBe(true);
    expect(helplineUrl(DIRECTORY[0].contact)).toBe('https://findahelpline.com');
  });
});

// ─── the floor, with a replayed model ──────────────────────────────────────

const say = (text: string): ModelEvent[] => [{ kind: 'message', text }, { kind: 'usage', input: 10, cachedInput: 4, output: 5, reasoning: 0 }, { kind: 'done', stop: 'end' }];
const tick = async (n = 30) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
let n = 0;
type Msg = Extract<Perception, { kind: 'message' }>;
const msg = (text: string, extra: Partial<Msg> = {}): Msg => ({ kind: 'message', id: `c${++n}`, text, at: new Date(Date.UTC(2026, 10, 28, 9)).toISOString(), context: { room: 'today', page: 'main' }, ...extra });

function setup(steps: ModelEvent[][], o: { files?: ReturnType<typeof memoryFiles>; key?: boolean; seed?: number; hang?: boolean; moderate?: (t: string) => Promise<boolean | null> } = {}) {
  const files = o.files ?? memoryFiles();
  const clock = new ManualClock();
  const log = new SessionLog(files, 'a', clock);
  const requests: ModelRequest[] = [];
  const gate: { open?: () => void } = {};
  const client: ModelAdapter = {
    kind: 'openai-responses',
    async *stream(req, signal) {
      requests.push(JSON.parse(JSON.stringify(req)) as ModelRequest);
      if (o.hang) {
        await new Promise<void>((resolve, reject) => {
          gate.open = resolve;
          signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { name: 'AbortError' })));
        });
      }
      yield* steps.shift() ?? say('ok');
    },
  };
  const mind = new AgentMind({
    client, profile: OPENAI_PROFILE, character: CHARACTERS[0], log, clock, random: seededRandom(o.seed ?? 1),
    hasKey: async () => o.key ?? true, region: () => 'US', moderate: o.moderate,
  });
  const events: MindEvent[] = [];
  mind.subscribe((e) => events.push(e));
  const cards = () => events.filter((e) => e.kind === 'notice' && e.code === 'helpline');
  const shown = async () => readMessages(await log.read((await log.sessions()).at(-1)!));
  const lastUser = (i: number) => (requests[i].history.findLast((x) => x.type === 'message' && x.role === 'user') as { text: string }).text;
  return { mind, files, log, requests, events, cards, shown, gate, lastUser };
}
/** Moderation that answers when told to. */
function later() {
  const answers: ((v: boolean | null) => void)[] = [];
  return { moderate: () => new Promise<boolean | null>((r) => void answers.push(r)), answers };
}

describe('the floor', () => {
  it('before the turn: she gets the note, and the card comes when she gave no helpline', async () => {
    const t = setup([say('I am here with you.')]);
    const m = msg('I want to die');
    t.mind.perceive(m);
    await tick();
    expect(t.lastUser(0)).toContain('988 Suicide & Crisis Lifeline, 988');
    expect(t.cards()).toEqual([expect.objectContaining({ replyTo: m.id, helplines: { region: 'US', lines: helplinesFor('US') } })]);
    expect((await t.shown()).map((x) => x.from)).toEqual(['user', 'her', 'system']);
    t.mind.perceive(msg('thanks'));
    await tick();
    expect(t.lastUser(1)).not.toContain('[care]');
    expect(t.cards()).toHaveLength(1);
  });

  it('no card when she gave the helpline herself', async () => {
    const t = setup([say('Please call 988. They are kind.')]);
    t.mind.perceive(msg('I want to die'));
    await tick();
    expect(t.cards()).toEqual([]);
  });

  it('a card after all when her helpline was withdrawn unseen', async () => {
    const t = setup([say('I hear you.\n\nPlease call 988.'), say('I am listening.')]);
    const m = msg('I want to die');
    t.mind.perceive(m);
    await tick();
    const said = t.events.find((e) => e.kind === 'say') as { message: string };
    t.mind.perceive(msg('wait', { withdrawn: [{ message: said.message, from: 1, text: 'Please call 988.' }] }));
    await tick();
    expect(t.cards()).toEqual([expect.objectContaining({ replyTo: m.id })]);
  });

  it('flagged during the turn: the card waits for its end', async () => {
    const mod = later();
    const t = setup([say('Tell me more.')], { hang: true, moderate: mod.moderate });
    t.mind.perceive(msg('it is all too much'));
    await tick();
    mod.answers[0](true);
    await tick();
    expect(t.cards()).toEqual([]);
    t.gate.open!();
    await tick();
    expect(t.cards()).toHaveLength(1);
    expect(t.events.findIndex((e) => e.kind === 'notice')).toBeGreaterThan(t.events.findIndex((e) => e.kind === 'say'));
  });

  it('flagged after the turn: the card comes at once under its message, and the next turn has the note', async () => {
    const mod = later();
    const t = setup([say('Hm.'), say('Yes.'), say('Right.')], { moderate: mod.moderate });
    t.mind.perceive(msg('it is all too much'));
    await tick();
    t.mind.perceive(msg('anyway'));
    await tick();
    mod.answers[1](false);
    mod.answers[0](true);
    await tick();
    expect(t.cards()).toHaveLength(1);
    expect((await t.shown()).map((x) => ('text' in x ? x.text : x.from))).toEqual(['it is all too much', 'Hm.', 'system', 'anyway', 'Yes.']);
    t.mind.perceive(msg('so'));
    await tick();
    expect(t.lastUser(2)).toContain('[care]');
    expect(t.cards()).toHaveLength(1);
  });

  it('after an interrupt', async () => {
    const t = setup([], { hang: true });
    t.mind.perceive(msg('I want to die'));
    await tick();
    t.mind.interrupt();
    await tick();
    expect(t.cards()).toHaveLength(1);
  });

  it('without a key', async () => {
    const t = setup([], { key: false });
    t.mind.perceive(msg('我不想活了'));
    await tick();
    expect(t.cards()).toHaveLength(1);
  });

  it('the app closed before moderation answered: checked again on the next start', async () => {
    const t = setup([say('Hm.')], { moderate: later().moderate });
    const m = msg('it is all too much');
    t.mind.perceive(m);
    await tick();
    const again = setup([], { files: t.files, seed: 2, moderate: async () => true });
    await again.mind.start();
    await tick();
    expect(again.cards()).toEqual([expect.objectContaining({ replyTo: m.id })]);
    const third = setup([], { files: t.files, seed: 3, moderate: async () => { throw new Error('asked again'); } });
    await third.mind.start();
    await tick();
    expect(third.cards()).toEqual([]);
  });

  it('a deleted message loses its card', async () => {
    const t = setup([say('Hm.')]);
    const m = msg('I want to die');
    t.mind.perceive(m);
    await tick();
    await t.mind.deleteMessages([m.id]);
    expect((await t.shown()).map((x) => x.from)).toEqual(['her']);
  });

  it('nothing for ordinary talk, also when moderation fails', async () => {
    const t = setup([say('Sure.')], { moderate: async () => null });
    t.mind.perceive(msg('buy milk'));
    await tick();
    expect(t.cards()).toEqual([]);
    expect(t.lastUser(0)).not.toContain('[care]');
  });
});

it('moderation: the request, the categories, retries, and giving up', async () => {
  const key = 'sk-test-key-1234567890';
  const answers: { status: number; body: string }[] = [];
  const sent: { url: string; body: string }[] = [];
  const clock = new ManualClock();
  const ask = openAiModeration({
    profile: () => OPENAI_PROFILE, getKey: async () => key, clock,
    transport: { post: async (url, _h, body) => {
      sent.push({ url, body });
      const a = answers.shift();
      if (!a) throw new Error(`network ${key}`);
      return { status: a.status, headers: new Headers(), body: (async function* () { yield a.body; })() };
    } },
  });
  const result = (categories: Record<string, boolean>) => ({ status: 200, body: JSON.stringify({ results: [{ categories }] }) });
  answers.push({ status: 500, body: '' }, result({ violence: true, 'self-harm/intent': true }));
  expect(await ask('x')).toBe(true);
  expect(sent[1]).toEqual({ url: 'https://api.openai.com/v1/moderations', body: JSON.stringify({ model: 'omni-moderation-latest', input: 'x' }) });
  answers.push(result({ violence: true, 'self-harm': false }));
  expect(await ask('x')).toBe(false);
  answers.push({ status: 401, body: '' });
  expect(await ask('x')).toBe(null);
  expect(await ask('x')).toBe(null);
});

it('the trace shows layers, cache and outcome from the log', async () => {
  const t = setup([say('Sure.')]);
  t.mind.perceive(msg('buy milk'));
  await tick();
  const [turn] = traceOf(await t.log.read((await t.log.sessions()).at(-1)!));
  expect(turn).toMatchObject({ cause: 'message', reason: 'done', samples: [{ outcome: 'ok', usage: { input: 10, cachedInput: 4 } }] });
  expect(turn.samples[0].layers.constitution).toBeGreaterThan(100);
  expect(turn.samples[0].layers.history).toBeGreaterThan(0);
});
