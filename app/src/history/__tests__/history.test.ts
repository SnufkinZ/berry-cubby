import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { StructuralPatch } from '../../blocks/overlay';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { DataStore } from '../../data/store';
import { RoomHistory } from '../RoomHistory';
import { canonical, formatOne, hashObject } from '../objects';
import type { Differences, RoomDocument } from '../types';

const cell = { x: 0, y: 0, w: 2, h: 2 };
const document: RoomDocument = {
  script: '',
  pages: [
    {
      name: 'main',
      tree: {
        type: 'column',
        id: 'root',
        children: [
          {
            type: 'canvas',
            id: 'canvas',
            children: [
              { type: 'art', id: 'lamp', cell, props: { name: 'light' } },
              { type: 'art', id: 'clock', cell },
            ],
          },
          { type: 'text', id: 'title', text: ['Today'] },
        ],
      },
    },
  ],
  arts: { light: { grain: 'block', base: [] } },
};
const room = 'today';
const init = { room, pinnable: true, blueprint: { id: 'official', hash: 'original', document } };
function fixture(path?: string) {
  const db = testDatabase(path);
  const store = new DataStore(() => db.connection);
  const h = new RoomHistory(store);
  const create = () => h.create(init);
  const change = (id: string, ops: StructuralPatch['ops'] = [], actor: 'user' | 'her' = 'user') =>
    h.change({ room, base: h.head(room).version, actor, size: 'small', patch: { id, ops } });
  const step = (request: string, expect: number, base = h.head(room).version) => ({
    room,
    base,
    request,
    expect,
    actor: 'user' as const,
    size: 'small' as const,
  });
  return { ...db, store, h, create, change, step };
}
it('appends immutable steps, handles notice retries, saved layouts and stale base/expect independently', () => {
  const f = fixture(),
    { h, change, step } = f;
  const events: number[] = [];
  const off = h.onChange((_, e) => events.push(e.version));
  f.create();
  const ops: StructuralPatch['ops'] = [{ op: 'move', node: 'lamp', at: { cell } }];
  expect(change('p', ops)).toEqual({ ok: true, version: 2 });
  expect(change('p', ops)).toEqual({ ok: true, version: 2 });
  expect(change('p')).toMatchObject({ reason: 'duplicate' });
  const second = h.head(room).document;
  const { id } = h.saveLayout({ room, name: 'calm' });
  expect(h.undo(step('bad', 1))).toMatchObject({ reason: 'stale' });
  expect(h.outcome({ room, undo: 2 })).toEqual(document);
  expect(h.undo({ ...step('u', 2), actor: 'her' })).toEqual({ ok: true, version: 3 });
  expect(h.redo(step('r', 2))).toEqual({ ok: true, version: 4 });
  expect(h.head(room).document).toEqual(second);
  expect(h.undo(step('bad', 2, 2))).toMatchObject({ reason: 'stale' });
  h.undo(step('u2', 2));
  change('other', [{ op: 'text', node: 'title', text: ['week'] }]);
  expect(h.redo(step('late', 2))).toMatchObject({ reason: 'nothing' });
  expect(h.restore({ room, request: 'restore', to: { layout: id } })).toEqual({ ok: true, version: 7 });
  expect(h.head(room).document).toEqual(second);
  h.deleteLayout(id);
  expect(h.history(room, 6)[0].source).toBe(2);
  expect(h.restore({ room, request: 'restore', to: { layout: id } })).toEqual({ ok: true, version: 7 });
  h.undo(step('u3', 7));
  expect(h.head(room).document.pages[0].tree.children![1].text).toEqual(['week']);
  expect(h.restore({ room, request: 'unknown', to: { layout: id } })).toMatchObject({
    reason: 'unknown-target',
  });
  off();
  change('last');
  expect(events).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(h.history(room, 7).map((e) => e.version)).toEqual([8, 9]);
  f.close();
});
it('compares overlap, ancestors, flow order, referenced art and dormant pins using the outcome tree', () => {
  const f = fixture(),
    { h, change, step } = f;
  f.create();
  h.pin({ room, node: 'lamp', pinned: true });
  for (const ops of [
    [{ op: 'move', node: 'lamp', at: { cell } }],
    [{ op: 'hide', node: 'canvas', hidden: true }],
    [{ op: 'art.put', name: 'light', art: { grain: 'half', base: [] } }],
    [{ op: 'move', node: 'title', at: { first: true } }],
  ] as StructuralPatch['ops'][])
    expect(change('attempt', ops, 'her')).toEqual({ ok: false, reason: 'pinned', nodes: ['lamp'] });
  expect(change('text', [{ op: 'text', node: 'title', text: ['longer'] }], 'her').ok).toBe(true);
  expect(change('rotate', [{ op: 'move', node: 'lamp', at: { cell } }]).ok).toBe(true);
  expect(h.changedSince(room, 2).nodes.sort()).toEqual(['clock', 'lamp']);
  expect(h.provenance(room, 'clock')).toMatchObject({
    created: 'blueprint',
    lastChanged: { version: 3, actor: 'user' },
  });
  change('remove', [{ op: 'remove', node: 'lamp' }]);
  expect(h.undo({ ...step('blocked', 4), actor: 'her' })).toMatchObject({ reason: 'pinned' });
  expect(h.undo(step('user', 4)).ok).toBe(true);
  h.pin({ room, node: 'lamp', pinned: false });
  expect(change('attempt', [{ op: 'hide', node: 'lamp', hidden: true }], 'her').ok).toBe(true);
  h.create({ ...init, room: 'me', pinnable: false });
  expect(h.pin({ room: 'me', node: 'lamp', pinned: true })).toEqual({ ok: false, reason: 'not-allowed' });
  f.close();
});
it('records only accepted requests and attributes an undo of her addition to the user', () => {
  const f = fixture(),
    { h, change, step } = f;
  f.create();
  const request = {
    room,
    actor: 'her' as const,
    base: 1,
    size: 'major' as const,
    patch: {
      id: 'p',
      ops: [
        {
          op: 'add' as const,
          parent: 'root',
          at: { last: true as const },
          node: { id: 'u.p.1', type: 'text' },
        },
      ],
    },
  };
  expect(h.change(request)).toMatchObject({ reason: 'needs-consent' });
  change('other');
  expect(h.change({ ...request, consent: true })).toMatchObject({ reason: 'stale', head: 2 });
  expect(h.change({ ...request, base: 2, consent: true })).toEqual({ ok: true, version: 3 });
  expect(h.provenance(room, 'u.p.1').created).toMatchObject({ version: 3, actor: 'her' });
  h.undo(step('undo', 3));
  expect(h.history(room, 3)[0]).toMatchObject({ actor: 'user', affectsHers: true });
  expect(change('fail', [{ op: 'remove', node: 'no' }])).toMatchObject({
    reason: 'apply',
    op: 0,
    failure: 'missing-target',
  });
  expect(change('fail').ok).toBe(true);
  f.close();
});

it('protects art referenced by a literal binding inside a pinned subtree', () => {
  const f = fixture();
  f.create();
  f.change('bind', [
    { op: 'set', node: 'lamp', props: { name: null } },
    { op: 'bind', node: 'lamp', bind: { skin: { t: 'lit', v: 'light' } } },
  ]);
  f.h.pin({ room, node: 'canvas', pinned: true });
  const before = f.h.head(room);
  expect(
    f.change('redraw', [{ op: 'art.put', name: 'light', art: { grain: 'half', base: [] } }], 'her'),
  ).toEqual({ ok: false, reason: 'pinned', nodes: ['canvas'] });
  expect(f.h.head(room)).toEqual(before);
  f.close();
});
it('keeps scores, and protects a pinned music wall from a change of its score', () => {
  const f = fixture();
  f.create();
  const tune = 'L:1/4\nV:1 name=piano\nC D E F |';
  expect(f.change('song', [
    { op: 'score.put', name: 'u.song.1', abc: tune },
    { op: 'add', parent: 'root', at: { last: true }, node: { type: 'music', id: 'u.song.2', props: { score: 'u.song.1' } } },
  ], 'her').ok).toBe(true);
  expect(f.h.head(room).document.scores).toEqual({ 'u.song.1': tune });
  expect(f.h.history(room, 1)[0].changes.added).toEqual(['u.song.2', 'u.song.1']);
  // The user does not edit scores; a score a wall names stays.
  expect(f.change('mine', [{ op: 'score.put', name: 'u.song.1', abc: tune }])).toMatchObject({ ok: false, reason: 'not-allowed' });
  expect(f.change('gone', [{ op: 'score.remove', name: 'u.song.1' }], 'her')).toMatchObject({ ok: false });
  // Her hand writes into the score.
  expect(f.change('hand', [{ op: 'wall.place', score: 'u.song.1', voice: '1', at: '1', pitch: 'G', len: '1' }], 'her').ok).toBe(true);
  expect(f.h.head(room).document.scores!['u.song.1']).toBe('L:1/4\nV:1 name=piano\nC [DG] E F |');
  f.h.pin({ room, node: 'u.song.2', pinned: true });
  expect(f.change('again', [{ op: 'wall.lift', score: 'u.song.1', voice: '1', at: '1', pitch: 'G' }], 'her'))
    .toEqual({ ok: false, reason: 'pinned', nodes: ['u.song.2'] });
  expect(f.change('swap', [{ op: 'score.put', name: 'u.song.1', abc: 'C4 |' }], 'her')).toEqual({ ok: false, reason: 'pinned', nodes: ['u.song.2'] });
  f.close();
});
it('reads a manifest written before scores as a room without scores', () => {
  const doc = formatOne({ format: 1, pages: [], arts: {}, script: 'h' } as never, (() => '') as never);
  expect(doc).not.toHaveProperty('scores');
});
it('allows sibling insertion and deletion above pins, and attributes a move to the bottom to one node', () => {
  const f = fixture();
  f.create();
  for (const node of ['clock', 'title']) f.h.pin({ room, node, pinned: true });
  const add = (id: string) => f.change(id, [{
    op: 'add', parent: 'root', at: { first: true }, node: { type: 'text', id: 'u.' + id + '.1' },
  }], 'her');
  expect(add('first').ok).toBe(true);
  expect(f.h.history(room, 1)[0].changes).toEqual({ added: ['u.first.1'], changed: [], removed: [] });
  expect(f.change('delete', [{ op: 'remove', node: 'u.first.1' }], 'her').ok).toBe(true);
  expect(f.h.history(room, 2)[0].changes).toEqual({ removed: ['u.first.1'], added: [], changed: [] });
  expect(add('top').ok).toBe(true);
  expect(f.change('bottom', [{ op: 'move', node: 'u.top.1', at: { last: true } }]).ok).toBe(true);
  expect(f.h.changedSince(room, 4)).toEqual({ nodes: ['u.top.1'], arts: [] });
  f.close();
});
it.each(['canvas', 'title', 'clock'])('blocks a two-item swap with %s pinned and attributes the user swap to one item', pin => {
  const f = fixture();
  f.create();
  f.h.pin({ room, node: pin, pinned: true });
  const swap: StructuralPatch['ops'] = [{ op: 'move', node: 'canvas', at: { last: true } }];
  expect(f.change('swap', swap, 'her')).toEqual({ ok: false, reason: 'pinned', nodes: [pin] });
  expect(f.change('swap', swap).ok).toBe(true);
  expect(f.h.history(room, 1)[0].changes.changed).toEqual(['title']);
  expect(f.h.changedSince(room, 1).nodes.sort()).toEqual(['canvas', 'title']);
  expect(f.h.provenance(room, 'canvas')).toEqual({ created: 'blueprint' });
  f.close();
});
it('allows a new overlay on a pinned clock but blocks moving an existing sticker onto it', () => {
  const f = fixture();
  f.create();
  f.h.pin({ room, node: 'clock', pinned: true });
  const add = (id: string, x: number) => f.change(id, [{
    op: 'add', parent: 'canvas', at: { cell: { ...cell, x } }, node: { type: 'art', id: 'u.' + id + '.1' },
  }], 'her');
  expect(add('new', 0).ok).toBe(true);
  expect(f.h.history(room, 1)[0].changes.changed).toEqual([]);
  expect(f.change('remove', [{ op: 'remove', node: 'u.new.1' }], 'her').ok).toBe(true);
  expect(add('far', 10).ok).toBe(true);
  const move: StructuralPatch['ops'] = [{ op: 'move', node: 'u.far.1', at: { cell } }];
  expect(f.change('cover', move, 'her')).toEqual({ ok: false, reason: 'pinned', nodes: ['clock'] });
  expect(f.change('cover', move).ok).toBe(true);
  expect(f.h.history(room, 4)[0].changes.changed).toEqual(['u.far.1']);
  const away: StructuralPatch['ops'] = [{ op: 'move', node: 'u.far.1', at: { cell: { ...cell, x: 10 } } }];
  expect(f.change('away', away, 'her')).toMatchObject({ reason: 'pinned', nodes: ['clock'] });
  expect(f.change('away', away).ok).toBe(true);
  expect(f.h.history(room, 5)[0].changes.changed).toEqual(['u.far.1']);
  expect(f.h.provenance(room, 'clock')).toEqual({ created: 'blueprint' });
  f.close();
});
it.each(['lamp', 'clock'])('protects %s during bring-to-front but records just one layer', pin => {
  const f = fixture();
  f.create();
  f.h.pin({ room, node: pin, pinned: true });
  const front: StructuralPatch['ops'] = [{ op: 'move', node: 'lamp', at: { cell } }];
  expect(f.change('front', front, 'her')).toMatchObject({ reason: 'pinned', nodes: [pin] });
  expect(f.change('front', front).ok).toBe(true);
  expect(f.h.history(room, 1)[0].changes.changed).toEqual(['clock']);
  expect(f.h.changedSince(room, 1).nodes.sort()).toEqual(['clock', 'lamp']);
  f.close();
});
it.each(['lamp', 'clock'])('protects %s when two layers with different origins can overlap', pin => {
  const f = fixture();
  const doc = structuredClone(document);
  const [lamp, clock] = doc.pages[0].tree.children![0].children!;
  lamp.cell = { ...cell, from: 'chrome' };
  clock.cell = { ...cell, y: 18, from: 'page' };
  f.h.create({ ...init, blueprint: { ...init.blueprint, document: doc } });
  f.h.pin({ room, node: pin, pinned: true });
  const front: StructuralPatch['ops'] = [{ op: 'move', node: 'lamp', at: { cell: lamp.cell } }];
  expect(f.change('mixed', front, 'her')).toEqual({ ok: false, reason: 'pinned', nodes: [pin] });
  expect(f.change('mixed', front).ok).toBe(true);
  expect(f.h.history(room, 1)[0].changes.changed).toHaveLength(1);
  f.close();
});

it('protects a pin when a sibling moves into its overlap range without changing order', () => {
  const f = fixture();
  const doc = structuredClone(document);
  const [lamp, clock] = doc.pages[0].tree.children![0].children!;
  lamp.cell = { ...cell, h: 10, from: 'chrome' };
  clock.cell = { ...cell, h: 10, y: 60, from: 'page' };
  f.h.create({ ...init, blueprint: { ...init.blueprint, document: doc } });
  f.h.pin({ room, node: 'lamp', pinned: true });
  const move: StructuralPatch['ops'] = [{ op: 'move', node: 'clock', at: { cell: { ...clock.cell, y: 18 } } }];
  expect(f.change('cover', move, 'her')).toEqual({ ok: false, reason: 'pinned', nodes: ['lamp'] });
  expect(f.h.head(room).version).toBe(1);
  f.close();
});

it('ignores drawing order between disjoint canvas items', () => {
  const f = fixture();
  f.create();
  expect(f.change('separate', [{ op: 'move', node: 'clock', at: { cell: { ...cell, x: 10 } } }]).ok).toBe(true);
  f.h.pin({ room, node: 'clock', pinned: true });
  expect(f.change('front', [{ op: 'move', node: 'lamp', at: { cell } }], 'her').ok).toBe(true);
  expect(f.h.history(room, 2)[0].changes.changed).toEqual([]);
  expect(f.h.changedSince(room, 2).nodes).toEqual([]);
  f.close();
});
it('uses all common siblings to attribute a visible layer inversion without marking disjoint layers', () => {
  const f = fixture();
  const doc: RoomDocument = JSON.parse(JSON.stringify(document));
  doc.pages[0].tree.children![0].children!.splice(1, 0, { id: 'remote', type: 'art', cell: { ...cell, x: 10 } });
  f.h.create({ ...init, blueprint: { ...init.blueprint, document: doc } });
  f.h.pin({ room, node: 'remote', pinned: true });
  expect(f.change('front', [{ op: 'move', node: 'lamp', at: { cell } }], 'her').ok).toBe(true);
  expect(f.h.history(room, 1)[0].changes.changed).toEqual(['lamp']);
  expect(f.h.changedSince(room, 1).nodes).toEqual(['lamp']);
  f.close();
});
it('uses the first creator and latest actor for art, including blueprint and restored art', () => {
  const f = fixture();
  f.create();
  const redraw = (id: string, name: string, grain: 'half' | 'block', actor: 'user' | 'her') =>
    f.change(id, [{ op: 'art.put', name, art: { grain, base: [] } }], actor);
  expect(redraw('mine', 'light', 'half', 'her').ok).toBe(true);
  expect(redraw('yours', 'light', 'block', 'user').ok).toBe(true);
  expect(redraw('again', 'light', 'half', 'user').ok).toBe(true);
  expect(redraw('art', 'u.art.1', 'block', 'her').ok).toBe(true);
  expect(f.change('remove', [{ op: 'art.remove', name: 'u.art.1' }]).ok).toBe(true);
  expect(f.h.restore({ room, request: 'restore-art', to: { version: 5 } }).ok).toBe(true);
  expect(redraw('last', 'u.art.1', 'half', 'user').ok).toBe(true);
  expect(f.h.history(room, 1).map(row => row.affectsHers)).toEqual([false, true, false, false, true, true, true]);
  f.close();
});
it('uses one ownership lookup for restores affecting 10 and 300 nodes', () => {
  function measure(count: number) {
    const f = fixture();
    try {
      f.create();
      for (let i = 0; i < 1000; i++) f.change('noop' + i);
      const last = 'u.bulk.' + count;
      const children = Array.from({ length: count - 1 }, (_, i) => ({ type: 'text', id: 'u.bulk.' + (i + 2) }));
      expect(f.change('bulk', [{
        op: 'add', parent: 'root', at: { last: true }, node: { type: 'column', id: 'u.bulk.1', children },
      }]).ok).toBe(true);
      expect(f.change('last', [{ op: 'text', node: last, text: ['hers'] }], 'her').ok).toBe(true);
      const reads = [jest.spyOn(f.connection, 'getFirstSync'), jest.spyOn(f.connection, 'getAllSync')];
      const start = performance.now();
      const result = f.h.restore({ room, request: 'restore', to: { version: 1 } });
      const elapsed = performance.now() - start;
      const queries = reads.flatMap(spy => spy.mock.calls.map(([sql]) => sql));
      for (const spy of reads) spy.mockRestore();
      expect(result.ok).toBe(true);
      const [event] = f.h.history(room, 1003);
      expect(event.changes.removed).toHaveLength(count);
      expect(event.affectsHers).toBe(true);
      expect(queries.filter(sql => /JOIN owners/.test(sql))).toHaveLength(1);
      expect(queries.filter(sql => /FROM versions/.test(sql))).toHaveLength(4);
      if (process.env.HISTORY_TIMING) console.log(count + ' nodes: ' + queries.length + ' reads, ' + elapsed.toFixed(1) + ' ms');
      return queries.length;
    } finally {
      f.close();
    }
  }
  expect(measure(300)).toBe(measure(10));
});
it('looks up ownership and versions by key during a single-node edit', () => {
  const f = fixture();
  f.create();
  const reads = [jest.spyOn(f.connection, 'getFirstSync'), jest.spyOn(f.connection, 'getAllSync')];
  expect(f.change('edit', [{ op: 'text', node: 'title', text: ['new'] }]).ok).toBe(true);
  const calls = reads.flatMap(spy => spy.mock.calls);
  for (const spy of reads) spy.mockRestore();
  const plans = calls.flatMap(([sql, ...args]) =>
    f.connection.getAllSync<{detail: string}>('EXPLAIN QUERY PLAN ' + sql, ...args).map(row => row.detail));
  expect(plans).toContain('SEARCH o USING PRIMARY KEY (room=? AND part=? AND id=?)');
  for (const line of plans.filter(line => /(?:SCAN|SEARCH) (?:versions|v)\b/.test(line))) {
    expect(line).toMatch(/SEARCH .*\((?:request=\?|room=\? AND n=\?)\)/);
  }
  f.close();
});
it('matches immutable history after mixed edits and rebuilds a pre-index v3 database on reopen', () => {
  const f = fixture();
  f.create();
  f.h.create({ ...init, room: 'other' });
  expect(f.h.change({ room: 'other', base: 1, actor: 'her', size: 'small',
    patch: { id: 'other-edit', ops: [{ op: 'text', node: 'title', text: ['Other'] }] } }).ok).toBe(true);
  type Owner = { room: string; part: string; id: string; creator: string | null; last: string };
  const owners = () => f.connection.getAllSync<Owner>('SELECT * FROM owners ORDER BY room,part,id');
  function check() {
    const expected = new Map<string, Owner>();
    const events = f.connection.getAllSync<{ room: string; actor: string; changes: string; affectsHers: number }>(
      'SELECT room,actor,changes,affectsHers FROM versions ORDER BY room,n');
    for (const event of events) {
      const diff: Differences = JSON.parse(event.changes);
      let hers = false;
      for (const part of ['nodes', 'arts'] as const) {
        for (const field of ['added', 'changed', 'removed'] as const) {
          for (const id of diff[part][field]) {
            const key = JSON.stringify([event.room, part, id]), old = expected.get(key);
            hers ||= old?.creator === 'her' || old?.last === 'her';
            expected.set(key, { room: event.room, part, id, last: event.actor,
              creator: old?.creator ?? (field === 'added' ? event.actor : null) });
          }
        }
      }
      expect(!!event.affectsHers).toBe(hers);
    }
    const actual = owners();
    expect(actual.map(row => expected.get(JSON.stringify([row.room, row.part, row.id])))).toEqual(actual);
    expect(actual).toHaveLength(expected.size);
  }
  let seed = 9843;
  function random(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 0x100000000 * n);
  }
  for (let i = 0; i < 100; i++) {
    const actor = random(2) ? 'her' : 'user';
    const request = 'mix' + i, choice = random(7);
    const undo = f.h.canUndo(room), redo = f.h.canRedo(room);
    let result;
    if (choice === 0 && undo !== null) result = f.h.undo({ ...f.step(request, undo), actor });
    else if (choice === 1 && redo !== null) result = f.h.redo({ ...f.step(request, redo), actor });
    else if (choice === 2) result = f.h.restore({ room, request, to: { version: 1 + random(f.h.head(room).version) } });
    else if (choice === 3) result = f.change(request, [{ op: 'art.put', name: 'light', art: { grain: random(2) ? 'half' : 'block', base: [] } }], actor);
    else if (choice === 4) result = f.change(request, [{ op: 'add', parent: 'root', at: { last: true }, node: { type: 'text', id: 'u.' + request + '.1' } }], actor);
    else result = f.change(request, [{ op: 'text', node: 'title', text: [request] }], actor);
    expect(result.ok).toBe(true);
    check();
  }
  for (const actor of ['user', 'her'] as const) {
    expect(f.change('pair-' + actor, [{ op: 'text', node: 'title', text: [actor] }], actor).ok).toBe(true);
    const target = f.h.canUndo(room)!;
    expect(f.h.undo({ ...f.step('undo-' + actor, target), actor }).ok).toBe(true);
    check();
    expect(f.h.redo({ ...f.step('redo-' + actor, target), actor }).ok).toBe(true);
    check();
  }
  const timeline = f.h.history(room), before = owners();
  f.connection.execSync('DROP TRIGGER version_owners; DROP TABLE owners');
  const reopened = new RoomHistory(new DataStore(() => f.connection));
  expect(reopened.history(room)).toEqual(timeline);
  expect(owners()).toEqual(before);
  expect(reopened.change({ room, base: reopened.head(room).version, actor: 'user', size: 'small',
    patch: { id: 'after-rebuild', ops: [{ op: 'text', node: 'title', text: ['Updated'] }] } }).ok).toBe(true);
  check();
  f.close();
});
it('deduplicates content across 100 versions and reads old snapshots through the selected adapter', () => {
  const f = fixture();
  f.create();
  const count = () => f.connection.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM objects')!.n;
  const start = count();
  for (let i = 0; i < 100; i++) f.change('p' + i);
  expect(count()).toBe(start);
  f.change('text', [{ op: 'text', node: 'title', text: ['new'] }]);
  expect(count()).toBe(start + 2); // page + manifest
  expect(
    f.connection.getFirstSync('SELECT hash FROM objects WHERE body=?', canonical(document.arts.light)),
  ).toEqual({ hash: createHash('sha256').update(canonical(document.arts.light)).digest('hex') });
  const oldObjects = f.connection.getAllSync('SELECT * FROM objects ORDER BY hash');
  const adapt: typeof formatOne = (m, read) => ({ ...formatOne(m, read), script: 'adapted' });
  const newer = new RoomHistory(f.store, new Map([[1, adapt]]));
  expect(newer.head(room).document.script).toBe('adapted');
  newer.restore({ room, request: 'v1', to: { version: 1 } });
  expect(newer.head(room).document.script).toBe('adapted');
  expect(f.connection.getAllSync('SELECT * FROM objects ORDER BY hash')).toEqual(
    expect.arrayContaining(oldObjects),
  );
  const unreadable = new RoomHistory(f.store, new Map());
  expect(() => unreadable.restore({ room, request: 'bad', to: { version: 1 } })).toThrow(
    'Unsupported room document format',
  );
  expect(f.h.head(room).version).toBe(103);
  f.close();
});
it('rolls back at every object, version, head and COMMIT write, without emitting an event', () => {
  for (let fault = 1; ; fault++) {
    const f = fixture();
    f.create();
    const before = f.connection.getAllSync('SELECT * FROM objects');
    const ownersBefore = f.connection.getAllSync('SELECT * FROM owners');
    const listener = jest.fn();
    f.h.onChange(listener);
    let writes = 0;
    const fail = () => {
      if (++writes === fault) throw Error('disk full');
    };
    const run = f.connection.runSync,
      exec = f.connection.execSync;
    f.connection.runSync = (sql, ...p) => {
      fail();
      return run(sql, ...p);
    };
    f.connection.execSync = (sql) => {
      if (sql === 'COMMIT') fail();
      exec(sql);
    };
    const change = () => f.change('retry', [{ op: 'text', node: 'title', text: ['new'] }]);
    if (fault <= 6 + 1) {
      // one tree, art, script, manifest, version, room update, COMMIT
      expect(change).toThrow(expect.objectContaining({ code: 'data_unavailable' }));
      expect(f.h.head(room)).toEqual({ version: 1, document });
      expect(f.h.canUndo(room)).toBeNull();
      expect(f.connection.getAllSync('SELECT * FROM objects')).toEqual(before);
      expect(f.connection.getAllSync('SELECT * FROM owners')).toEqual(ownersBefore);
      expect(listener).not.toHaveBeenCalled();
    }
    expect(change()).toEqual({ ok: true, version: 2 });
    expect(listener).toHaveBeenCalledTimes(1);
    f.close();
    if (fault > writes || fault === 8) break;
  }
});
it('reopens the same head, stacks and layouts and ignores a replacement blueprint', () => {
  const dir = mkdtempSync(join(tmpdir(), 'history-')),
    path = join(dir, 'rooms.db');
  try {
    const f = fixture(path);
    f.create();
    f.change('change');
    f.h.undo(f.step('undo', 2));
    const layout = f.h.saveLayout({ room, name: 'calm' });
    f.close();
    const g = fixture(path);
    const updated = {
      ...init,
      blueprint: { ...init.blueprint, hash: 'new', document: { ...document, script: 'updated' } },
    };
    g.h.create(updated);
    expect(g.h.head(room)).toEqual({ version: 3, document });
    expect(g.h.canRedo(room)).toBe(2);
    expect(g.h.layouts(room)[0].id).toBe(layout.id);
    g.h.create({ ...updated, room: 'fresh' });
    expect(g.h.head('fresh').document.script).toBe('updated');
    g.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('migrates a version 2 store with records and an existing checkpoint atomically', () => {
  const f = fixture();
  f.connection
    .execSync(`CREATE TABLE records(id TEXT PRIMARY KEY,fields TEXT); INSERT INTO records VALUES('one','original');
    CREATE TABLE room_state(room TEXT PRIMARY KEY,hash TEXT,checkpoint TEXT,revision INTEGER);
    PRAGMA user_version=2`);
  f.connection.runSync(
    'INSERT INTO room_state VALUES(?,?,?,?)',
    room,
    'old',
    JSON.stringify({ state: { draft: 'text' }, dates: [], random: 4 }),
    9,
  );
  f.create();
  expect(f.store.load(room)).toMatchObject({
    hash: 'old',
    revision: 9,
    checkpoint: { state: { draft: 'text' } },
  });
  expect(f.connection.getFirstSync('SELECT fields FROM records')).toEqual({ fields: 'original' });
  expect(f.connection.getFirstSync('PRAGMA user_version')).toEqual({ user_version: 9 });
  expect(hashObject({ b: 1, a: 2 })).toBe(hashObject({ a: 2, b: 1 }));
  f.close();
});
it('enforces patch bytes, operations, layout count and Unicode name length', () => {
  const f = fixture();
  f.create();
  expect(() => f.change('big', [{ op: 'text', node: 'title', text: ['文'.repeat(90000)] }])).toThrow(
    'limits',
  );
  expect(() => f.change('many', Array(501).fill({ op: 'remove', node: 'unknown' }))).toThrow('limits');
  expect(() => f.h.saveLayout({ room, name: '🌱'.repeat(81) })).toThrow('limit');
  for (let i = 0; i < 50; i++) f.h.saveLayout({ room, name: '🌱'.repeat(80) });
  expect(() => f.h.saveLayout({ room, name: 'one more' })).toThrow('limit');
  expect(f.h.history(room)).toHaveLength(1);
  f.close();
});

describe('rooms of her own', () => {
  const icon = { grain: 'block' as const, base: [{ w: 2, h: 2, legend: {}, rows: ['..', '..'] }] };
  const ops = (id: string): StructuralPatch['ops'] => [
    { op: 'art.put', name: `u.${id}.1`, art: icon },
    { op: 'room.set', icon: `u.${id}.1` },
    { op: 'add', parent: 'page', at: { last: true }, node: { id: `u.${id}.2`, type: 'text', text: ['Hi'] } },
  ];
  it('builds version 1 from her patch on an empty room, behind consent', () => {
    const f = fixture(), { h } = f;
    const rooms: string[] = [];
    h.onRooms((r) => rooms.push(r));
    const patch = { id: 'p1', ops: ops('p1') };
    expect(h.build({ room: 'garden', patch, title: ' Garden ' })).toEqual({ ok: false, reason: 'needs-consent' });
    expect(h.existingHead('garden')).toBeFalsy();
    expect(h.build({ room: 'garden', patch, title: 'Garden', consent: true, reason: 'a place' })).toEqual({ ok: true, version: 1 });
    expect(h.build({ room: 'garden', patch, title: 'Garden', consent: true })).toEqual({ ok: true, version: 1 });
    const head = h.head('garden');
    expect(head.document.title).toBe('Garden');
    expect(head.document.icon).toBe('u.p1.1');
    expect(head.document.pages[0].tree.children?.[0].id).toBe('u.p1.2');
    const [v1] = h.history('garden');
    expect(v1).toMatchObject({ version: 1, actor: 'her', kind: 'create', reason: 'a place' });
    expect(h.canUndo('garden')).toBeFalsy();
    expect(h.herRooms()).toEqual([{ room: 'garden', title: 'Garden', icon: 'u.p1.1' }]);
    expect(rooms).toEqual(['garden']);
    f.close?.();
  });
  it('refuses a taken or bad id, a bad title and a failing op', () => {
    const f = fixture(), { h, create } = f;
    create();
    const build = (room: string, id: string, title = 'T', o = ops(id)) => h.build({ room, patch: { id, ops: o }, title, consent: true });
    expect(build(room, 'a')).toEqual({ ok: false, reason: 'taken' });
    expect(build('Bad id', 'b')).toEqual({ ok: false, reason: 'taken' });
    expect(build('ok', 'c', '   ')).toEqual({ ok: false, reason: 'not-allowed' });
    expect(build('ok', 'd', 'x'.repeat(41))).toEqual({ ok: false, reason: 'not-allowed' });
    expect(build('ok', 'e', 'T', [{ op: 'remove', node: 'nope' }])).toEqual({ ok: false, reason: 'apply', op: 0, failure: 'missing-target' });
    const big = { grain: 'block' as const, base: [{ w: 17, h: 1, legend: {}, rows: ['.'.repeat(17)] }] };
    expect(build('ok', 'f', 'T', [{ op: 'art.put', name: 'u.f.1', art: big }, { op: 'room.set', icon: 'u.f.1' }])).toMatchObject({ ok: false, op: 1, failure: 'not-allowed' });
    expect(h.change({ room, base: 1, actor: 'her', size: 'small', patch: { id: 'g', ops: [{ op: 'room.set', title: 'x' }] } })).toMatchObject({ ok: false, failure: 'not-allowed' });
    f.close?.();
  });
  it('removes and brings back without a version, and keeps the id', () => {
    const f = fixture(), { h } = f;
    h.build({ room: 'garden', patch: { id: 'p1', ops: ops('p1') }, title: 'Garden', consent: true });
    h.change({ room: 'garden', base: 1, actor: 'her', size: 'small', patch: { id: 'p2', ops: [{ op: 'room.set', title: 'Yard' }] } });
    expect(h.history('garden').at(-1)).toMatchObject({ version: 2 });
    expect(h.removeRoom('garden')).toEqual({ ok: true, version: 2 });
    expect(h.removeRoom('garden')).toEqual({ ok: false, reason: 'nothing' });
    expect(h.existingHead('garden')).toBeFalsy();
    expect(h.herRooms()).toEqual([]);
    expect(h.herRooms({ removed: true })).toMatchObject([{ room: 'garden', title: 'Yard', removed: expect.any(String) }]);
    expect(() => h.change({ room: 'garden', base: 2, actor: 'her', size: 'small', patch: { id: 'p3', ops: [] } })).toThrow('Unknown room');
    expect(h.build({ room: 'garden', patch: { id: 'p4', ops: [] }, title: 'Again', consent: true })).toEqual({ ok: false, reason: 'taken' });
    expect(h.bringBack('garden')).toEqual({ ok: true, version: 2 });
    expect(h.head('garden').document.title).toBe('Yard');
    expect(h.removeRoom(room)).toEqual({ ok: false, reason: 'unknown-target' });
    f.close?.();
  });
  it('holds at most 24 of her rooms in use', () => {
    const f = fixture(), { h } = f;
    for (let i = 0; i < 24; i++) expect(h.build({ room: `r${i}`, patch: { id: `p${i}`, ops: [] }, title: 'R', consent: true }).ok).toBe(true);
    expect(h.build({ room: 'r24', patch: { id: 'p24', ops: [] }, title: 'R', consent: true })).toEqual({ ok: false, reason: 'too-many' });
    h.removeRoom('r0');
    expect(h.build({ room: 'r24', patch: { id: 'p24', ops: [] }, title: 'R', consent: true }).ok).toBe(true);
    expect(h.bringBack('r0')).toEqual({ ok: false, reason: 'too-many' });
    f.close?.();
  });
});
