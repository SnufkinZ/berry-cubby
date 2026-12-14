/** The web database's free room (docs/design_data_layer.md §5.1). */
import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Free room the file keeps, in bytes. Safari stalls a synchronous write that
 * grows the file until the synchronous call times out, while the same growth
 * made by an asynchronous call goes through. So the file is grown here, at
 * start, before any synchronous call; later writes fill its free pages.
 */
export const FREE_ROOM = 16 * 1024 * 1024;

/** Grows the file with free pages until it has `FREE_ROOM`. */
export async function makeRoom(db: Pick<SQLiteDatabase, 'getFirstAsync' | 'execAsync'>) {
  const pages = async (pragma: string) => Object.values((await db.getFirstAsync<Record<string, number>>(`PRAGMA ${pragma}`)) ?? {})[0] ?? 0;
  const free = (await pages('freelist_count')) * (await pages('page_size'));
  if (free >= FREE_ROOM) return;
  // A blob written and dropped leaves its pages on the free list. It fills the
  // free pages first, so it is the whole room, not what is missing.
  await db.execAsync(`BEGIN IMMEDIATE; DROP TABLE IF EXISTS free_room; CREATE TABLE free_room(x);
    INSERT INTO free_room VALUES (zeroblob(${FREE_ROOM})); DROP TABLE free_room; COMMIT;`);
}
