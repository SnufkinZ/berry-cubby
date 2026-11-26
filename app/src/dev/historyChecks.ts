/** Destructive acceptance cases use disposable copies of the official rooms and the real device SQLite driver. */
import { openDatabaseAsync } from 'expo-sqlite';
import type { PatchOp } from '../blocks/overlay';
import { DataError } from '../data/schema';
import { DataStore } from '../data/store';
import { createEngine } from '../engine/host/layer';
import { platform } from '../engine/platform';
import type { LogicConnection, LogicMessage } from '../protocol';
import { NodeStore } from '../render/store';
import { RoomHistory } from '../history/RoomHistory';
import { formatOne, hashObject } from '../history/objects';
import { openBlueprint, packageFromDocument } from '../history/packages';
import type { Actor, Result, RoomDocument } from '../history/types';
import { ROOM_PACKAGES } from '../shell/config';

function check(condition: unknown, detail: string): asserts condition {
  if (!condition) throw Error(detail);
}
function committed(r: Result) {
  if (!r.ok) throw Error(JSON.stringify(r));
  return r.version;
}
function driver(h: RoomHistory, room: 'today' | 'me') {
  openBlueprint(h, ROOM_PACKAGES[room], room !== 'me');
  const head = () => h.head(room),
    rev = () => head().version,
    doc = () => hashObject(head().document);
  const root = head().document.pages[0].tree;
  const add = (label: string, actor: Actor = 'user', parent = root.id, type = 'text') => {
    const id = h.requestId(),
      node = 'u.' + id + '.1';
    const at =
      root.type === 'canvas' && parent === root.id
        ? { cell: { x: 2, y: 2, w: 10, h: 8 } }
        : { last: true as const };
    committed(
      h.change({
        room,
        base: rev(),
        actor,
        size: 'small',
        patch: {
          id,
          ops: [
            { op: 'add', parent, at, node: { id: node, type, ...(type === 'text' && { text: [label] }) } },
          ],
        },
      }),
    );
    return node;
  };
  const change = (ops: PatchOp[], actor: Actor = 'user', base = rev(), id = h.requestId()) =>
    h.change({ room, base, actor, size: 'small', patch: { id, ops } });
  const undo = (actor: Actor = 'user') =>
    h.undo({ room, actor, base: rev(), expect: h.canUndo(room) ?? 0, size: 'small', request: h.requestId() });
  const redo = (expect = h.canRedo(room) ?? 0) =>
    h.redo({ room, actor: 'user', base: rev(), expect, size: 'small', request: h.requestId() });
  const restore = (version: number) =>
    committed(h.restore({ room, request: h.requestId(), to: { version } }));
  return { room, head, rev, doc, root, add, change, undo, redo, restore };
}

export async function runHistoryChecks(report: (line: string) => void) {
  const db = await openDatabaseAsync(':memory:', { useNewConnection: true });
  try {
    await checkRooms(new DataStore(() => db), report);
  } finally {
    await db.closeAsync();
  }
}

async function checkRooms(deviceStore: DataStore, report: (line: string) => void) {
  const h = new RoomHistory(deviceStore);
  const today = driver(h, 'today'),
    me = driver(h, 'me');
  async function run(n: number, test: () => void | Promise<void>) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    try {
      await test();
      report('PASS ' + n);
    } catch (e) {
      throw Error('Scenario ' + n + ' · ' + String(e));
    }
  }
  {
    let lamp = '',
      moved = 0,
      placed = '',
      lampMove: PatchOp;
    await run(1, () => {
      lamp = today.add('Lamp');
      lampMove = { op: 'move', node: lamp, at: { first: true } };
      moved = committed(today.change([lampMove]));
      placed = today.doc();
      committed(today.undo('her'));
      committed(today.redo(moved));
      check(today.doc() === placed, 'Redo did not replace the lamp');
    });
    await run(2, () => {
      committed(today.undo('her'));
      today.add('Sticky note');
      const withNote = today.doc(),
        expired = today.redo(moved);
      check(!expired.ok && expired.reason === 'nothing', 'Expired redo accepted');
      today.restore(moved);
      check(today.doc() === placed, 'Restore kept later note');
      committed(today.undo());
      check(today.doc() === withNote, 'Undo lost note');
    });
    await run(3, () => {
      const calm = today.doc(),
        saved = h.saveLayout({ room: 'today', name: 'calm' });
      try {
        committed(today.change([lampMove], 'her'));
        today.add('Friday');
        const week = today.doc();
        committed(h.restore({ room: 'today', request: h.requestId(), to: { layout: saved.id } }));
        check(today.doc() === calm, 'Saved layout differs');
        committed(today.undo());
        check(today.doc() === week, 'Week was lost');
      } finally {
        h.deleteLayout(saved.id);
      }
    });
    await run(4, () => {
      const shelf = today.add('Shelf', 'her', today.root.id, 'stack'),
        clock = today.add('Clock', 'her', shelf);
      h.pin({ room: 'today', node: clock, pinned: true });
      try {
        const refused = today.undo('her');
        check(
          !refused.ok && refused.reason === 'pinned' && refused.nodes.includes(clock),
          'Clock was unprotected',
        );
        committed(today.undo());
        check(h.history('today', today.rev() - 1)[0].affectsHers, 'Missing attribution');
      } finally {
        h.pin({ room: 'today', node: clock, pinned: false });
      }
    });
    await run(5, () => {
      const id = me.add('Lamp'),
        first = me.rev();
      const original = me.doc();
      const canvas = me.root.type === 'canvas';
      committed(
        me.change([
          { op: 'move', node: id, at: canvas ? { cell: { x: 10, y: 4, w: 10, h: 8 } } : { first: true } },
        ]),
      );
      const moved = me.doc();
      committed(
        me.change(
          [{ op: 'move', node: id, at: canvas ? { cell: { x: 2, y: 2, w: 10, h: 8 } } : { last: true } }],
          'her',
        ),
      );
      check(me.doc() === original, 'Her move did not return the lamp');
      committed(me.undo());
      check(me.doc() === moved, 'User undo failed');
      me.restore(first);
      check(me.doc() === original, 'User restore failed');
      check(!h.pin({ room: 'me', node: id, pinned: true }).ok, 'Her room allowed a pin');
    });
    await run(6, () => {
      const before = today.head(),
        updated = { ...before.document, script: before.document.script + '\n// bundled update' };
      const next = {
        ...packageFromDocument('today', updated),
        artObjects: Object.fromEntries(Object.values(updated.arts).map((art) => [hashObject(art), art])),
      };
      const installed = openBlueprint(h, next, true);
      check(
        today.rev() === before.version &&
          installed.hash === packageFromDocument('today', before.document).hash,
        'Existing room followed bundle',
      );
      const fresh = 'dev.update.' + h.requestId();
      const freshPackage = openBlueprint(h, { ...next, id: fresh }, true);
      check(
        freshPackage.hash === packageFromDocument(fresh, updated).hash && h.head(fresh).version === 1,
        'Fresh room missed bundle',
      );
    });
    await run(8, async () => {
      const id = h.requestId(),
        before = today.rev(),
        ops: PatchOp[] = [{ op: 'text', node: lamp, text: ['Updated lamp'] }];
      const engine = createEngine(platform, ROOM_PACKAGES, undefined, deviceStore, {
        resolve: (blueprint) => openBlueprint(h, blueprint, true),
        subscribe: (room, changed) =>
          h.onChange((id, entry) => {
            if (id === room && entry.kind !== 'create') changed();
          }),
      });
      const connection = engine.open({ id: 'today' });
      const rendered = new NodeStore();
      const stop = connection.subscribe((m) => {
        if (m.type === 'snapshot') rendered.applySnapshot(m);
        else if (m.type === 'patch') rendered.applyPatch(m);
      });
      try {
        const screen = await nextSnapshot(connection, () =>
          connection.send({ type: 'pages', open: [{ instance: 'test', page: 'main', params: {} }] }),
        );
        deviceStore.read((db) =>
          db.execSync(
            `CREATE TEMP TRIGGER history_test_full BEFORE INSERT ON versions WHEN NEW.request='${id}' BEGIN SELECT RAISE(ABORT,'disk full'); END`,
          ),
        );
        try {
          let failure: unknown;
          try {
            today.change(ops, 'user', before, id);
          } catch (e) {
            failure = e;
          }
          check(
            failure instanceof DataError && failure.code === 'data_unavailable' && today.rev() === before,
            'Failed transaction escaped',
          );
        } finally {
          deviceStore.read((db) => db.execSync('DROP TRIGGER temp.history_test_full'));
        }
        const unchanged = await nextSnapshot(connection, () => connection.send({ type: 'resync' }));
        check(
          hashObject([screen.nodes, screen.roots]) === hashObject([unchanged.nodes, unchanged.roots]),
          'Failed commit changed the open screen',
        );
        await nextSnapshot(connection, () => {
          check(
            committed(today.change(ops, 'user', before, id)) === before + 1 &&
              committed(today.change(ops, 'user', before, id)) === before + 1,
            'Retry duplicated the change',
          );
        });
        check(
          rendered.getNode('test/' + lamp)?.text?.includes('Updated lamp'),
          'Committed retry was not rendered',
        );
      } finally {
        stop();
        connection.close();
      }
    });
    await run(10, () => {
      const id = h.requestId(),
        name = 'u.' + id + '.1';
      committed(
        today.change([{ op: 'art.put', name, art: { grain: 'block', base: [] } }], 'her', today.rev(), id),
      );
      const before = packageFromDocument('today', today.head().document);
      committed(today.change([{ op: 'art.put', name, art: { grain: 'half', base: [] } }], 'her'));
      const second = packageFromDocument('today', today.head().document);
      check(
        before.hash !== second.hash &&
          hashObject(before.pages) === hashObject(second.pages) &&
          before.arts![name] !== second.arts![name],
        'Art identity did not change',
      );
      const reopened = new RoomHistory(deviceStore).head('today').document;
      check(hashObject(reopened.arts[name]) === second.arts![name], 'Redrawn art was not stored');
      committed(today.undo());
      check(packageFromDocument('today', today.head().document).hash === before.hash, 'Art undo differs');
    });
    await run(11, () => {
      const base = today.rev();
      committed(today.change([{ op: 'move', node: lamp, at: { last: true } }]));
      const expected = today.doc(),
        stale = today.change([{ op: 'move', node: lamp, at: { first: true } }], 'her', base);
      check(
        !stale.ok &&
          stale.reason === 'stale' &&
          h.changedSince('today', base).nodes.includes(lamp) &&
          today.doc() === expected,
        'Conflicting stale move applied',
      );
    });
    await run(12, () => {
      const room = 'dev.format.' + h.requestId(),
        document = today.head().document;
      h.create({ room, blueprint: { id: 'today', hash: hashObject(document), document }, pinnable: true });
      committed(
        h.change({
          room,
          base: 1,
          actor: 'user',
          size: 'small',
          patch: { id: h.requestId(), ops: [{ op: 'hide', node: lamp, hidden: true }] },
        }),
      );
      const later = h.head(room).document;
      check(hashObject(later.pages) !== hashObject(document.pages), 'Fixture versions must differ');
      const stored = () =>
        deviceStore.read(
          (db) =>
            db.getFirstSync<{ body: string }>(
              'SELECT body FROM objects JOIN versions ON objects.hash=versions.manifest WHERE room=? AND n=1',
              room,
            )!.body,
        );
      const original = stored();
      const adapter: typeof formatOne = (manifest, read): RoomDocument => {
        const old = formatOne(manifest, read);
        return {
          ...old,
          script: old.script.endsWith('// adapted') ? old.script : old.script + '\n// adapted',
        };
      };
      const newer = new RoomHistory(deviceStore, new Map([[1, adapter]]));
      const opened = openBlueprint(newer, { ...ROOM_PACKAGES.today, id: room }, true);
      check(
        opened.script.endsWith('// adapted') && hashObject(opened.pages) === hashObject(later.pages),
        'Adapter was bypassed',
      );
      committed(newer.restore({ room, request: h.requestId(), to: { version: 1 } }));
      check(
        stored() === original &&
          h.head(room).document.script.endsWith('// adapted') &&
          hashObject(h.head(room).document.pages) === hashObject(document.pages),
        'Restore rewrote the old snapshot',
      );
    });
  }
}

function nextSnapshot(connection: LogicConnection, action: () => void) {
  return new Promise<Extract<LogicMessage, { type: 'snapshot' }>>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      off();
    };
    const timer = setTimeout(() => {
      finish();
      reject(Error('Timed out waiting for the room screen'));
    }, 10000);
    const off = connection.subscribe((m) => {
      if (m.type === 'snapshot') {
        finish();
        resolve(m);
      } else if (m.type === 'problem') {
        finish();
        reject(Error(m.problem.detail));
      }
    });
    try {
      action();
    } catch (e) {
      finish();
      reject(e);
    }
  });
}
