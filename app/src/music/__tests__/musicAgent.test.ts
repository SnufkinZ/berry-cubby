/** What she writes and reads about music (design_music §4.2, §4.4.1, §4.7). */
import { applyOverlay } from '../../blocks/overlay';
import { manualTool } from '../../agent/tools/manual';
import { readOps } from '../../agent/tools/patchOps';
import { EMPTY_ROOM } from '../../history/emptyRoom';
import type { RoomDocument } from '../../history/types';
import * as expr from '../../template/expr';
import * as scripts from '../../template/script';
import { createHerView } from '../../view/herView';
import { RAINY_NIGHT } from './rainyNight';

const parser = { ...expr, ...scripts };

it('reads her score and wall ops, naming new scores like new nodes', () => {
  const r = readOps([
    { op: 'score.put', name: 'new.1', abc: 'C D E F |' },
    { op: 'wall.place', score: 'new.1', voice: '1', at: '1', pitch: 'G', len: '1' },
    { op: 'wall.lift', score: 'new.1', voice: '1', at: '2', pitch: 'E' },
    { op: 'score.remove', name: 'u.old.1' },
  ], 'p', parser);
  expect(r).toMatchObject({ ok: true, ops: [
    { op: 'score.put', name: 'u.p.1', abc: 'C D E F |' },
    { op: 'wall.place', score: 'u.p.1', voice: '1', at: '1', pitch: 'G', len: '1' },
    { op: 'wall.lift', score: 'u.p.1', voice: '1', at: '2', pitch: 'E' },
    { op: 'score.remove', name: 'u.old.1' },
  ] });
  expect(readOps([{ op: 'wall.place', score: 'x', voice: '1', at: '1', pitch: 'G' }], 'p', parser)).toMatchObject({ ok: false, error: expect.stringContaining('"len"') });
  expect(readOps([{ op: 'score.put', name: 'new.1' }], 'p', parser)).toMatchObject({ ok: false, error: expect.stringContaining('"abc"') });
  expect(readOps([{ op: 'score.put', name: 'rain', abc: 'C |' }], 'p', parser)).toMatchObject({ ok: false, error: expect.stringContaining('new.1') });
  // A wall may name a score made in the same change.
  expect(readOps([
    { op: 'score.put', name: 'new.1', abc: 'C |' },
    { op: 'add', parent: 'page', at: { last: true }, node: { type: 'music', id: 'new.2', props: { score: 'new.1' } } },
  ], 'p', parser)).toMatchObject({ ok: true, ops: [{}, { node: { props: { score: 'u.p.1' } } }] });
});

it('says why her hand was refused', () => {
  const room: RoomDocument = { ...EMPTY_ROOM, scores: { 'u.s.1': 'L:1/4\n|: C4 :| D4 |' } };
  const { results: [r] } = applyOverlay(room, [{ id: 'q', ops: [{ op: 'wall.place', score: 'u.s.1', voice: '1', at: '1', pitch: 'G', len: '1' }] }]);
  expect(r).toMatchObject({ ok: false, reason: 'not-allowed', detail: expect.stringContaining('inside a repeat') });
});

it('shows her each score with its loudness, and a wall’s score text on request', async () => {
  const document: RoomDocument = {
    ...EMPTY_ROOM,
    scores: { 'u.s.1': RAINY_NIGHT },
    pages: [{ name: 'main', tree: { id: 'page', type: 'page', children: [
      { id: 'u.s.2', type: 'music', props: { score: 'u.s.1' }, cell: { x: 0, y: 0, w: 30, h: 12 } },
    ] } }],
  };
  const view = createHerView({
    head: () => ({ version: 3, document }), history: () => [], provenance: () => null, pins: () => [],
    render: () => { throw Error('music needs no render'); }, records: () => ({ total: 0, items: [] }),
  });
  const list = await view.view({ room: 'song', parts: ['music'] });
  expect(list).toContain('score u.s.1 "Rainy Night": voices 1 piano, 2 violin, 3 guitar, 4 tongue, 5 drums; 28 bars');
  expect(list).toContain('walls on this page: u.s.2');
  expect(list).toMatch(/loudness dB per 4 bars:\s+1-4/);
  expect(list).toMatch(/\nlimiter /);
  expect(list).not.toContain('V:1 name=piano');
  const text = await view.view({ room: 'song', parts: ['music'], node: 'u.s.2' });
  expect(text).toContain('V:1 name=piano');
});

it('gives her a music chapter made from the instruments the checker knows', async () => {
  const { output } = await manualTool.run({ chapter: 'music' }, {} as never, {} as never);
  expect(output).toContain("piano: F#1 (^F,,,) to F#7 (^f'')");
  expect(output).toContain('tongue: only C, D, E, F, G, A, ^A, C D E F,');
  expect(output).toContain('^F,, closed hi-hat');
  expect(output).toContain('"op":"wall.place"');
});
