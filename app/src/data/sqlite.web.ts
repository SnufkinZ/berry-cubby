import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { DataStore, type SqlConnection } from './store';

let opening: Promise<void> | undefined;
let db: SQLiteDatabase;
function prepare() {
  opening ??= openDatabaseAsync('rooms.db').then(database => { db = database; })
    .catch(error => { opening = undefined; throw error; });
  return opening;
}

export const deviceStore = new DataStore((): SqlConnection => ({
  execSync: sql => db.execSync(sql),
  runSync: (sql, ...params) => db.runSync(sql, ...params),
  getFirstSync: (sql, ...params) => db.getFirstSync(sql, ...params),
  // Expo's synchronous web channel bounds each reply to 1 MiB. Transfer individual
  // rows so a valid list of long notes does not exceed that bound as one reply.
  getAllSync: (sql, ...params) => Array.from(db.getEachSync(sql, ...params)),
}), prepare);

