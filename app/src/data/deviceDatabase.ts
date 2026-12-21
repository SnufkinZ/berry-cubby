/** The device's database and its backups, on expo-sqlite (docs/design_data_layer.md §5.1, §5.11). */
import { backupDatabaseAsync, deleteDatabaseAsync, deserializeDatabaseAsync, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { DEMO_GENERATION, demoDatabase, leftovers } from '../profile/profile';
import { Backups, type BackupInfo, type BackupTag, type BackupVault, type OpenCopy } from './backups';
import { ArchiveError, type ArchiveSources } from './archive';
import { DATABASE_VERSION, DataStore, decodeRecord, RECORD_COLUMNS, type SqlConnection } from './store';

// The demo opens its own files, so nothing of the user's is opened (design_agent §4.10).
const MAIN = DEMO_GENERATION === null ? 'rooms.db' : demoDatabase(DEMO_GENERATION);
const VAULT = DEMO_GENERATION === null ? 'backups.db' : `backups-${demoDatabase(DEMO_GENERATION)}`;

/** The demos that have ended, read before anything forgets them. */
const OLD_DEMOS = leftovers();

/** Deletes the files of demos that have ended; any that fails is tried again at the next start. */
async function clearOldDemos() {
  if (!OLD_DEMOS.generations.length) return;
  let failed = false;
  for (const g of OLD_DEMOS.generations) {
    for (const name of [demoDatabase(g), `backups-${demoDatabase(g)}`]) {
      await deleteDatabaseAsync(name).catch((e: unknown) => {
        if (!/not (exist|found)|no such/i.test(e instanceof Error ? e.message : String(e))) failed = true;
      });
    }
  }
  if (!failed) OLD_DEMOS.cleaned('files');
}
/** Set once the app had to open a backup; the user is told until they dismiss it. */
export interface Recovery { time: string; backup: string | null; broken: string }

interface Vault extends BackupVault {
  get(key: string): Promise<string | null>;
  set(key: string, value: string | null): Promise<void>;
  /** All in one transaction; null removes. */
  write(values: Record<string, string | null>): Promise<void>;
}

async function openVault(): Promise<Vault> {
  const db = await openDatabaseAsync(VAULT);
  const set = async (key: string, value: string | null) => {
    if (value === null) await db.runAsync('DELETE FROM meta WHERE key=?', key);
    else await db.runAsync('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);
  };
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS backups(id TEXT PRIMARY KEY, time TEXT NOT NULL, key TEXT NOT NULL, tags TEXT NOT NULL, size INTEGER NOT NULL, bytes BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  return {
    async list() {
      const rows = await db.getAllAsync<Omit<BackupInfo, 'tags'> & { tags: string }>('SELECT id,time,key,tags,size FROM backups');
      return rows.map((r) => ({ ...r, tags: JSON.parse(r.tags) as BackupTag[] }));
    },
    async put(info, bytes, drop) {
      await db.withTransactionAsync(async () => {
        await db.runAsync('INSERT INTO backups VALUES(?,?,?,?,?,?)', info.id, info.time, info.key, JSON.stringify(info.tags), info.size, bytes);
        for (const id of drop) await db.runAsync('DELETE FROM backups WHERE id=?', id);
      });
    },
    async tag(id, tags) {
      await db.runAsync('UPDATE backups SET tags=? WHERE id=?', JSON.stringify(tags), id);
    },
    async bytes(id) {
      return (await db.getFirstAsync<{ bytes: Uint8Array }>('SELECT bytes FROM backups WHERE id=?', id))?.bytes ?? null;
    },
    async get(key) {
      return (await db.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key=?', key))?.value ?? null;
    },
    set,
    write: (values) => db.withTransactionAsync(async () => {
      for (const [key, value] of Object.entries(values)) await set(key, value);
    }),
  };
}

/** A copy of a WAL database says so in its header, and a database in memory cannot use WAL. */
function withoutWal(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes);
  out[18] = out[19] = 1;
  return out;
}

async function openCopy(bytes: Uint8Array): Promise<OpenCopy & { db: SQLiteDatabase }> {
  const db = await deserializeDatabaseAsync(withoutWal(bytes));
  return {
    db,
    async verify() {
      await healthy(db);
      await db.getFirstAsync('SELECT count(*) FROM records');
    },
    async records() {
      return (await db.getAllAsync<Parameters<typeof decodeRecord>[0]>(`SELECT ${RECORD_COLUMNS} FROM records`)).map(decodeRecord);
    },
    async types() {
      // A backup made before types had ids holds none by id.
      const rows = await db.getAllAsync<{ id: string; name: string; def: string; removed: string | null }>('SELECT id,name,def,removed FROM types').catch(() => []);
      return rows.map((r) => ({ id: r.id, name: r.name, def: JSON.parse(r.def), removed: r.removed }));
    },
    close: () => db.closeAsync(),
  };
}

/** Throws when the file is damaged. */
async function healthy(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<Record<string, string>>('PRAGMA quick_check(1)');
  const answer = row && Object.values(row)[0];
  if (answer !== 'ok') throw new Error('database disk image is malformed: ' + answer);
}
const damaged = (e: unknown) => /malformed|not a database|corrupt/i.test(e instanceof Error ? e.message : String(e));

/**
 * `opened` runs on the database once it is open and before any synchronous
 * call reaches it: the web uses it to make room in the file (sqlite.web.ts).
 */
export function createDevice(connect: (db: SQLiteDatabase) => SqlConnection, serialize: (db: SQLiteDatabase) => Uint8Array | Promise<Uint8Array>,
  opened?: (db: SQLiteDatabase) => Promise<void>) {
  let live: SQLiteDatabase | undefined;
  let vault: Promise<Vault> | undefined;
  let preparing: Promise<void> | undefined;
  const theVault = () => (vault ??= openVault().catch((e) => {
    vault = undefined;
    throw e;
  }));

  /** Opens the newest good backup under a new name. The broken file stays where it is. */
  async function recover(broken: string): Promise<SQLiteDatabase> {
    const v = await theVault();
    const list = (await v.list()).sort((a, b) => (a.time < b.time ? 1 : -1));
    for (const info of list) {
      try {
        const bytes = await v.bytes(info.id);
        if (!bytes) continue;
        const copy = await openCopy(bytes);
        try {
          await copy.verify();
          const name = `rooms-${Date.now()}.db`;
          const db = await openDatabaseAsync(name);
          await backupDatabaseAsync({ sourceDatabase: copy.db, destDatabase: db });
          await healthy(db);
          await v.set('database', name);
          await v.set('recovery', JSON.stringify({ time: new Date().toISOString(), backup: info.time, broken } satisfies Recovery));
          return db;
        } finally {
          await copy.close();
        }
      } catch (error) {
        console.warn('A backup could not be opened', error instanceof Error ? error.message : error);
      }
    }
    throw new Error('The database is damaged and no backup opens');
  }

  async function prepareOnce() {
    await clearOldDemos();
    const v = await theVault().catch(() => null);
    const name = (await v?.get('database').catch(() => null)) ?? MAIN;
    let db: SQLiteDatabase;
    try {
      db = await openDatabaseAsync(name);
      await healthy(db);
    } catch (e) {
      if (!damaged(e)) throw e;
      db = await recover(name);
    }
    const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))!.user_version;
    if (version > 0 && version < DATABASE_VERSION) {
      const bytes = await serialize(db);
      const copy = await openCopy(bytes);
      try {
        await copy.verify();
      } finally {
        await copy.close();
      }
      const time = new Date().toISOString();
      const key = `v${version}`;
      await (await theVault()).put({ id: `${time}-${key}`, time, key, tags: ['change'], size: bytes.length }, bytes, []);
    }
    await opened?.(db);
    live = db;
  }
  const prepare = () => (preparing ??= prepareOnce().catch((e) => {
    preparing = undefined;
    throw e;
  }));

  const store = new DataStore(() => {
    if (!live) throw new Error('The database is not open yet');
    return connect(live);
  }, prepare);
  const backups = new Backups({
    store,
    vault: theVault,
    async copy() {
      await prepare();
      return serialize(live!);
    },
    open: openCopy,
  });
  const recovery = {
    async get(): Promise<Recovery | null> {
      const saved = await (await theVault()).get('recovery');
      return saved ? (JSON.parse(saved) as Recovery) : null;
    },
    dismiss: async () => (await theVault()).set('recovery', null),
  };
  /** The parts of the archive that are database files (§5.12). `name`, `use` and `write` run before the main database opens. */
  const archive: Pick<ArchiveSources, 'notes' | 'database'> = {
    notes: {
      get: async (key) => (await theVault()).get(key),
      write: async (values) => (await theVault()).write(values),
    },
    database: {
      async copy() {
        await prepare();
        return serialize(live!);
      },
      async check(bytes) {
        let version: number;
        try {
          const copy = await openCopy(bytes);
          try {
            await copy.verify();
            version = (await copy.db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))!.user_version;
          } finally {
            await copy.close();
          }
        } catch {
          throw new ArchiveError('damaged');
        }
        if (version > DATABASE_VERSION) throw new ArchiveError('newer');
      },
      name: async () => (await (await theVault()).get('database')) ?? MAIN,
      use: async (name) => (await theVault()).set('database', name),
      async write(bytes) {
        const copy = await openCopy(bytes);
        try {
          const name = `rooms-${Date.now()}.db`;
          const db = await openDatabaseAsync(name);
          try {
            await backupDatabaseAsync({ sourceDatabase: copy.db, destDatabase: db });
            await healthy(db);
          } finally {
            await db.closeAsync();
          }
          return name;
        } finally {
          await copy.close();
        }
      },
      drop: (name) => deleteDatabaseAsync(name).catch(() => undefined),
    },
  };
  return { store, backups, recovery, archive };
}
