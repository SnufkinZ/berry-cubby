import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StorageRoom } from '../../protocol/persistence';
import { Backups, expired, KEEP, type BackupInfo, type BackupVault } from '../backups';
import type { Write } from '../schema';
import { DataStore, decodeRecord, RECORD_COLUMNS } from '../store';
import { applyStructure } from '../structures';
import { testDatabase } from './nodeSqlite';

const pkg: StorageRoom = { id: 'today', hash: 'h', data: { read: [], write: ['task', 'goal', 'note'] } };
const cp = { state: {}, random: 1, dates: [], acks: {} };
const dir = mkdtempSync(join(tmpdir(), 'backups-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let file = 0;

function fixture() {
  const db = testDatabase();
  const store = new DataStore(() => db.connection);
  let clock = new Date(2026, 11, 3, 10);
  let failing = false;
  const kept = new Map<string, { info: BackupInfo; bytes: Uint8Array }>();
  const vault: BackupVault = {
    list: async () => [...kept.values()].map((k) => k.info),
    put: async (info, bytes, drop) => {
      if (failing) throw new Error('disk full');
      kept.set(info.id, { info, bytes });
      drop.forEach((id) => kept.delete(id));
    },
    tag: async (id, tags) => { kept.get(id)!.info.tags = tags; },
    bytes: async (id) => kept.get(id)?.bytes ?? null,
  };
  const backups = new Backups({
    store, vault: async () => vault, clock: () => clock,
    copy: async () => {
      const path = join(dir, `${++file}.db`);
      db.connection.execSync(`VACUUM INTO '${path.replaceAll('\\', '/')}'`);
      return readFileSync(path);
    },
    open: async (bytes) => {
      const path = join(dir, `${++file}.db`);
      writeFileSync(path, bytes);
      const copy = testDatabase(path);
      return {
        verify: async () => {
          if (Object.values(copy.connection.getFirstSync<object>('PRAGMA quick_check(1)')!)[0] !== 'ok') throw new Error('malformed');
        },
        records: async () => copy.connection.getAllSync<never>(`SELECT ${RECORD_COLUMNS} FROM records`).map(decodeRecord),
        types: async () => copy.connection.getAllSync<{ id: string; name: string; def: string; removed: string | null }>('SELECT id,name,def,removed FROM types')
          .map((r) => ({ ...r, def: JSON.parse(r.def) })),
        close: async () => copy.close(),
      };
    },
  });
  let turn = 0;
  const write = (writes: (prefix: string) => Write[], time = '2026-12-03T02:00:00.000Z', room = pkg) => {
    const prefix = `p${++turn}`;
    store.commit(room, cp, undefined, writes(prefix), time, prefix, true);
    return prefix;
  };
  return { db, store, backups, kept, write, at: (d: Date) => { clock = d; }, fail: (v: boolean) => { failing = v; } };
}
const add = (title: string) => (p: string): Write[] => [{ op: 'insert', type: 'task', id: `${p}-1`, fields: { title } }];
const tasks = (s: DataStore) => s.records({ type: 'task', limit: 100 }).items.map((r) => r.title).sort();

it('keeps what every writer replaced, and puts single records back', () => {
  const f = fixture();
  const id = `${f.write(add('one'))}-1`;
  f.write(() => [{ op: 'update', type: 'task', id, fields: { title: 'two' } }]);
  f.store.act({ key: 'k', write: { op: 'update', type: 'task', id, fields: { title: 'three' } } });
  f.write(() => [{ op: 'remove', type: 'task', id }]);
  expect(f.store.kept({ id }).map((k) => [k.actor, k.room, k.op, k.before?.fields.title])).toEqual([
    ['user', 'today', 'remove', 'three'], ['her', null, 'update', 'two'], ['user', 'today', 'update', 'one'], ['user', 'today', 'insert', undefined],
  ]);
  expect(f.store.trash().items.map((r) => r.id)).toEqual([id]);
  expect(f.store.putBack({ id }, 'her')?.fields.title).toBe('three');
  expect(f.store.trash().total).toBe(0);
  const first = f.store.kept({ id }).find((k) => k.before?.fields.title === 'one')!;
  expect(f.store.putBack({ seq: first.seq }, 'user')?.fields.title).toBe('one');
  // Putting back is itself kept.
  expect(f.store.kept({ id })[0]).toMatchObject({ op: 'restore', before: { fields: { title: 'three' } } });
  f.db.close();
});

it('a failed batch keeps nothing, and old overwritten values go after 90 days while removed records stay', () => {
  const f = fixture();
  const id = `${f.write(add('one'))}-1`;
  const before = f.store.kept().length;
  expect(() => f.write(() => [{ op: 'remove', type: 'task', id }, { op: 'remove', type: 'task', id: 'none' }])).toThrow();
  expect(f.store.kept()).toHaveLength(before);
  f.write(() => [{ op: 'remove', type: 'task', id }]);
  f.write(add('late'), '2027-06-01T00:00:00.000Z');
  expect(f.store.kept({ id })).toEqual([]);
  expect(f.store.putBack({ id }, 'user')?.fields.title).toBe('one');
  f.db.close();
});

it('takes back everything a room wrote since a time, and leaves what others wrote after it', () => {
  const f = fixture();
  const [a, b, c] = ['a', 'b', 'c'].map((t) => `${f.write(add(t))}-1`);
  const later = '2026-12-03T05:00:00.000Z';
  f.write(() => [
    { op: 'update', type: 'task', id: a, fields: { title: 'x' } }, { op: 'remove', type: 'task', id: b }, { op: 'update', type: 'task', id: c, fields: { title: 'x' } },
  ], later);
  f.write((p) => [{ op: 'insert', type: 'task', id: `${p}-1`, fields: { title: 'made' } }], later);
  f.store.act({ key: 'k', write: { op: 'update', type: 'task', id: c, fields: { title: 'mine' } } }, '2026-12-03T06:00:00.000Z');
  const r = f.store.takeBackRoom({ room: 'today', since: '2026-12-03T04:00:00.000Z', actor: 'her' });
  expect(r.left).toEqual([c]);
  expect(tasks(f.store)).toEqual(['a', 'b', 'mine']);
  f.db.close();
});

it('takes back what a room wrote up to a time, and leaves what it wrote again later', () => {
  const f = fixture();
  const [a, b] = ['a', 'b'].map((t) => `${f.write(add(t))}-1`);
  const rename = (title: string, ids: string[], time: string) =>
    f.write(() => ids.map((id) => ({ op: 'update' as const, type: 'task' as const, id, fields: { title } })), time);
  rename('x', [a, b], '2026-12-03T05:00:00.000Z');
  rename('y', [b], '2026-12-03T07:00:00.000Z');
  const r = f.store.takeBackRoom({ room: 'today', since: '2026-12-03T04:00:00.000Z', until: '2026-12-03T06:00:00.000Z', actor: 'her' });
  expect(r.left).toEqual([b]);
  expect(tasks(f.store)).toEqual(['a', 'y']);
  f.db.close();
});

it('makes one copy for day, week and month, none when nothing changed, and one a day after', async () => {
  const f = fixture();
  f.write(add('one'));
  expect(await f.backups.periodic()).toBe(true);
  expect([...f.kept.values()].map((k) => k.info.tags)).toEqual([['day', 'week', 'month']]);
  expect(await f.backups.periodic()).toBe(true);
  expect(await f.backups.before()).toBe(true);
  expect(f.kept.size).toBe(1);
  f.at(new Date(2026, 11, 4, 10));
  await f.backups.periodic();
  expect([...f.kept.values()].map((k) => k.info.tags)).toEqual([['day', 'week', 'month', 'change'], ['day']]);
  f.write(add('two'));
  await f.backups.before();
  expect(f.kept.size).toBe(3);
  f.db.close();
});

it('rotates by tag', () => {
  const list: BackupInfo[] = Array.from({ length: 30 }, (_, i) => ({
    id: String(i), time: new Date(2026, 0, i + 1).toISOString(), key: '', size: 1, tags: i === 0 ? ['day', 'month'] : ['day'],
  }));
  const gone = expired(list);
  expect(gone).toHaveLength(30 - KEEP.day - 1);
  expect(gone).not.toContain('0');
});

it('restores one record, one type or all, backs up first, and keeps what was made since', async () => {
  const f = fixture();
  const a = `${f.write(add('a'))}-1`, b = `${f.write(add('b'))}-1`;
  await f.backups.before();
  const backup = (await f.backups.list())[0].id;
  f.write(() => [{ op: 'update', type: 'task', id: a, fields: { title: 'bad' } }, { op: 'remove', type: 'task', id: b }]);
  f.store.emptyTrash();
  f.write(add('new'));
  expect(await f.backups.restore({ backup, actor: 'her', id: b })).toEqual({ ok: true, restored: 1 });
  expect(tasks(f.store)).toEqual(['b', 'bad', 'new']);
  const undo = (await f.backups.list()).length;
  expect(await f.backups.restore({ backup, actor: 'user' })).toEqual({ ok: true, restored: 1 });
  expect(tasks(f.store)).toEqual(['a', 'b', 'new']);
  expect((await f.backups.list()).length).toBe(undo + 1);
  expect(await f.backups.restore({ backup: 'none', actor: 'user' })).toEqual({ ok: false, reason: 'unknown' });
  f.db.close();
});

it('brings a removed type back from a backup, its definition with its records', async () => {
  const f = fixture();
  const expense = { id: 't1', fields: { title: { id: 'f1', kind: 'text' as const, required: true as const } } };
  const room: StorageRoom = { id: 'money', hash: 'h', data: { read: ['expense'], write: ['expense'] } };
  const at = { room: 'money', actor: 'her' as const, time: '2026-12-03T01:00:00.000Z' };
  f.store.storedTypes();
  f.store.write((db) => applyStructure(db, [{ op: 'type.put', name: 'expense', type: expense, change: true }], { ...at, version: 1 }));
  f.store.typesChanged();
  f.write((p) => [{ op: 'insert', type: 'expense', id: `${p}-1`, fields: { title: 'Lunch' } }], undefined, room);
  await f.backups.before();
  const backup = (await f.backups.list())[0].id;
  f.store.write((db) => applyStructure(db, [{ op: 'type.drop', name: 'expense', id: 't1', remove: true }], { ...at, version: 2 }));
  f.store.typesChanged();
  f.store.emptyTrash();
  expect(f.store.view()).not.toHaveProperty('expense');
  expect(await f.backups.restore({ backup, actor: 'her', type: 'expense' })).toEqual({ ok: true, restored: 1 });
  expect(f.store.records({ type: 'expense' }).items).toMatchObject([{ title: 'Lunch' }]);
  f.db.close();
});

it('changes nothing when the first backup fails or the backup is damaged', async () => {
  const f = fixture();
  const a = `${f.write(add('a'))}-1`;
  await f.backups.before();
  const [info] = await f.backups.list();
  f.write(() => [{ op: 'update', type: 'task', id: a, fields: { title: 'now' } }]);
  f.fail(true);
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  expect(await f.backups.before()).toBe(false);
  expect(await f.backups.restore({ backup: info.id, actor: 'user' })).toEqual({ ok: false, reason: 'no-backup' });
  warn.mockRestore();
  f.fail(false);
  f.kept.get(info.id)!.bytes = Buffer.from('not a database at all, only text');
  expect(await f.backups.restore({ backup: info.id, actor: 'user' })).toEqual({ ok: false, reason: 'damaged' });
  expect(tasks(f.store)).toEqual(['now']);
  f.db.close();
});
