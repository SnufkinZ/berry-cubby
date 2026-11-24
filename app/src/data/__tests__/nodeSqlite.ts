import type { DatabaseSync } from 'node:sqlite';
import type { SqlConnection } from '../store';

export function testDatabase(path = ':memory:') {
  const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
  const db: DatabaseSync = new sqlite.DatabaseSync(path);
  const connection: SqlConnection = {
    execSync: sql => db.exec(sql),
    runSync: (sql, ...params) => db.prepare(sql).run(...params),
    getFirstSync: <T>(sql: string, ...params: (string | number | null)[]) => db.prepare(sql).get(...params) as T ?? null,
    getAllSync: <T>(sql: string, ...params: (string | number | null)[]) => db.prepare(sql).all(...params) as T[],
  };
  return { connection, close: () => db.close() };
}

