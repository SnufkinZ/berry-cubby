import { createDevice } from './deviceDatabase';

export const { store: deviceStore, backups, recovery } = createDevice((db) => ({
  execSync: sql => db.execSync(sql),
  runSync: (sql, ...params) => db.runSync(sql, ...params),
  getFirstSync: (sql, ...params) => db.getFirstSync(sql, ...params),
  // Expo's synchronous web channel bounds each reply to 1 MiB. Transfer individual
  // rows so a valid list of long notes does not exceed that bound as one reply.
  getAllSync: (sql, ...params) => Array.from(db.getEachSync(sql, ...params)),
}), (db) => db.serializeAsync());
