import { deserializeDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { createDevice } from './deviceDatabase';
import { makeRoom } from './freeRoom';

/** The bytes of the database without its free room, for a backup. */
async function compactCopy(db: SQLiteDatabase): Promise<Uint8Array> {
  const copy = await deserializeDatabaseAsync(await db.serializeAsync());
  try {
    await copy.execAsync('VACUUM');
    return await copy.serializeAsync();
  } finally {
    await copy.closeAsync();
  }
}

export const { store: deviceStore, backups, recovery, archive } = createDevice((db) => ({
  execSync: sql => db.execSync(sql),
  runSync: (sql, ...params) => db.runSync(sql, ...params),
  getFirstSync: (sql, ...params) => db.getFirstSync(sql, ...params),
  // Expo's synchronous web channel bounds each reply to 1 MiB. Transfer individual
  // rows so a valid list of long notes does not exceed that bound as one reply.
  getAllSync: (sql, ...params) => Array.from(db.getEachSync(sql, ...params)),
}), compactCopy, makeRoom);
