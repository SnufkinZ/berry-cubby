import { createDevice } from './deviceDatabase';

export const { store: deviceStore, backups, recovery, archive } = createDevice(
  (db) => db,
  // Synchronous, so that it never falls inside one of the store's transactions.
  (db) => db.serializeSync(),
);
