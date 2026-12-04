import { requestTokens } from '../../runner/compaction';
import { buildResponsesBody } from '../../model/openaiResponses';
import { capabilityFor } from '../../model/capabilities';
import type { ModelRequest, Picture } from '../../model/types';

const meta = { turn: 't', at: '', source: 'tool' as const };
const request = (picture?: Picture): ModelRequest => ({
  model: 'gpt-6', layers: { constitution: '', persona: '', manual: '', known: '' },
  history: [{ type: 'tool-output', call: 'c', ok: true, output: 'Seen.', ...(picture && { picture }), meta }],
  tools: [], toolChoice: 'auto', effort: 'low', cacheKey: 'k', maxOutputTokens: 1,
});
const output = (picture: Picture, model: string) =>
  (buildResponsesBody(request(picture), capabilityFor('openai-responses', model)).input as { output: unknown }[])[0].output;

it('sends a picture beside its text, and says when it is gone', () => {
  const held = { url: 'data:image/jpeg;base64,AA', w: 64, h: 33 };
  expect(output(held, 'gpt-6')).toEqual([{ type: 'input_text', text: 'Seen.' }, { type: 'input_image', image_url: held.url, detail: 'high' }]);
  const gone = 'Seen.\n[The picture is no longer here.]';
  expect(output({ w: 64, h: 33 }, 'gpt-6')).toBe(gone);
  expect(output(held, 'unknown-model')).toBe(gone);
});

it('counts a held picture by its patches', () => {
  const none = requestTokens(request());
  expect(requestTokens(request({ url: 'data:,', w: 64, h: 33 })) - none).toBe(5);
  expect(requestTokens(request({ w: 64, h: 33 }))).toBe(none);
});
