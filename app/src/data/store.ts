import { dataLimits, type StoredCheckpoint, type StorageRoom } from '../protocol/persistence';
import { compileQuery } from './query';
import { DataError, fieldsFor, reject, type FieldPatch, type Fields, type Query, type Results, type Row, type TypeName, type Write } from './schema';
import { grant } from './permissions';

type Param = string | number | null;
export interface SqlConnection {
  execSync(sql: string): void;
  runSync(sql: string, ...args: Param[]): unknown;
  getFirstSync<T>(sql: string, ...args: Param[]): T | null;
  getAllSync<T>(sql: string, ...args: Param[]): T[];
}
type RawRow = { id: string; type: TypeName; owner: string; createdAt: string; updatedAt: string; fields: string };
type Saved = { hash: string; checkpoint: string; revision: number };
export class StaleRoomState extends DataError {
  constructor() { super('data_rejected', 'The saved room state changed in another connection'); }
}
function decode({ fields, ...base }: RawRow): Row { return { ...JSON.parse(fields), ...base }; }
function available<T>(action: () => T): T {
  try { return action(); } catch (e) {
    if (e instanceof DataError) throw e;
    throw new DataError('data_unavailable', e instanceof Error ? e.message : 'Storage unavailable');
  }
}
function transaction<T>(db: SqlConnection, action: () => T) {
  db.execSync('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.execSync('COMMIT');
    return result;
  } catch (error) { db.execSync('ROLLBACK'); throw error; }
}

function applyWrite(db: SqlConnection, w: Write, now: string): FieldPatch {
  if (typeof w.id !== 'string' || !w.id) reject('Expected record id');
  if (w.op === 'remove') {
    const row = db.getFirstSync('SELECT id FROM records WHERE id=? AND type=? AND deletedAt IS NULL', w.id, w.type);
    if (!row) reject('Record does not exist');
    db.runSync('UPDATE records SET deletedAt=?,updatedAt=? WHERE id=?', now, now, w.id);
    return {};
  }
  if (w.op !== 'insert' && w.op !== 'update') reject('Unknown write operation');
  const fields = fieldsFor(w.type, w.fields, w.op === 'insert');
  if (typeof fields.goal === 'string' && !db.getFirstSync("SELECT id FROM records WHERE type='goal' AND id=? AND deletedAt IS NULL", fields.goal))
    reject('Referenced goal does not exist');
  if (w.op === 'insert') {
    db.runSync("INSERT INTO records VALUES(?,?,'user',?,?,?,NULL)", w.id, w.type, now, now, JSON.stringify(fields));
    return fields;
  }
  const prior = db.getFirstSync<{ fields: string }>('SELECT fields FROM records WHERE id=? AND type=? AND deletedAt IS NULL', w.id, w.type);
  if (!prior) reject('Record does not exist');
  const stored: Fields = JSON.parse(prior.fields);
  const changed: FieldPatch = {};
  for (const [key, value] of Object.entries(fields)) {
    if ((stored[key] ?? null) === value) continue;
    changed[key] = value;
    if (value === null) delete stored[key];
    else stored[key] = value;
  }
  db.runSync('UPDATE records SET fields=?,updatedAt=? WHERE id=?', JSON.stringify(stored), now, w.id);
  return changed;
}

function trimLog(db: SqlConnection, added: number) {
  let size = db.getFirstSync<{ bytes: number }>('SELECT bytes FROM log_usage')!.bytes + added;
  if (size > dataLimits.changeLogBytes) {
    const cutoff = db.getFirstSync<{ seq: number; removed: number }>(
      'SELECT seq,removed FROM (SELECT seq,SUM(bytes) OVER (ORDER BY seq) AS removed FROM change_log) WHERE removed>=? ORDER BY seq LIMIT 1',
      size - dataLimits.changeLogBytes)!;
    db.runSync('DELETE FROM change_log WHERE seq<=?', cutoff.seq);
    size -= cutoff.removed;
  }
  db.runSync('UPDATE log_usage SET bytes=?', size);
}

export class DataStore {
  private connection?: SqlConnection;
  private sessionId?: string;
  private turnNumber = 0;
  readonly listeners = new Set<(types: Set<TypeName>) => void>();
  constructor(private open: () => SqlConnection, readonly prepare?: () => Promise<void>) {}
  private db() {
    if (this.connection) return this.connection;
    const db = this.open();
    const version = () => db.getFirstSync<{ user_version: number }>('PRAGMA user_version')!.user_version;
    const hasOwners = () => !!db.getFirstSync("SELECT 1 FROM sqlite_master WHERE type='table' AND name='owners'");
    const initial = version();
    if (initial > 3) throw new Error('Unsupported database version');
    if (initial < 3 || !hasOwners()) transaction(db, () => {
      const from = version();
      if (from > 3) throw new Error('Unsupported database version');
      if (!from) db.execSync(`
      CREATE TABLE records (id TEXT PRIMARY KEY, type TEXT NOT NULL, owner TEXT NOT NULL,
        createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, fields TEXT NOT NULL, deletedAt TEXT);
      CREATE INDEX live_records ON records(type,createdAt,id) WHERE deletedAt IS NULL;
      CREATE TABLE room_state (room TEXT PRIMARY KEY, hash TEXT NOT NULL, checkpoint TEXT NOT NULL);
      CREATE TABLE change_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, entry TEXT NOT NULL, bytes INTEGER NOT NULL);
      CREATE TABLE log_usage (bytes INTEGER NOT NULL);
      INSERT INTO log_usage VALUES (0);
      PRAGMA user_version=1;
      `);
      if (from < 2) db.execSync(`
      ALTER TABLE room_state ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
      PRAGMA user_version=2;
      `);
      if (from < 3) db.execSync(`
      CREATE TABLE objects(hash TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE versions(id TEXT PRIMARY KEY, room TEXT NOT NULL, n INTEGER NOT NULL,
        parent TEXT, manifest TEXT NOT NULL, time TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL,
        request TEXT UNIQUE, patch TEXT, source, reason TEXT, size TEXT, importance TEXT,
        changes TEXT NOT NULL, affectsHers INTEGER NOT NULL, UNIQUE(room,n));
      CREATE TABLE rooms(room TEXT PRIMARY KEY, head INTEGER NOT NULL, blueprint TEXT NOT NULL,
        pinnable INTEGER NOT NULL, undo TEXT NOT NULL, redo TEXT NOT NULL);
      CREATE TABLE pins(room TEXT NOT NULL, node TEXT NOT NULL, time TEXT NOT NULL, PRIMARY KEY(room,node));
      CREATE TABLE layouts(id TEXT PRIMARY KEY, room TEXT NOT NULL, name TEXT NOT NULL, time TEXT NOT NULL, version INTEGER NOT NULL);
      CREATE INDEX room_layouts ON layouts(room,time);
      PRAGMA user_version=3;
      `);
      if (!hasOwners()) {
        // Derived from versions. Replaying the immutable events also upgrades early v3 development databases.
        const events = (changes: string) => `json_each(${changes}) part
          CROSS JOIN json_each(part.value) event CROSS JOIN json_each(event.value) item
          WHERE part.key IN ('nodes','arts') AND event.key IN ('added','removed','changed')`;
        const upsert = `ON CONFLICT(room,part,id) DO UPDATE SET
          creator=coalesce(owners.creator,excluded.creator), last=excluded.last`;
        db.execSync(`
          CREATE TABLE owners(room TEXT NOT NULL, part TEXT NOT NULL, id TEXT NOT NULL,
            creator TEXT, last TEXT NOT NULL, PRIMARY KEY(room,part,id)) WITHOUT ROWID;
          INSERT INTO owners(room,part,id,creator,last)
            SELECT v.room,part.key,item.value,CASE WHEN event.key='added' THEN v.actor END,v.actor
            FROM versions v CROSS JOIN ${events('v.changes')} ORDER BY v.room,v.n ${upsert};
          CREATE TRIGGER version_owners AFTER INSERT ON versions BEGIN
            INSERT INTO owners(room,part,id,creator,last)
              SELECT NEW.room,part.key,item.value,CASE WHEN event.key='added' THEN NEW.actor END,NEW.actor
              FROM ${events('NEW.changes')} ${upsert};
          END;
        `);
      }
    });
    db.execSync('PRAGMA journal_mode=WAL');
    this.connection = db;
    return db;
  }
  read<T>(action: (db: SqlConnection) => T): T {
    return available(() => action(this.db()));
  }
  write<T>(action: (db: SqlConnection) => T): T {
    return this.read(db => transaction(db, () => action(db)));
  }
  idBase() {
    this.sessionId ??= available(() => this.db().getFirstSync<{ prefix: string }>('SELECT hex(randomblob(16)) AS prefix')!.prefix);
    const timestamp = Date.now().toString(16).padStart(12, '0');
    return timestamp + '-' + this.sessionId + '-' + (++this.turnNumber).toString(16).padStart(12, '0');
  }
  load(room: string) {
    return available(() => {
      const row = this.db().getFirstSync<Saved>('SELECT hash,checkpoint,revision FROM room_state WHERE room=?', room);
      if (!row) return null;
      const { state, dates, random }: StoredCheckpoint = JSON.parse(row.checkpoint);
      return { hash: row.hash, revision: row.revision, checkpoint: { state, dates, random } };
    });
  }
  /** Changes whenever the room's committed state or any stored record changes (engine §4.3, trial expansion). */
  revisionKey(room: string) {
    return available(() => {
      const row = this.db().getFirstSync<{ r: number | null; s: number | null }>(
        "SELECT (SELECT revision FROM room_state WHERE room=?) AS r, (SELECT seq FROM sqlite_sequence WHERE name='change_log') AS s", room);
      return `${row?.r ?? 0}.${row?.s ?? 0}`;
    });
  }
  query(pkg: StorageRoom, q: Query): Results[string] {
    grant(pkg.data, q.type, false);
    const { where, args, limit, order } = compileQuery(q);
    return available(() => {
      const db = this.db();
      const from = ' FROM records WHERE ' + where;
      const columns = 'SELECT id,type,owner,createdAt,updatedAt,fields';
      if (q.id !== undefined) {
        const record = db.getFirstSync<RawRow>(columns + from, ...args);
        return record && decode(record);
      }
      const { total } = db.getFirstSync<{ total: number }>('SELECT count(*) AS total' + from, ...args)!;
      const items = db.getAllSync<RawRow>(columns + from + ' ORDER BY ' + order + ' LIMIT ?', ...args, limit).map(decode);
      return { total, items };
    });
  }
  commit(pkg: StorageRoom, cp: StoredCheckpoint, previous: StoredCheckpoint | undefined, writes: Write[], now: string, prefix: string, writable: boolean, expectedRevision?: number) {
    if (writes.length && !writable) reject('Only user input can write records');
    if (writes.length > dataLimits.writes) throw new DataError('data_limit', 'Too many writes');
    const persisted = (c: StoredCheckpoint) => JSON.stringify({ state: c.state, dates: c.dates, random: c.random });
    const encoded = persisted(cp);
    if (new TextEncoder().encode(encoded).length > dataLimits.persistedBytes) throw new DataError('data_limit', 'Room state exceeds its size limit');
    const stateChanged = !previous || encoded !== persisted(previous);
    if (!stateChanged && !writes.length) return expectedRevision;
    return available(() => {
      const db = this.db();
      return transaction(db, () => {
        const revision = db.getFirstSync<{ revision: number }>('SELECT revision FROM room_state WHERE room=?', pkg.id)?.revision ?? 0;
        if (expectedRevision !== undefined && revision !== expectedRevision) throw new StaleRoomState();
        let inserted = 0;
        let logBytes = 0;
        for (const w of writes) {
          grant(pkg.data, w.type, true);
          if (w.op === 'insert' && w.id !== prefix + '-' + (++inserted)) reject('Invalid insert id');
          const changed = applyWrite(db, w, now);
          const entry = JSON.stringify({ time: now, actor: 'user', room: pkg.id, hash: pkg.hash, op: w.op, type: w.type, id: w.id, fields: changed });
          const bytes = new TextEncoder().encode(entry).length + 8;
          db.runSync('INSERT INTO change_log(entry,bytes) VALUES(?,?)', entry, bytes);
          logBytes += bytes;
        }
        if (logBytes) trimLog(db, logBytes);
        if (stateChanged) db.runSync('INSERT INTO room_state(room,hash,checkpoint,revision) VALUES(?,?,?,?) ON CONFLICT(room) DO UPDATE SET hash=excluded.hash, checkpoint=excluded.checkpoint, revision=excluded.revision', pkg.id, pkg.hash, encoded, revision + 1);
        return stateChanged ? revision + 1 : revision;
      });
    });
  }
}

