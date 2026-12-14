/** The web database keeps free room, so a synchronous write need not grow the file. */
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { FREE_ROOM, makeRoom } from '../freeRoom';

const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
const asAsync = (db: DatabaseSync) => ({
  getFirstAsync: async <T>(sql: string) => db.prepare(sql).get() as T,
  execAsync: async (sql: string) => void db.exec(sql),
});

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'free-room-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('grows a new file to its free room, and later writes fill it without growing the file', async () => {
  const path = join(dir, 'rooms.db');
  const db = new sqlite.DatabaseSync(path);
  await makeRoom(asAsync(db));
  const free = () => (db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count * 4096;
  expect(free()).toBeGreaterThanOrEqual(FREE_ROOM);
  const size = statSync(path).size;
  db.exec("CREATE TABLE notes(text TEXT); INSERT INTO notes VALUES (zeroblob(1048576));");
  expect(statSync(path).size).toBe(size);
  // At the next start it tops the room up again, and leaves no table behind.
  await makeRoom(asAsync(db));
  expect(free()).toBeGreaterThanOrEqual(FREE_ROOM);
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name='free_room'").get()).toBeUndefined();
  db.close();
});

it('does nothing when the room is already there', async () => {
  const db = new sqlite.DatabaseSync(join(dir, 'rooms.db'));
  await makeRoom(asAsync(db));
  const pages = (db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count;
  await makeRoom(asAsync(db));
  expect((db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count).toBe(pages);
  db.close();
});
