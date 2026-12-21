/** Spike: her inner voice never reaches what she says. */
import { personaLayer, shippedTexts } from '../../prompts';
import { juni } from '../../prompts/characters/juni';
import { SAY_SPEC, withInnerVoice } from '../innerVoice';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../types';

async function run(events: ModelEvent[], tools = [{ name: 'room.view', description: '', parameters: {} }]) {
  const thoughts: string[] = [];
  const seen: ModelRequest[] = [];
  const model: ModelAdapter = {
    kind: 'openai-responses',
    async *stream(req) {
      seen.push(req);
      yield* events;
    },
  };
  const out: ModelEvent[] = [];
  for await (const e of withInnerVoice(model, (t) => thoughts.push(t)).stream({ tools } as unknown as ModelRequest, new AbortController().signal)) out.push(e);
  return { thoughts, out, tools: seen[0].tools.map((t) => t.name) };
}

const say = (thought: string, words: string): ModelEvent => ({ kind: 'tool-call', call: 'c1', name: 'say', args: JSON.stringify({ thought, words }) });

it('turns a say call into her words, keeps the thought apart, and ends the turn', async () => {
  const { thoughts, out, tools } = await run([say('Six. Fine.', 'Oh. Six.'), { kind: 'done', stop: 'tool-calls' }]);
  expect(tools).toEqual(['room.view', SAY_SPEC.name]);
  expect(thoughts).toEqual(['Six. Fine.']);
  expect(out).toEqual([{ kind: 'message', text: 'Oh. Six.' }, { kind: 'done', stop: 'end' }]);
});

it('leaves her other tools and plain words as they come', async () => {
  const { out } = await run([{ kind: 'tool-call', call: 'c2', name: 'room.view', args: '{}' }, { kind: 'done', stop: 'tool-calls' }]);
  expect(out.map((e) => e.kind)).toEqual(['tool-call', 'done']);
  expect(out[1]).toEqual({ kind: 'done', stop: 'tool-calls' });
});

it('offers no say tool in a turn without tools', async () => {
  const { tools } = await run([{ kind: 'message', text: 'Hi' }, { kind: 'done', stop: 'end' }], []);
  expect(tools).toEqual([]);
});

it('shows the thoughts in her examples only when she has an inner voice', () => {
  expect(personaLayer(shippedTexts(juni))).not.toContain('<thought>');
  expect(personaLayer(shippedTexts(juni), true)).toContain('<thought>');
});
