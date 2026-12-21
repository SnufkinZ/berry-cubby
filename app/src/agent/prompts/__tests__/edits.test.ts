import AsyncStorage from '@react-native-async-storage/async-storage';

import { turnOffDebug, turnOnDebug } from '../../debug';
import { ManualClock } from '../../foundation/clock';
import { seededRandom } from '../../foundation/random';
import { memoryFiles } from '../../log/files';
import { SessionLog } from '../../log/sessionLog';
import type { MindEvent } from '../../mind';
import { OPENAI_PROFILE } from '../../model/client';
import type { ModelAdapter, ModelRequest } from '../../model/types';
import { AgentMind, type Tool } from '../../runner/agentMind';
import { traceOf } from '../../trace/trace';
import { FLOORS } from '../constitution';
import { currentTexts, PROMPT_PARTS, promptEdit, savePromptEdit, shippedText } from '../edits';
import { CHARACTERS, shippedTexts } from '../index';
import { SHARED_FLOORS } from '../shared';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const [juni, rowan] = CHARACTERS;

beforeEach(async () => {
  await turnOnDebug('1221');
  for (const c of [juni, rowan]) for (const part of PROMPT_PARTS) await savePromptEdit(part, c, null);
});

it('gives exactly the shipped texts until something is edited', async () => {
  expect(await currentTexts(juni)).toEqual(shippedTexts(juni));
  // Saving the shipped text is no edit.
  await savePromptEdit('base', juni, shippedText('base', juni));
  expect(await currentTexts(juni)).toEqual(shippedTexts(juni));
});

it('shows each paragraph on one line, and changes nothing else', () => {
  for (const c of CHARACTERS) {
    const text = shippedText('card', c);
    expect(text.split(/\s+/)).toEqual(c.card.trim().split(/\s+/));
    const kinds = (t: string) => t.split('\n').filter((l) => /^(#|>|- |$)/.test(l));
    expect(kinds(text)).toHaveLength(kinds(c.card.trim()).length);
  }
  expect(shippedText('card', juni)).toContain('You rarely say "I care about you".');
});

it('counts only in debug mode, and keeps the edit while it is off', async () => {
  await savePromptEdit('card', juni, 'You whisper.');
  expect((await currentTexts(juni)).card).toBe('You whisper.\n');
  await turnOffDebug();
  expect(await currentTexts(juni)).toEqual(shippedTexts(juni));
  await turnOnDebug('1221');
  expect((await currentTexts(juni)).card).toBe('You whisper.\n');
});

it('a card is one character’s; the shared rules and the basics are everyone’s, always with the floors', async () => {
  await savePromptEdit('card', juni, 'You whisper.');
  await savePromptEdit('shared', juni, 'Say hello.');
  await savePromptEdit('base', juni, 'You live here.');
  const texts = await currentTexts(rowan);
  expect(texts.card).toBe(rowan.card);
  expect(texts.shared).toBe(`${SHARED_FLOORS}Say hello.\n`);
  expect(texts.constitution).toBe(`You live here.\n\n${FLOORS}`);
  expect(Object.keys(texts.edited!).sort()).toEqual(['base', 'shared']);
  for (const part of PROMPT_PARTS) expect(shippedText(part, juni)).not.toMatch(/Safety floors|Service floors|Lines you never cross/);
});

it('says when the shipped text has changed since', async () => {
  await savePromptEdit('card', juni, 'You whisper.');
  expect(promptEdit('card', juni)).toEqual({ text: 'You whisper.', outdated: false });
  expect(promptEdit('card', { ...juni, card: `${juni.card}\nNew.` })).toEqual({ text: 'You whisper.', outdated: true });
});

it('keeps the old text when the new one cannot be stored', async () => {
  await savePromptEdit('card', juni, 'One.');
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('full'));
  await expect(savePromptEdit('card', juni, 'Two.')).rejects.toThrow('full');
  expect(promptEdit('card', juni)?.text).toBe('One.');
});

it('keeps both of two parts saved at once', async () => {
  await Promise.all([savePromptEdit('card', juni, 'You whisper.'), savePromptEdit('shared', juni, 'Say hello.')]);
  expect([promptEdit('card', juni)?.text, promptEdit('shared', juni)?.text]).toEqual(['You whisper.', 'Say hello.']);
  const kept = JSON.parse((await AsyncStorage.getItem('berrycubby.promptEdits'))!) as object;
  expect(Object.keys(kept).sort()).toEqual(['card:juni', 'shared']);
});

it('an edit saved during a turn counts from the next one, and the log says which turns had one', async () => {
  const requests: ModelRequest[] = [];
  const client: ModelAdapter = {
    kind: 'openai-responses',
    async *stream(req) {
      requests.push(req);
      if (requests.length === 1) {
        yield { kind: 'tool-call', call: 'c1', name: 'edit.now', args: '{}' };
        yield { kind: 'done', stop: 'tool-calls' };
        return;
      }
      yield { kind: 'message', text: 'Mm.' };
      yield { kind: 'done', stop: 'end' };
    },
  };
  const edit: Tool = {
    spec: { name: 'edit.now', description: '', parameters: { type: 'object', properties: {}, additionalProperties: false } },
    run: async () => (await savePromptEdit('card', juni, 'You whisper.'), { ok: true, output: '' }),
  };
  const clock = new ManualClock();
  const log = new SessionLog(memoryFiles(), 'agent/juni', clock);
  const mind = new AgentMind({ client, profile: OPENAI_PROFILE, character: juni, prompts: () => currentTexts(juni), log, clock, random: seededRandom(1), hasKey: async () => true, tools: [edit] });
  let ended: () => void;
  mind.subscribe((e: MindEvent) => { if (e.kind === 'turn-end') ended(); });
  const send = (id: string) => new Promise<void>((done) => {
    ended = done;
    mind.perceive({ kind: 'message', id, text: 'hi', at: new Date(clock.now()).toISOString(), context: { room: 'today', page: 'main' } });
  });
  await send('u1');
  await send('u2');
  expect(requests.map((r) => r.layers.persona.includes('You whisper.'))).toEqual([false, false, true]);
  const turns = traceOf(await log.read((await log.sessions())[0]));
  expect(turns.map((t) => Object.keys(t.edited ?? {}))).toEqual([[], ['card']]);
});
