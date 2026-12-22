/** Pictures the user sends, and her stickers (design_agent §4.14, §4.15). */
import { inflateSync } from 'node:zlib';

import { ManualClock } from '../foundation/clock';
import { seededRandom } from '../foundation/random';
import { memoryFiles } from '../log/files';
import { readMessages, SessionLog, withoutDeleted } from '../log/sessionLog';
import { ChatIndex } from '../memory/chatIndex';
import { transcriptOf } from '../memory/pipeline';
import type { MindEvent, Perception } from '../mind';
import { buildMessagesBody } from '../model/anthropicMessages';
import { capabilityFor } from '../model/capabilities';
import { OPENAI_PROFILE } from '../model/client';
import { buildGeminiBody } from '../model/gemini';
import { buildChatBody } from '../model/openaiChat';
import { buildResponsesBody } from '../model/openaiResponses';
import type { ModelAdapter, ModelEvent, ModelRequest } from '../model/types';
import { PictureStore, type PictureRef } from '../pictures/pictures';
import { CHARACTERS } from '../prompts';
import { AgentMind } from '../runner/agentMind';
import { StickerBook } from '../stickers/book';
import { LIBRARY, StickerLibrary } from '../stickers/library';
import { pictureTools } from '../tools/pictureTools';
import { stickerTools } from '../tools/stickerTools';

const say = (text: string): ModelEvent[] => [{ kind: 'message', text }, { kind: 'done', stop: 'end' }];
const call = (name: string, args: object, id = 'c1'): ModelEvent[] => [{ kind: 'tool-call', call: id, name, args: JSON.stringify(args) }, { kind: 'done', stop: 'tool-calls' }];
const url = (n: number) => `data:image/jpeg;base64,AAA${n}`;

function setup(steps: ModelEvent[][], files = memoryFiles(), seed = 1) {
  const clock = new ManualClock();
  const log = new SessionLog(files, 'agent/juni', clock);
  const requests: ModelRequest[] = [];
  const client: ModelAdapter = {
    kind: 'openai-responses',
    async *stream(req) {
      requests.push(JSON.parse(JSON.stringify(req)));
      yield* steps.shift()!;
    },
  };
  const pictures = new PictureStore(files, 'agent/juni/pictures');
  const book = new StickerBook(files, 'agent/juni/stickers.json');
  const mind = new AgentMind({
    client, profile: OPENAI_PROFILE, character: CHARACTERS[0], log, clock, random: seededRandom(seed), hasKey: async () => true,
    pictures, tools: [...pictureTools(pictures), ...stickerTools(book)],
  });
  const events: MindEvent[] = [];
  mind.subscribe((e) => events.push(e));
  const ended = async (n: number) => {
    for (let i = 0; i < 300 && events.filter((e) => e.kind === 'turn-end').length < n; i++) await new Promise((r) => setTimeout(r, 0));
    expect(events.filter((e) => e.kind === 'turn-end')).toHaveLength(n);
  };
  return { mind, events, requests, files, log, pictures, book, clock, ended };
}

const message = (id: string, text: string, pictures?: PictureRef[]): Perception => ({
  kind: 'message', id, text, at: new Date(Date.UTC(2026, 10, 28, 9)).toISOString(), context: { room: 'chat', page: '' }, ...(pictures && { pictures }),
});
const sent = (req: ModelRequest) => req.history.flatMap((i) => (i.type === 'message' ? i.pictures ?? [] : []));

describe('pictures', () => {
  it('shows her a picture, keeps her note, and never writes the bytes into the log', async () => {
    const t = setup([
      [{ kind: 'message', text: 'What a cat.' }, ...call('picture.note', { picture: 'p_1', text: 'Their cat Momo on the red sofa' })], [{ kind: 'done', stop: 'end' }], say('Mm.'),
    ]);
    const ref = await t.pictures.add('p_1', { w: 40, h: 30, url: 'data:image/gif;base64,R0lG', still: url(1) });
    t.mind.perceive(message('u1', '', [ref]));
    await t.ended(1);
    // The model gets the still of a moving picture.
    expect(sent(t.requests[0])).toEqual([{ ...ref, url: url(1) }]);
    // Words with the note are the whole answer: nothing failed.
    expect(t.events.some((e) => e.kind === 'notice')).toBe(false);
    const lines = await t.log.read((await t.log.sessions())[0]);
    expect(JSON.stringify(lines)).not.toContain('base64');
    const [mine] = await t.mind.messages();
    expect(mine).toMatchObject({ pictures: [{ id: 'p_1', note: 'Their cat Momo on the red sofa' }] });
    // Her search and her memory know it by the note.
    expect((await new ChatIndex(t.log, () => null).search('red sofa'))[0].text).toContain('picture p_1');
    expect(transcriptOf(lines).text).toContain('Their cat Momo');
    // After a restart it is in front of her again.
    const b = setup([say('Yes.')], t.files, 2);
    b.mind.perceive(message('u2', 'cute, no?'));
    await b.ended(1);
    expect(sent(b.requests[0])).toMatchObject([{ id: 'p_1', url: url(1) }]);
  });

  it('lets older pictures give way to her notes, a few at a time', async () => {
    const t = setup(Array.from({ length: 10 }, () => say('ok')));
    for (let n = 1; n <= 9; n++) {
      t.mind.perceive(message(`u${n}`, `${n}`, [await t.pictures.add(`p_${n}`, { w: 10, h: 10, url: url(n) })]));
      await t.ended(n);
    }
    const inFront = t.requests.map((r) => sent(r).filter((p) => p.url).length);
    expect(inFront).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 4]);
    expect(sent(t.requests[8]).filter((p) => p.url).map((p) => p.id)).toEqual(['p_6', 'p_7', 'p_8', 'p_9']);
  });

  it('deletes a picture with its message, and leaves nothing of it in a copy', async () => {
    const t = setup([call('picture.note', { picture: 'p_1', text: 'A bank card' }), say('Careful with that.')]);
    t.mind.perceive(message('u1', 'look', [await t.pictures.add('p_1', { w: 10, h: 10, url: url(1) })]));
    await t.ended(1);
    await t.mind.deleteMessages(['u1']);
    expect(await t.files.list('agent/juni/pictures')).toEqual([]);
    expect(await t.pictures.read('p_1')).toBeNull();
    const copy = withoutDeleted(t.files.dump());
    expect(Object.values(copy).join('')).not.toContain('bank card');
  });

  it('deletes a message from the session that took a copy over, too', async () => {
    const t = setup([
      call('picture.note', { picture: 'p_1', text: 'A bank card' }), say('First bubble\n\nSecond bubble'), say('Morning.'),
    ]);
    const at = (x: typeof t, p: Perception) => ({ ...p, at: new Date(x.clock.now()).toISOString() }) as Perception;
    t.mind.perceive(at(t, message('u1', 'secret words', [await t.pictures.add('p_1', { w: 10, h: 10, url: url(1) })])));
    await t.ended(1);
    t.clock.advance(12 * 60 * 60 * 1000);
    t.mind.perceive(at(t, message('u2', 'morning')));
    await t.ended(2);
    expect(JSON.stringify(t.requests[2].history)).toContain('secret words');
    const [old, now] = await t.log.sessions();
    const hers = readMessages(await t.log.read(old)).filter((m) => m.from === 'her');
    // What was taken over is shown where it was said, not twice.
    expect(readMessages(await t.log.read(now)).map((m) => 'text' in m && m.text)).toEqual(['morning', 'Morning.']);

    const again = async (seed: number, ids: string[]) => {
      const x = setup([say('ok')], t.files, seed);
      x.clock.advance(t.clock.now() - x.clock.now() + seed * 60_000);
      await x.mind.messages();
      if (ids.length) await x.mind.deleteMessages(ids);
      x.mind.perceive(at(x, message(`u${seed}`, 'plain')));
      await x.ended(1);
      return JSON.stringify(x.requests[0].history);
    };
    for (const asked of [await again(3, ['u1', hers[0].id]), await again(4, [])]) {
      for (const gone of ['secret words', 'bank card', 'AAA1', 'First bubble']) expect(asked).not.toContain(gone);
      expect(asked).toContain('Second bubble');
    }
    expect(await t.log.sessions()).toHaveLength(2);
    const copy = Object.values(withoutDeleted(t.files.dump())).join('');
    for (const gone of ['secret words', 'bank card', 'First bubble']) expect(copy).not.toContain(gone);
    expect(copy).toContain('Second bubble');
  });

  it('forgets a deleted picture she had looked at again', async () => {
    const t = setup([say('Nice.'), say('Hm.'), call('picture.look', { picture: 'p_1' }), say('That one.'), say('Fine.')]);
    const at = (p: Perception) => ({ ...p, at: new Date(t.clock.now()).toISOString() }) as Perception;
    t.mind.perceive(at(message('u1', 'look', [await t.pictures.add('p_1', { w: 10, h: 10, url: url(1) })])));
    await t.ended(1);
    for (const id of ['u2', 'u3']) {
      t.clock.advance(12 * 60 * 60 * 1000);
      t.mind.perceive(at(message(id, 'hello')));
      await t.ended(Number(id[1]));
    }
    expect(JSON.stringify(t.requests[3].history)).toContain('AAA1');
    await t.mind.deleteMessages(['u1']);
    t.mind.perceive(at(message('u4', 'plain')));
    await t.ended(4);
    expect(JSON.stringify(t.requests[4].history)).not.toContain('AAA1');
  });

  it('deletes one bubble of hers, in the same session', async () => {
    const t = setup([say('First bubble\n\nSecond bubble'), say('ok')]);
    t.mind.perceive(message('u1', 'hi'));
    await t.ended(1);
    const second = (await t.mind.messages()).at(-1)!;
    await t.mind.deleteMessages([second.id]);
    t.mind.perceive(message('u2', 'plain'));
    await t.ended(2);
    expect(JSON.stringify(t.requests[1].history)).toContain('First bubble');
    expect(JSON.stringify(t.requests[1].history)).not.toContain('Second bubble');
  });

  it('looks at an old picture again, and refuses anything that is not one', async () => {
    const t = setup([]);
    await t.pictures.add('p_1', { w: 10, h: 20, url: url(1) });
    const look = pictureTools(t.pictures).find((x) => x.spec.name === 'picture.look')!;
    const run = (picture: string) => look.run({ picture }, new AbortController().signal, {} as never);
    expect(await run('p_1')).toMatchObject({ ok: true, picture: { url: url(1), w: 10, h: 20 } });
    expect(await run('../stickers.json')).toMatchObject({ ok: false });
    await expect(t.pictures.add('../x', { w: 1, h: 1, url: '' })).rejects.toThrow();
  });

  const request = (pictures: object[]): ModelRequest => ({
    model: 'm', layers: { constitution: 'c', persona: '', manual: '', known: '' }, tools: [], toolChoice: 'auto', effort: 'low', cacheKey: 'k', maxOutputTokens: 100,
    history: [{ type: 'message', role: 'user', text: 'look', pictures: pictures as never, meta: { turn: 't', at: '', source: 'user' } }],
  });

  it.each([
    ['responses', (r: ModelRequest, imageInput: boolean) => buildResponsesBody(r, { ...capabilityFor('openai-responses', 'gpt-6'), imageInput }), '"image_url":"data:image/jpeg;base64,AAA1"'],
    ['anthropic', (r: ModelRequest, imageInput: boolean) => buildMessagesBody(r, { ...capabilityFor('anthropic-messages', 'x'), imageInput }), '"media_type":"image/jpeg","data":"AAA1"'],
    ['gemini', (r: ModelRequest, imageInput: boolean) => buildGeminiBody(r, { ...capabilityFor('gemini', 'x'), imageInput }), '"mimeType":"image/jpeg","data":"AAA1"'],
    ['chat', (r: ModelRequest, imageInput: boolean) => buildChatBody(r, { ...capabilityFor('openai-chat', 'x'), imageInput }), '"image_url":{"url":"data:image/jpeg;base64,AAA1"}'],
  ])('goes to %s as an image, or as words when it cannot be shown', (_name, build, wire) => {
    const seen = JSON.stringify(build(request([{ id: 'p_1', w: 1, h: 1, url: url(1) }, { id: 'p_0', w: 1, h: 1, note: 'a hill' }]), true));
    expect(seen).toContain(wire);
    expect(seen).toContain('[They sent picture p_1]');
    expect(seen).toContain('Your note: a hill');
    const blind = JSON.stringify(build(request([{ id: 'p_1', w: 1, h: 1, url: url(1) }]), false));
    expect(blind).not.toContain('AAA1');
    expect(blind).toContain('you cannot see pictures');
  });

  it('knows a model that sees by its name', () => {
    const sees = (m: string) => capabilityFor('openai-chat', m).imageInput;
    expect(['qwen3-vl-plus', 'qwen-vl-max', 'glm-4.5v', 'gpt-4o', 'llama3.2-vision', 'qwen3-omni-flash', 'kimi-k2.5'].filter((m) => !sees(m))).toEqual([]);
    expect(['deepseek-chat', 'glm-4.6', 'qwen3-max', 'kimi-k2-turbo', 'evl-1'].filter(sees)).toEqual([]);
  });
});

describe('stickers', () => {
  const art = { legend: { a: 'wool:cream', b: 'wool:berry' }, drawings: [['ab', 'ba'], ['ba', 'ab']] };

  it('draws one, sees it, sends it as a message of its own, and finds it again after a restart', async () => {
    const t = setup([
      call('sticker.draw', { name: 'shy cat', feeling: 'when teased', fps: 4, ...art }), call('sticker.send', { name: 'shy cat' }, 'c2'), [{ kind: 'done', stop: 'end' }], say('ok'),
    ]);
    t.mind.perceive(message('u1', 'you are cute'));
    await t.ended(1);
    const drawn = t.requests[1].history.at(-1) as { picture: { url: string; w: number; h: number } };
    const png = Buffer.from(drawn.picture.url.split(',')[1], 'base64');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([drawn.picture.w, drawn.picture.h]);
    expect(inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))).toHaveLength(drawn.picture.h * (1 + drawn.picture.w * 4));
    expect(t.events.find((e) => e.kind === 'sticker')).toMatchObject({ sticker: { name: 'shy cat', art: { frames: { fps: 4 } } } });
    // A sticker alone is an answer.
    expect(t.events.some((e) => e.kind === 'notice')).toBe(false);
    expect(t.requests).toHaveLength(3);
    await t.book.remove('shy cat');
    const shown = await setup([], t.files, 2).mind.messages();
    expect(shown.at(-1)).toMatchObject({ from: 'her', text: '', sticker: { name: 'shy cat' } });
    expect(transcriptOf(await t.log.read((await t.log.sessions())[0])).text).toContain('[sticker: shy cat]');
  });

  it('does not send one after a message that came first', async () => {
    const t = setup([call('sticker.send', { name: 'x' }), say('Yes?')]);
    const find = t.book.find;
    // It comes while she looks for the sticker.
    t.book.find = async (name) => {
      t.mind.perceive(message('u2', 'wait'));
      return find(name);
    };
    await t.book.put({ name: 'x', feeling: '', art: { grain: 'block', base: [{ w: 1, h: 1, legend: { a: 'wool:cream' }, rows: ['a'] }] } });
    t.mind.perceive(message('u1', 'hi'));
    await t.ended(1);
    expect(t.events.some((e) => e.kind === 'sticker')).toBe(false);
    expect(JSON.stringify(t.requests[1].history)).toContain('they wrote first');
  });

  it('takes a sticker out of view when the user wrote over it or deleted it', () => {
    const at = '2026-11-28T09:00:00.000Z';
    const line = { t: 'sticker', at, turn: 't', message: 'm', sticker: { name: 'x', art: { grain: 'block', base: [] } } } as const;
    expect(readMessages([line as never])).toHaveLength(1);
    expect(readMessages([line as never, { t: 'withdrawn', at, withdrawn: [{ message: 'm', from: 0, text: '' }] }])).toHaveLength(0);
    expect(readMessages([line as never, { t: 'deleted', at, ids: ['m#0'] }])).toHaveLength(0);
  });

  it.each([
    [{ ...art, legend: { a: 'wol:cream', b: 'wool:berry' } }, /Nearest: .*wool:cream/],
    [{ ...art, drawings: [['ab', 'b']] }, /row 2 has 1 characters/],
    [{ ...art, drawings: [['ab', 'ba'], ['ab']] }, /Drawing 2/],
    [{ ...art, drawings: [['..', '..']] }, /empty/],
    [{ ...art, drawings: [['a'.repeat(33)]] }, /33×1/],
    [{ ...art, drawings: [['ax', 'ba']] }, /not in the legend/],
    [{ ...art, drawings: [] }, /1 to 12/],
  ])('says what is wrong with a drawing (%#)', async (bad, why) => {
    const book = new StickerBook(memoryFiles(), 's.json');
    const result = await stickerTools(book)[0].run({ name: 'x', feeling: '', ...bad }, new AbortController().signal, {} as never);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(why);
    expect(await book.list()).toEqual([]);
  });
});

describe('the stickers the user keeps', () => {
  const art = (block: string) => ({ grain: 'block' as const, base: [{ w: 1, h: 1, legend: { a: block }, rows: ['a'] }] });
  const hers = (block = 'wool:berry') => ({ kind: 'sticker' as const, sticker: { name: 'shy cat', art: art(block), by: 'juni', byName: 'Juni' } });

  it('are copies of their own, each once, newest first, and still there after a restart', async () => {
    const files = memoryFiles();
    let n = 0;
    const open = () => new StickerLibrary(files, 'agent/library', () => `k${++n}`);
    const library = open();
    const gif = { kind: 'picture' as const, picture: { w: 1, h: 1, url: 'data:image/gif;base64,R0lG', still: url(1) } };
    // Two taps at once keep one.
    expect(await Promise.all([library.add(hers()), library.add(hers()), library.add(gif)])).toEqual(['kept', 'already', 'kept']);
    // Redrawn, it is another.
    expect(await library.add(hers('wool:cream'))).toBe('kept');
    const list = await open().list();
    expect(list.map((k) => k.kind)).toEqual(['sticker', 'picture', 'sticker']);
    expect(list[1]).toMatchObject(gif);
    await library.remove(list[1].id);
    expect((await open().list()).map((k) => k.kind)).toEqual(['sticker', 'sticker']);
    expect(await files.list('agent/library')).toHaveLength(3);
    for (let i = 2; i < LIBRARY; i++) await library.add(hers(`b${i}`));
    expect(await library.add(hers('one more'))).toBe('full');
  });

  it('reach her by name, with whose they are, and leave with their message', async () => {
    const t = setup([say('That is mine!'), say('Whose is that?'), say('ok')]);
    const send = (id: string, by: string, byName: string) => t.mind.perceive({ ...message(id, ''), sticker: { ...hers().sticker, by, byName } } as Perception);
    send('u1', 'juni', 'Juni');
    await t.ended(1);
    expect(JSON.stringify(t.requests[0].history)).toContain('They sent your own sticker \\"shy cat\\"');
    send('u2', 'bree', 'Bree');
    await t.ended(2);
    expect(JSON.stringify(t.requests[1].history)).toContain('a sticker Bree drew, \\"shy cat\\"');
    const [ref] = await t.log.sessions();
    expect((await t.mind.messages())[0]).toMatchObject({ from: 'user', sticker: { name: 'shy cat' } });
    expect(transcriptOf(await t.log.read(ref)).text).toContain('[sticker: shy cat]');
    await t.mind.deleteMessages(['u1', 'u2']);
    t.mind.perceive(message('u3', 'plain'));
    await t.ended(3);
    expect(JSON.stringify(t.requests[2].history)).not.toContain('shy cat');
    expect(Object.values(withoutDeleted(t.files.dump())).join('')).not.toContain('shy cat');
  });
});
