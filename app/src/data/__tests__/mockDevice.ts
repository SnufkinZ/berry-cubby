/** The device's store over a database in memory, for tests of what uses it through `data/sqlite`. */
import { DataStore } from '../store';
import { testDatabase } from './nodeSqlite';

const { connection } = testDatabase();
const store = new DataStore(() => connection);
export const mockDevice = () => ({ deviceStore: store });
/** No room was ever opened. */
export const emptyRooms = () => store.write((db) => ['rooms', 'versions', 'owners', 'objects'].forEach((table) => db.runSync(`DELETE FROM ${table}`)));
