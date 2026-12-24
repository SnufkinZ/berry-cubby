import { dataLimits, type RoomTypes, type StoredCheckpoint, type StorageRoom } from '../protocol/persistence';
import { compileQuery } from './query';
import { Catalog, isBuiltIn, fieldsToIds, fieldsToNames, nameIn, queryToIds, rowToNames, specOfDef, writeToIds } from './catalog';
import { checkType, DataError, fieldsFor, reject, sameValue, specsOf, type Bindings, type FieldPatch, type Fields, type Query, type Results, type Row, type TypeName, type TypeSpec, type Types, type Write } from './schema';
import { migrateToIds, readCatalog, removedFields, removedTypes, restoreRemovedField, restoreRemovedType, reviveType } from './structures';
import type { Entry } from './catalog';
import { grant } from './permissions';
import { canonical } from '../protocol/canonical';
import { appClock } from '../time/appClock';

export type HerWrite =
  | { op: 'create'; type: TypeName; owner: 'user' | 'me'; fields: Fields }
  | { op: 'update'; type: TypeName; id: string; fields: FieldPatch }
  | { op: 'delete'; type: TypeName; id: string };
/** Enough to take one of her writes back; `updatedAt` is the record's value right after the write. */
export interface RecordUndo { op: HerWrite['op']; type: TypeName; id: string; updatedAt: string; before: FieldPatch }
/** `fields`: what the write set. No `undo` when nothing changed. */
export type ActResult =
  | { ok: true; id: string; title: string; undo?: RecordUndo; fields: FieldPatch }
  | { ok: false; reason: 'changed' | 'duplicate' };
export interface StoredRecord {
  id: string; type: TypeName; owner: string; createdAt: string; updatedAt: string; deletedAt: string | null; fields: Fields;
}
const ACT_KEY_DAYS = 30;
/** How long a value that was written over can be put back from the store itself. */
const KEPT_DAYS = 90;
export const DATABASE_VERSION = 9;
export const RECORD_COLUMNS = 'id,type,owner,createdAt,updatedAt,deletedAt,fields';
/** Who wrote: the user through a room, or her. */
interface Writer { actor: 'user' | 'her'; room?: string; hash?: string }
/** One write that can be taken back: the record before it, or null when the write made it. */
export interface KeptWrite {
  seq: number; time: string; actor: string; room: string | null; hash: string | null; op: string;
  type: TypeName; id: string; before: StoredRecord | null; after: string;
}

type Param = string | number | null;
export interface SqlConnection {
  execSync(sql: string): void;
  runSync(sql: string, ...args: Param[]): unknown;
  getFirstSync<T>(sql: string, ...args: Param[]): T | null;
  getAllSync<T>(sql: string, ...args: Param[]): T[];
}
type RawRow = { id: string; type: TypeName; owner: string; createdAt: string; updatedAt: string; fields: string };
type Saved = { hash: string; checkpoint: string; revision: number; script: string | null };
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

/** A record's `updatedAt` always rises when it is written (data layer §5.8). */
export function nextStamp(db: SqlConnection, id: string, now: string) {
  const last = db.getFirstSync<{ updatedAt: string }>('SELECT updatedAt FROM records WHERE id=?', id)?.updatedAt;
  return last !== undefined && last >= now ? new Date(Date.parse(last) + 1).toISOString() : now;
}

export function decodeRecord(row: Omit<StoredRecord, 'fields'> & { fields: string }): StoredRecord {
  return { ...row, fields: JSON.parse(row.fields) };
}

/** Keeps what a write replaced (data layer §5.11). `before` is read before the write, and this runs after it. */
function keep(db: SqlConnection, by: Writer, op: string, before: StoredRecord | null, id: string, now: string) {
  const after = storedRecord(db, id)!;
  db.runSync('INSERT INTO kept(time,actor,room,hash,op,type,id,before,after) VALUES(?,?,?,?,?,?,?,?,?)',
    now, by.actor, by.room ?? null, by.hash ?? null, op, after.type, id, before && JSON.stringify(before), after.updatedAt);
  db.runSync('DELETE FROM kept WHERE time<?', new Date(Date.parse(now) - KEPT_DAYS * 86_400_000).toISOString());
}

/** The write itself, by ids, with what it replaced kept in the same transaction. */
function applyWrite(db: SqlConnection, w: Write, now: string, by: Writer, types: Types, owner = 'user', label?: (key: string) => string): FieldPatch {
  const before = typeof w.id === 'string' ? storedRecord(db, w.id) : null;
  const changed = writeRecord(db, w, now, owner, types, label);
  if (w.op !== 'update' || Object.keys(changed).length) keep(db, by, w.op, before, w.id, now);
  return changed;
}

function writeRecord(db: SqlConnection, w: Write, now: string, owner: string, types: Types, label?: (key: string) => string): FieldPatch {
  if (typeof w.id !== 'string' || !w.id) reject('Expected record id');
  if (w.op === 'remove') {
    const row = db.getFirstSync('SELECT id FROM records WHERE id=? AND type=? AND deletedAt IS NULL', w.id, w.type);
    if (!row) reject('Record does not exist');
    db.runSync('UPDATE records SET deletedAt=?,updatedAt=? WHERE id=?', now, nextStamp(db, w.id, now), w.id);
    return {};
  }
  if (w.op !== 'insert' && w.op !== 'update') reject('Unknown write operation');
  const fields = fieldsFor(w.type, w.fields, w.op === 'insert', types, false, label);
  const spec = types(w.type)!;
  for (const [key, value] of Object.entries(fields))
    if (spec[key].kind === 'ref' && typeof value === 'string' && !db.getFirstSync('SELECT id FROM records WHERE type=? AND id=? AND deletedAt IS NULL', spec[key].of!, value))
      reject(`Referenced ${label?.(key) ?? key} does not exist`);
  if (w.op === 'insert') {
    db.runSync("INSERT INTO records VALUES(?,?,?,?,?,?,NULL)", w.id, w.type, owner, now, now, JSON.stringify(fields));
    return fields;
  }
  const prior = db.getFirstSync<{ fields: string }>('SELECT fields FROM records WHERE id=? AND type=? AND deletedAt IS NULL', w.id, w.type);
  if (!prior) reject('Record does not exist');
  const stored: Fields = JSON.parse(prior.fields);
  const changed: FieldPatch = {};
  for (const [key, value] of Object.entries(fields)) {
    if (sameValue(stored[key] ?? null, value)) continue;
    changed[key] = value;
    if (value === null) delete stored[key];
    else stored[key] = value;
  }
  db.runSync('UPDATE records SET fields=?,updatedAt=? WHERE id=?', JSON.stringify(stored), nextStamp(db, w.id, now), w.id);
  return changed;
}

export type LogEntry = { time: string; actor: 'user' | 'her'; room?: string; hash?: string; op: Write['op'] | 'restore' | 'convert'; type: TypeName; id: string; fields: FieldPatch };
export function appendLog(db: SqlConnection, e: LogEntry) {
  const entry = JSON.stringify(e);
  const bytes = new TextEncoder().encode(entry).length + 8;
  db.runSync('INSERT INTO change_log(entry,bytes) VALUES(?,?)', entry, bytes);
  return bytes;
}

export function storedRecord(db: SqlConnection, id: string): StoredRecord | null {
  const row = db.getFirstSync<Omit<StoredRecord, 'fields'> & { fields: string }>(
    `SELECT ${RECORD_COLUMNS} FROM records WHERE id=?`, id);
  return row && decodeRecord(row);
}

export function trimLog(db: SqlConnection, added: number) {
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

/** Makes a record what it was, as a new recorded change; null means it did not exist yet. Returns its type if anything changed. */
function setRecord(db: SqlConnection, id: string, to: StoredRecord | null, actor: 'user' | 'her', time: string): TypeName | undefined {
  const now = storedRecord(db, id);
  if (to) checkType(to.type);
  if (!to && (!now || now.deletedAt !== null)) return undefined;
  if (to && now && now.type === to.type && now.deletedAt === to.deletedAt && now.owner === to.owner && canonical(now.fields) === canonical(to.fields)) return undefined;
  const stamp = nextStamp(db, id, time);
  if (!to) db.runSync('UPDATE records SET deletedAt=?,updatedAt=? WHERE id=?', time, stamp, id);
  else db.runSync(`INSERT INTO records(${RECORD_COLUMNS}) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    type=excluded.type,owner=excluded.owner,updatedAt=excluded.updatedAt,deletedAt=excluded.deletedAt,fields=excluded.fields`,
    id, to.type, to.owner, to.createdAt, stamp, to.deletedAt, JSON.stringify(to.fields));
  const type = (to ?? now!).type;
  keep(db, { actor }, 'restore', now, id, time);
  trimLog(db, appendLog(db, { time, actor, op: 'restore', type, id, fields: to?.fields ?? {} }));
  return type;
}

export class DataStore {
  private connection?: SqlConnection;
  private sessionId?: string;
  private turnNumber = 0;
  readonly listeners = new Set<(types: Set<TypeName>) => void>();
  /** Records the user wrote through a room, once committed. */
  readonly recordListeners = new Set<(w: { type: TypeName; id: string }) => void>();
  constructor(private open: () => SqlConnection, readonly prepare?: () => Promise<void>) {}
  private catalogCache?: Catalog;
  /** Her types by id, with what a change not yet committed would make. */
  catalog(pending?: RoomTypes): Catalog {
    this.catalogCache ??= this.read(db => readCatalog(db));
    return this.catalogCache.with(pending);
  }
  /** The store's types as a room's trial needs them: with what its change would make, and the types its binding names that the store never had. */
  private catalogFor(room?: { types?: RoomTypes; pending?: RoomTypes }): Catalog {
    const base = this.catalog();
    const fresh = Object.entries(room?.types ?? {}).filter(([, d]) => d && typeof d.id === 'string' && !base.entry(d.id) && !isBuiltIn(d.id));
    return fresh.length || room?.pending ? base.with({ ...Object.fromEntries(fresh), ...room?.pending }) : base;
  }
  /** The types as a room sees them (§4.1.1); without a room, as she does. */
  view(room?: { types?: RoomTypes; pending?: RoomTypes }, hidden = false): Bindings {
    return this.catalogFor(room).view(room?.types, hidden);
  }
  /** Specs by the names a room, or she, uses. */
  types(room?: { types?: RoomTypes; pending?: RoomTypes }): Types {
    const specs = specsOf(this.view(room));
    return type => (Object.hasOwn(specs, type) ? specs[type] : undefined);
  }
  /** Her types and her fields on built-in ones, by name, as she would write them. */
  storedTypes(): Record<string, TypeSpec> {
    const cat = this.catalog();
    const view = cat.current();
    return Object.fromEntries(Object.entries(cat.hers()).map(([name, def]) => [name, specOfDef(view, def)]));
  }
  /** The ids of the types a room names. */
  typeIds(room: { types?: RoomTypes } | undefined, names: Iterable<TypeName>): Set<string> {
    const view = this.view(room);
    return new Set([...names].map(n => view[n]?.id ?? n));
  }
  /** A record's fields by the names she sees now. */
  named(r: StoredRecord): StoredRecord & { typeName: string } {
    const view = this.view(undefined, true);
    const name = nameIn(view, r.type);
    return { ...r, typeName: name, fields: fieldsToNames(view[name], r.fields) as Fields };
  }
  /** Checks a room's query as `query` would. */
  checkQuery(pkg: StorageRoom, q: Query) {
    compileQuery(queryToIds(this.view(pkg), q), this.catalogFor(pkg).ids());
  }
  /** Call after a transaction that may have changed types. */
  typesChanged() {
    this.catalogCache = undefined;
  }
  private db() {
    if (this.connection) return this.connection;
    const db = this.open();
    const version = () => db.getFirstSync<{ user_version: number }>('PRAGMA user_version')!.user_version;
    const hasOwners = () => !!db.getFirstSync("SELECT 1 FROM sqlite_master WHERE type='table' AND name='owners'");
    const initial = version();
    if (initial > DATABASE_VERSION) throw new Error('Unsupported database version');
    if (initial < DATABASE_VERSION || !hasOwners()) transaction(db, () => {
      const from = version();
      if (from > DATABASE_VERSION) throw new Error('Unsupported database version');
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
      if (from < 4) db.execSync(`
      CREATE TABLE acts(key TEXT PRIMARY KEY, time TEXT NOT NULL, write TEXT NOT NULL, result TEXT NOT NULL);
      PRAGMA user_version=4;
      `);
      if (from < 5) db.execSync(`
      CREATE TABLE kept(seq INTEGER PRIMARY KEY AUTOINCREMENT, time TEXT NOT NULL, actor TEXT NOT NULL, room TEXT, hash TEXT,
        op TEXT NOT NULL, type TEXT NOT NULL, id TEXT NOT NULL, before TEXT, after TEXT NOT NULL);
      CREATE INDEX kept_record ON kept(id,seq);
      CREATE INDEX kept_room ON kept(room,time);
      CREATE INDEX kept_time ON kept(time);
      PRAGMA user_version=5;
      `);
      if (from < 6) db.execSync(`
      ALTER TABLE room_state ADD COLUMN script TEXT;
      CREATE TABLE aside(room TEXT NOT NULL, script TEXT NOT NULL, time TEXT NOT NULL, checkpoint TEXT NOT NULL, PRIMARY KEY(room,script));
      PRAGMA user_version=6;
      `);
      if (from < 7) db.execSync(`
      CREATE TABLE types(name TEXT PRIMARY KEY, fields TEXT NOT NULL, room TEXT NOT NULL, time TEXT NOT NULL);
      PRAGMA user_version=7;
      `);
      if (from < 8) migrateToIds(db);
      if (from < 9) db.execSync(`
      ALTER TABLE rooms ADD COLUMN removed TEXT;
      PRAGMA user_version=9;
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
  /**
   * Where the ids of the records she creates come from. The demo sets its
   * own, so a replay makes the same ids as the recording (design_agent §4.10).
   */
  herIds: () => string = () => this.idBase();
  idBase() {
    this.sessionId ??= available(() => this.db().getFirstSync<{ prefix: string }>('SELECT hex(randomblob(16)) AS prefix')!.prefix);
    const timestamp = appClock.now().toString(16).padStart(12, '0');
    return timestamp + '-' + this.sessionId + '-' + (++this.turnNumber).toString(16).padStart(12, '0');
  }
  load(room: string) {
    return available(() => {
      const row = this.db().getFirstSync<Saved>('SELECT hash,checkpoint,revision,script FROM room_state WHERE room=?', room);
      if (!row) return null;
      const { state, dates, random }: StoredCheckpoint = JSON.parse(row.checkpoint);
      return { hash: row.hash, revision: row.revision, script: row.script ?? row.hash, checkpoint: { state, dates, random } };
    });
  }
  /** The state set aside when the room left this script (docs/design_data_layer.md §5.3). */
  aside(room: string, script: string): StoredCheckpoint | null {
    return available(() => {
      const row = this.db().getFirstSync<{ checkpoint: string }>('SELECT checkpoint FROM aside WHERE room=? AND script=?', room, script);
      return row && JSON.parse(row.checkpoint);
    });
  }
  /** Counts what the room itself has committed, whatever happened to records. */
  stateRevision(room: string): number {
    return available(() => this.db().getFirstSync<{ r: number }>('SELECT revision AS r FROM room_state WHERE room=?', room)?.r ?? 0);
  }
  /** Changes whenever the room's committed state or any stored record changes (engine §4.3, trial expansion). */
  revisionKey(room: string) {
    return available(() => {
      const row = this.db().getFirstSync<{ r: number | null; s: number | null }>(
        "SELECT (SELECT revision FROM room_state WHERE room=?) AS r, (SELECT seq FROM sqlite_sequence WHERE name='change_log') AS s", room);
      return `${row?.r ?? 0}.${row?.s ?? 0}`;
    });
  }
  query(pkg: StorageRoom, q: Query, hidden = false): Results[string] {
    grant(pkg.data, q.type, false);
    const view = this.view(pkg, hidden);
    const { where, args, limit, order } = compileQuery(queryToIds(view, q), this.catalogFor(pkg).ids());
    const out = (row: RawRow) => rowToNames(view, decode(row));
    return available(() => {
      const db = this.db();
      const from = ' FROM records WHERE ' + where;
      const columns = 'SELECT id,type,owner,createdAt,updatedAt,fields';
      if (q.id !== undefined) {
        const record = db.getFirstSync<RawRow>(columns + from, ...args);
        return record && out(record);
      }
      const { total } = db.getFirstSync<{ total: number }>('SELECT count(*) AS total' + from, ...args)!;
      const items = db.getAllSync<RawRow>(columns + from + ' ORDER BY ' + order + ' LIMIT ?', ...args, limit).map(out);
      return { total, items };
    });
  }
  /** A room's write by names, checked and turned into ids; applied in the transaction `db` is in. */
  private roomWrite(db: SqlConnection, pkg: StorageRoom, w: Write, now: string, view: Bindings, cat: Catalog) {
    grant(pkg.data, w.type, true);
    const stored = writeToIds(view, w);
    return { stored, changed: applyWrite(db, stored, now, { actor: 'user', room: pkg.id, hash: pkg.hash }, cat.ids(), 'user', cat.label(view, stored.type)) };
  }
  commit(pkg: StorageRoom, cp: StoredCheckpoint, previous: StoredCheckpoint | undefined, writes: Write[], now: string, prefix: string, writable: boolean, expectedRevision?: number,
    script?: { key: string; aside?: { script: string; checkpoint: StoredCheckpoint } }) {
    if (writes.length && !writable) reject('Only user input can write records');
    if (writes.length > dataLimits.writes) throw new DataError('data_limit', 'Too many writes');
    const persisted = (c: StoredCheckpoint) => JSON.stringify({ state: c.state, dates: c.dates, random: c.random });
    const encoded = persisted(cp);
    if (new TextEncoder().encode(encoded).length > dataLimits.persistedBytes) throw new DataError('data_limit', 'Room state exceeds its size limit');
    const stateChanged = !previous || encoded !== persisted(previous);
    if (!stateChanged && !writes.length) return expectedRevision;
    const view = this.view(pkg), cat = this.catalogFor(pkg);
    const committed = available(() => {
      const db = this.db();
      return transaction(db, () => {
        const revision = db.getFirstSync<{ revision: number }>('SELECT revision FROM room_state WHERE room=?', pkg.id)?.revision ?? 0;
        if (expectedRevision !== undefined && revision !== expectedRevision) throw new StaleRoomState();
        let inserted = 0;
        let logBytes = 0;
        for (const w of writes) {
          if (w.op === 'insert' && w.id !== prefix + '-' + (++inserted)) reject('Invalid insert id');
          const { stored, changed } = this.roomWrite(db, pkg, w, now, view, cat);
          logBytes += appendLog(db, { time: now, actor: 'user', room: pkg.id, hash: pkg.hash, op: w.op, type: stored.type, id: w.id, fields: changed });
        }
        if (logBytes) trimLog(db, logBytes);
        if (stateChanged) db.runSync('INSERT INTO room_state(room,hash,checkpoint,revision,script) VALUES(?,?,?,?,?) ON CONFLICT(room) DO UPDATE SET hash=excluded.hash, checkpoint=excluded.checkpoint, revision=excluded.revision, script=excluded.script', pkg.id, pkg.hash, encoded, revision + 1, script?.key ?? null);
        if (script?.aside) {
          db.runSync('DELETE FROM aside WHERE room=? AND script=?', pkg.id, script.key);
          db.runSync('INSERT INTO aside VALUES(?,?,?,?) ON CONFLICT(room,script) DO UPDATE SET time=excluded.time, checkpoint=excluded.checkpoint',
            pkg.id, script.aside.script, now || appClock.iso(), persisted(script.aside.checkpoint));
        }
        return stateChanged ? revision + 1 : revision;
      });
    });
    for (const { type, id } of writes) for (const listener of [...this.recordListeners]) {
      try {
        listener({ type, id });
      } catch (error) {
        console.error('Record listener failed', error);
      }
    }
    return committed;
  }

  /** Whether a room's turn would be committed: runs its writes and rolls them back. Throws what `commit` would. */
  rehearse<T>(pkg: StorageRoom, cp: StoredCheckpoint, turns: { writes: Write[]; now: string; prefix: string }[], read: () => T): T {
    if (new TextEncoder().encode(JSON.stringify({ state: cp.state, dates: cp.dates, random: cp.random })).length > dataLimits.persistedBytes)
      throw new DataError('data_limit', 'Room state exceeds its size limit');
    if (!turns.some(t => t.writes.length)) return read();
    const view = this.view(pkg), cat = this.catalogFor(pkg);
    return available(() => {
      const db = this.db();
      db.execSync('BEGIN IMMEDIATE');
      try {
        for (const { writes, now, prefix } of turns) {
          let inserted = 0;
          for (const w of writes) {
            if (w.op === 'insert' && w.id !== prefix + '-' + (++inserted)) reject('Invalid insert id');
            this.roomWrite(db, pkg, w, now, view, cat);
          }
        }
        return read();
      } finally {
        db.execSync('ROLLBACK');
      }
    });
  }

  // ── her writes (docs/design_data_layer.md §5.8) ──────────────────────────

  record(id: string): StoredRecord | null {
    return this.read(db => storedRecord(db, id));
  }
  /** Every live record is readable on her behalf, hidden fields too. */
  records(q: Query) {
    const types = [q.type];
    return this.query({ id: 'her', hash: '', data: { read: types, write: [] } }, q, true) as { total: number; items: Row[] };
  }
  /** Whether a write was committed under this key. */
  acted(key: string): boolean {
    return this.read(db => !!db.getFirstSync('SELECT 1 FROM acts WHERE key=?', key));
  }
  act(r: { key: string; write: HerWrite; expect?: string }, time = appClock.iso()): ActResult {
    const w = r.write;
    const newId = w.op === 'create' ? this.herIds() + '-1' : w.id;
    let touched = false;
    const result = this.write((db): ActResult => {
      checkType(w.type);
      const view = this.view(), cat = this.catalog();
      const def = view[w.type] ?? reject('Unknown record type ' + w.type);
      const label = cat.label(view, def.id);
      const written = canonical(w);
      const prior = db.getFirstSync<{ write: string; result: string }>('SELECT write,result FROM acts WHERE key=?', r.key);
      if (prior) return prior.write === written ? JSON.parse(prior.result) : { ok: false, reason: 'duplicate' };
      const before = w.op === 'create' ? null : storedRecord(db, w.id);
      if (w.op !== 'create' && (!before || before.deletedAt !== null || before.type !== def.id)) reject('Record does not exist');
      if (before && r.expect !== undefined && before.updatedAt !== r.expect) return { ok: false, reason: 'changed' };
      const op = w.op === 'create' ? 'insert' as const : w.op === 'delete' ? 'remove' as const : 'update' as const;
      let changes: FieldPatch = {};
      const stored = w.op === 'delete' ? undefined : fieldsToIds(def, w.fields);
      const unchanged = w.op === 'update' && Object.entries(fieldsFor(def.id, stored, false, cat.ids(), false, label)).every(([k, v]) => sameValue(before!.fields[k] ?? null, v));
      if (!unchanged) {
        changes = applyWrite(db, { op, type: def.id, id: newId, ...(stored && { fields: stored }) } as Write, time, { actor: 'her' }, cat.ids(), w.op === 'create' ? w.owner : undefined, label);
        trimLog(db, appendLog(db, { time, actor: 'her', op, type: def.id, id: newId, fields: changes }));
        touched = true;
      }
      const after = storedRecord(db, newId)!;
      const shown = fieldsToNames(def, after.fields);
      const done: ActResult = {
        ok: true, id: newId, title: String(shown.title ?? shown.body ?? ''), fields: fieldsToNames(def, changes),
        ...(!unchanged && { undo: { op: w.op, type: w.type, id: newId, updatedAt: after.updatedAt,
          before: fieldsToNames(def, Object.fromEntries(Object.keys(changes).map(k => [k, before?.fields[k] ?? null]))) } }),
      };
      db.runSync('DELETE FROM acts WHERE time<?', new Date(Date.parse(time) - ACT_KEY_DAYS * 86_400_000).toISOString());
      db.runSync('INSERT INTO acts VALUES(?,?,?,?)', r.key, time, written, JSON.stringify(done));
      return done;
    });
    if (touched) this.changed(this.view()[w.type]?.id ?? w.type);
    return result;
  }
  /** The user takes one of her writes back, unless the record has changed since. */
  takeBack({ key, undo: u }: { key: string; undo: RecordUndo }, time = appClock.iso()): { ok: true } | { ok: false; reason: 'changed' | 'refused' } {
    let touched = false;
    let result: { ok: true } | { ok: false; reason: 'changed' | 'refused' };
    try {
      result = this.write((db) => {
        const written = canonical({ takeBack: u });
        const prior = db.getFirstSync<{ write: string }>('SELECT write FROM acts WHERE key=?', key);
        if (prior) return prior.write === written ? { ok: true as const } : { ok: false as const, reason: 'refused' as const };
        const row = storedRecord(db, u.id);
        if (!row || row.updatedAt !== u.updatedAt) return { ok: false as const, reason: 'changed' as const };
        const view = this.view(), cat = this.catalog();
        const def = view[u.type] ?? reject('Unknown record type ' + u.type);
        const entry = { time, actor: 'user' as const, type: def.id, id: u.id };
        let bytes: number;
        if (u.op === 'delete') {
          db.runSync('UPDATE records SET deletedAt=NULL,updatedAt=? WHERE id=?', nextStamp(db, u.id, time), u.id);
          keep(db, { actor: 'user' }, 'restore', row, u.id, time);
          bytes = appendLog(db, { ...entry, op: 'restore', fields: {} });
        } else {
          const w: Write = u.op === 'create' ? { op: 'remove', type: def.id, id: u.id } : { op: 'update', type: def.id, id: u.id, fields: fieldsToIds(def, u.before) };
          bytes = appendLog(db, { ...entry, op: w.op, fields: applyWrite(db, w, time, { actor: 'user' }, cat.ids(), 'user', cat.label(view, def.id)) });
        }
        trimLog(db, bytes);
        db.runSync('INSERT INTO acts VALUES(?,?,?,?)', key, time, written, '{}');
        touched = true;
        return { ok: true as const };
      });
    } catch (e) {
      if (e instanceof DataError && e.code === 'data_rejected') return { ok: false, reason: 'refused' };
      throw e;
    }
    if (touched) this.changed(this.view()[u.type]?.id ?? u.type);
    return result;
  }

  // ── getting things back (docs/design_data_layer.md §5.11) ────────────────

  /** Equal keys mean equal stored data. */
  stateKey(): string {
    return this.read(db => JSON.stringify([
      db.getFirstSync("SELECT (SELECT seq FROM sqlite_sequence WHERE name='change_log') AS a, (SELECT seq FROM sqlite_sequence WHERE name='kept') AS b, (SELECT count(*) FROM records) AS c"),
      db.getFirstSync('SELECT count(*) AS n, sum(revision) AS r FROM room_state'),
      db.getFirstSync('SELECT count(*) AS v FROM versions'),
      db.getFirstSync('SELECT count(*) AS p, max(time) AS t FROM pins'),
      db.getFirstSync('SELECT count(*) AS l, max(time) AS t FROM layouts'),
    ]));
  }
  /** Removed records, latest first. They stay until the user empties the trash. */
  trash(limit = 50): { total: number; items: StoredRecord[] } {
    return this.read(db => ({
      total: db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM records WHERE deletedAt IS NOT NULL')!.n,
      items: db.getAllSync<Parameters<typeof decodeRecord>[0]>(
        `SELECT ${RECORD_COLUMNS} FROM records WHERE deletedAt IS NOT NULL ORDER BY deletedAt DESC,id LIMIT ?`, limit).map(decodeRecord),
    }));
  }
  /** The live records of a type, by ids, oldest first. */
  liveRecords(typeId: string, limit = 10_001): StoredRecord[] {
    return this.read(db => db.getAllSync<Parameters<typeof decodeRecord>[0]>(
      `SELECT ${RECORD_COLUMNS} FROM records WHERE type=? AND deletedAt IS NULL ORDER BY createdAt,id LIMIT ?`, typeId, limit).map(decodeRecord));
  }
  /** Puts a type back as a backup held it, unless it is live. */
  bringBackType(entry: Entry, actor: 'user' | 'her', time = appClock.iso()) {
    void actor;
    const done = this.write(db => reviveType(db, entry, time));
    if (done) this.structuresChanged(new Set([entry.id]));
    return done;
  }
  /** Tells open rooms and her that these types changed. */
  structuresChanged(ids: Set<string>) {
    this.typesChanged();
    if (ids.size) this.notify(ids);
  }
  /** Removed types, latest first; each comes back with its records (§5.11). */
  removedTypes() {
    return this.read(db => removedTypes(db));
  }
  /** Fields structure changes removed, latest first. */
  removedFields() {
    return this.read(db => removedFields(db));
  }
  /** Puts a removed field back with its values. Null when there is none by that name. */
  restoreField(type: string, field: string, actor: 'user' | 'her', time = appClock.iso()) {
    const result = this.write(db => restoreRemovedField(db, type, field, actor, time));
    if (result) this.structuresChanged(new Set([result.type]));
    return result;
  }
  /** Brings a removed type back from the trash. Null when there is none by that name. */
  restoreType(name: string, actor: 'user' | 'her', time = appClock.iso()) {
    const result = this.write(db => restoreRemovedType(db, name, actor, time));
    this.typesChanged();
    if (result) this.notify(new Set([result.type]));
    return result;
  }
  /** Physically deletes what is in the trash. Only the user's tap calls this. */
  emptyTrash(): number {
    return this.write(db => {
      const n = db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM records WHERE deletedAt IS NOT NULL')!.n;
      db.runSync('DELETE FROM kept WHERE id IN (SELECT id FROM records WHERE deletedAt IS NOT NULL)');
      db.runSync('DELETE FROM records WHERE deletedAt IS NOT NULL');
      db.runSync('DELETE FROM structure_records WHERE id NOT IN (SELECT id FROM records)');
      return n;
    });
  }
  /** Writes that can be taken back, latest first. */
  kept(f: { type?: TypeName; id?: string; room?: string; limit?: number } = {}): KeptWrite[] {
    const where = (['type', 'id', 'room'] as const).filter(k => f[k] !== undefined);
    return this.read(db => db.getAllSync<Omit<KeptWrite, 'before'> & { before: string | null }>(
      `SELECT * FROM kept${where.length ? ' WHERE ' + where.map(k => k + '=?').join(' AND ') : ''} ORDER BY seq DESC LIMIT ?`,
      ...where.map(k => f[k]!), f.limit ?? 50).map(row => ({ ...row, before: row.before === null ? null : JSON.parse(row.before) })));
  }
  /** Puts one record back as it was before a kept write, or out of the trash. */
  putBack(target: { seq: number } | { id: string }, actor: 'user' | 'her', time = appClock.iso()): StoredRecord | null {
    let type: TypeName | undefined;
    const result = this.write(db => {
      if ('seq' in target) {
        const row = db.getFirstSync<{ id: string; before: string | null }>('SELECT id,before FROM kept WHERE seq=?', target.seq);
        if (!row) return null;
        type = setRecord(db, row.id, row.before === null ? null : JSON.parse(row.before), actor, time);
        return storedRecord(db, row.id);
      }
      const row = storedRecord(db, target.id);
      if (!row || row.deletedAt === null) return null;
      type = setRecord(db, row.id, { ...row, deletedAt: null }, actor, time);
      return storedRecord(db, row.id);
    });
    if (type) this.changed(type);
    return result;
  }
  /** Takes back everything a room wrote since a time. Records written by others since are left, and named. */
  takeBackRoom(r: { room: string; since: string; until?: string; actor: 'user' | 'her' }, time = appClock.iso()): { restored: string[]; left: string[] } {
    const types = new Set<TypeName>();
    const until = r.until ?? '9999';
    const result = this.write(db => {
      const first = db.getAllSync<{ seq: number; id: string; before: string | null }>(
        'SELECT seq,id,before FROM kept WHERE seq IN (SELECT min(seq) FROM kept WHERE room=? AND time>=? AND time<? GROUP BY id) ORDER BY seq', r.room, r.since, until);
      const restored: string[] = [], left: string[] = [];
      for (const k of first) {
        const others = db.getFirstSync('SELECT 1 FROM kept WHERE id=? AND seq>? AND (room IS NULL OR room<>? OR time>=?)', k.id, k.seq, r.room, until);
        if (others) { left.push(k.id); continue; }
        const type = setRecord(db, k.id, k.before === null ? null : JSON.parse(k.before), r.actor, time);
        if (type) types.add(type);
        restored.push(k.id);
      }
      return { restored, left };
    });
    if (types.size) this.notify(types);
    return result;
  }
  /** Brings records back exactly as given, in one transaction. Returns how many changed. */
  setRecords(records: StoredRecord[], actor: 'user' | 'her', time = appClock.iso()): number {
    const types = new Set<TypeName>();
    const n = this.write(db => records.filter(r => {
      const type = setRecord(db, r.id, r, actor, time);
      if (type) types.add(type);
      return !!type;
    }).length);
    if (types.size) this.notify(types);
    return n;
  }
  private changed(type: TypeName) {
    this.notify(new Set([type]));
  }
  private notify(types: Set<TypeName>) {
    for (const listener of [...this.listeners]) listener(types);
  }
}
