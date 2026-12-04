/**
 * Changes to her types, in the transaction of a room version: put, rename,
 * change, hide and remove, with what they replaced kept for Undo and the
 * trash (docs/design_data_layer.md §4.1.1, §5.11).
 */
import { canonical } from '../protocol/canonical';
import { Catalog, isBuiltIn, ownFields, specOfDef, type Entry } from './catalog';
import { BUILT_IN_DEFS, checkTypeSpec, DataError, fieldsFor, isObject, reject, sameField, specsOf, TYPE_LIMITS, valueFor, type Fields, type TypeDef } from './schema';
import { appendLog, nextStamp, storedRecord, trimLog, type SqlConnection, type StoredRecord } from './store';

/** The patch ops the store acts on. A `type.put` without `change` only binds the room to the type. */
export type StructureOp =
  | { op: 'type.put'; name: string; type: TypeDef; change?: true; base?: string; failed?: 'keep' }
  | { op: 'type.drop'; name: string; id?: string; remove?: true };
/** What a convert function made of each record, by record id: fields by ids, or why it failed. */
export type Converted = Map<string, { updatedAt: string; fields: Fields | null; error?: string }>;
export interface StructureContext { room: string; version: number; actor: 'user' | 'her'; time: string }

/** The definition a change was read against, to see whether it changed since. */
export const baseOf = (def: TypeDef | undefined) => canonical(def ?? null);

export function readCatalog(db: SqlConnection): Catalog {
  return new Catalog(db.getAllSync<{ id: string; name: string; def: string; removed: string | null }>('SELECT id,name,def,removed FROM types')
    .map(r => ({ id: r.id, name: r.name, def: JSON.parse(r.def), removed: r.removed })));
}
function save(db: SqlConnection, e: Entry, room: string, time: string) {
  db.runSync(`INSERT INTO types(id,name,def,room,time,removed) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    name=excluded.name,def=excluded.def,room=excluded.room,time=excluded.time,removed=excluded.removed`,
    e.id, e.name, JSON.stringify(ownFields(e.def)), room, time, e.removed);
}
const liveOf = (db: SqlConnection, type: string) => db.getAllSync<{ id: string }>('SELECT id FROM records WHERE type=? AND deletedAt IS NULL ORDER BY createdAt,id', type)
  .map(r => storedRecord(db, r.id)!);

/** A record's values that still fit a definition, by ids; what does not fit is left out. */
export function fitting(def: TypeDef, fields: Fields): Fields {
  const out: Fields = {};
  for (const f of Object.values(def.fields)) {
    if (!Object.hasOwn(fields, f.id)) continue;
    try { out[f.id] = valueFor(f, fields[f.id]); } catch (e) { if (!(e instanceof DataError)) throw e; }
  }
  return out;
}

/** Applies the structure ops of a version. Returns the ids of the types it changed. */
export function applyStructure(db: SqlConnection, ops: readonly unknown[], ctx: StructureContext, converted: Record<string, Converted> = {}): Set<string> {
  const changed = new Set<string>();
  for (const op of ops) {
    if (!isObject(op)) continue;
    if (op.op === 'type.put' && op.change) changed.add(putType(db, op as Extract<StructureOp, { op: 'type.put' }>, ctx, converted));
    else if (op.op === 'type.drop' && op.remove) changed.add(removeType(db, op as Extract<StructureOp, { op: 'type.drop' }>, ctx));
  }
  return changed;
}

function putType(db: SqlConnection, op: Extract<StructureOp, { op: 'type.put' }>, ctx: StructureContext, converted: Record<string, Converted>): string {
  const cat = readCatalog(db);
  const def = op.type;
  if (!isObject(def) || typeof def.id !== 'string' || !isObject(def.fields)) reject(`type ${op.name}: invalid definition`);
  const { id } = def;
  const old = cat.def(id);
  if (op.base !== undefined && baseOf(old) !== op.base) reject(`type ${op.name} changed since you read it; read it again`);
  const other = cat.byName(op.name);
  if (other && other.id !== id) reject(`a type named ${op.name} exists`);
  const ids = Object.values(def.fields).map(f => f.id);
  if (new Set(ids).size !== ids.length) reject(`type ${op.name}: two fields share an id`);
  if (isBuiltIn(id)) {
    if (op.name !== id) reject(`type ${id} is built in; it keeps its name`);
    for (const [key, f] of Object.entries(BUILT_IN_DEFS[id].fields))
      if (!def.fields[key] || def.fields[key].id !== f.id || !sameField(def.fields[key], f)) reject(`field ${id}.${key} is built in; it stays as it is`);
  }
  const next = cat.with({ [op.name]: def });
  const view = next.current();
  const problem = checkTypeSpec(op.name, specOfDef(view, def), t => specsOf(view, true)[t]);
  if (problem) reject(problem);
  const live = cat.entries.filter(e => !e.removed && !isBuiltIn(e.id)).length;
  if (!cat.entry(id) && !isBuiltIn(id) && live >= TYPE_LIMITS.types) reject(`The store holds at most ${TYPE_LIMITS.types} types`);
  const oldName = cat.name(id);
  const additive = !old || (oldName === op.name && Object.entries(old.fields).every(([key, f]) => def.fields[key]?.id === f.id && sameField(def.fields[key], f))
    && Object.entries(def.fields).every(([key, f]) => Object.hasOwn(old.fields, key) || !f.required));
  const before = cat.entry(id);
  save(db, { id, name: op.name, def, removed: null }, ctx.room, ctx.time);
  if (additive) return id;

  db.runSync('INSERT INTO structures(room,version,time,actor,type,before,after,state) VALUES(?,?,?,?,?,?,?,?)',
    ctx.room, ctx.version, ctx.time, ctx.actor, id, before && !before.removed ? JSON.stringify({ name: before.name, def: before.def }) : null,
    JSON.stringify({ name: op.name, def: ownFields(def) }), 'done');
  const seq = db.getFirstSync<{ seq: number }>('SELECT last_insert_rowid() AS seq')!.seq;
  const checks = next.ids();
  const label = (key: string) => Object.entries(def.fields).find(([, f]) => f.id === key)?.[0] ?? key;
  const hiddenIds = new Set(Object.values(def.fields).filter(f => f.hidden).map(f => f.id));
  const failed: string[] = [];
  const records = liveOf(db, id);
  let bytes = 0;
  for (const rec of records) {
    const made = converted[id]?.get(rec.id);
    let fields: Fields;
    if (made) {
      if (made.updatedAt !== rec.updatedAt) reject(`${op.name} records changed since the trial; try again`);
      if (!made.fields) { failed.push(`${rec.id}: ${made.error ?? 'failed'}`); continue; }
      fields = made.fields;
    } else fields = fitting(def, rec.fields);
    try {
      const shown = Object.fromEntries(Object.entries(fields).filter(([k]) => !hiddenIds.has(k)));
      const kept = Object.fromEntries(Object.entries(fitting(def, fields)).filter(([k]) => hiddenIds.has(k)));
      fields = { ...fieldsFor(id, shown, true, checks, false, label), ...kept };
    } catch (e) {
      if (!(e instanceof DataError)) throw e;
      failed.push(`${rec.id}: ${e.message}`);
      continue;
    }
    if (canonical(fields) === canonical(rec.fields)) continue;
    const stamp = nextStamp(db, rec.id, ctx.time);
    db.runSync('UPDATE records SET fields=?,updatedAt=? WHERE id=?', JSON.stringify(fields), stamp, rec.id);
    db.runSync('INSERT INTO structure_records(structure,id,before,after,at) VALUES(?,?,?,?,?)', seq, rec.id, JSON.stringify(rec), JSON.stringify(storedRecord(db, rec.id)), stamp);
    bytes += appendLog(db, { time: ctx.time, actor: ctx.actor, room: ctx.room, op: 'convert', type: id, id: rec.id, fields });
  }
  if (bytes) trimLog(db, bytes);
  if (failed.length && op.failed !== 'keep')
    reject(`${failed.length} of ${records.length} ${op.name} records do not fit the new definition: ${failed.slice(0, 10).join('; ')}. `
      + `Give a convert function, or failed: 'keep' to leave them as they are.`);
  return id;
}

function removeType(db: SqlConnection, op: Extract<StructureOp, { op: 'type.drop' }>, ctx: StructureContext): string {
  const cat = readCatalog(db);
  const id = op.id ?? cat.byName(op.name)?.id;
  if (!id || !cat.def(id)) reject(`there is no type ${op.name}`);
  if (isBuiltIn(id)) reject(`type ${id} is built in; it cannot be removed`);
  const entry = cat.entry(id)!;
  db.runSync('INSERT INTO structures(room,version,time,actor,type,before,after,state) VALUES(?,?,?,?,?,?,?,?)',
    ctx.room, ctx.version, ctx.time, ctx.actor, id, JSON.stringify({ name: entry.name, def: entry.def }), null, 'done');
  const seq = db.getFirstSync<{ seq: number }>('SELECT last_insert_rowid() AS seq')!.seq;
  db.runSync('UPDATE types SET removed=?,room=?,time=? WHERE id=?', ctx.time, ctx.room, ctx.time, id);
  for (const rec of liveOf(db, id)) {
    const stamp = nextStamp(db, rec.id, ctx.time);
    db.runSync('UPDATE records SET deletedAt=?,updatedAt=? WHERE id=?', ctx.time, stamp, rec.id);
    db.runSync('INSERT INTO structure_records(structure,id,before,after,at) VALUES(?,?,?,?,?)', seq, rec.id, JSON.stringify(rec), JSON.stringify(storedRecord(db, rec.id)), stamp);
  }
  return id;
}

/** Turns structure changes back (`undo`) or makes them again (`redo`). Records written since by anything else are left, and named. */
function flip(db: SqlConnection, seq: number, back: boolean, actor: 'user' | 'her', time: string, left: string[]): string {
  const s = db.getFirstSync<{ type: string; before: string | null; after: string | null; room: string }>('SELECT type,before,after,room FROM structures WHERE seq=?', seq)!;
  const target: { name: string; def: TypeDef } | null = JSON.parse((back ? s.before : s.after) ?? 'null');
  if (target) {
    const other = readCatalog(db).byName(target.name);
    if (other && other.id !== s.type) reject(`a type named ${target.name} exists now`);
    save(db, { id: s.type, name: target.name, def: target.def, removed: null }, s.room, time);
  } else if (isBuiltIn(s.type)) db.runSync('DELETE FROM types WHERE id=?', s.type);
  else db.runSync('UPDATE types SET removed=?,time=? WHERE id=?', time, time, s.type);
  let bytes = 0;
  for (const r of db.getAllSync<{ id: string; before: string; after: string; at: string }>('SELECT id,before,after,at FROM structure_records WHERE structure=?', seq)) {
    const now = storedRecord(db, r.id);
    if (!now || now.updatedAt !== r.at) { left.push(r.id); continue; }
    const to: StoredRecord = JSON.parse(back ? r.before : r.after);
    const stamp = nextStamp(db, r.id, time);
    db.runSync('UPDATE records SET fields=?,deletedAt=?,updatedAt=? WHERE id=?', JSON.stringify(to.fields), to.deletedAt, stamp, r.id);
    db.runSync('UPDATE structure_records SET at=? WHERE structure=? AND id=?', stamp, seq, r.id);
    bytes += appendLog(db, { time, actor, op: 'restore', type: s.type, id: r.id, fields: to.deletedAt ? {} : to.fields });
  }
  if (bytes) trimLog(db, bytes);
  db.runSync('UPDATE structures SET state=? WHERE seq=?', back ? 'undone' : 'done', seq);
  return s.type;
}

/** Undo or Redo of a room version takes its structure changes back or makes them again. */
export function revertStructures(db: SqlConnection, room: string, version: number, back: boolean, actor: 'user' | 'her', time: string) {
  const left: string[] = [];
  const changed = new Set<string>();
  const rows = db.getAllSync<{ seq: number }>(`SELECT seq FROM structures WHERE room=? AND version=? AND state=? ORDER BY seq ${back ? 'DESC' : 'ASC'}`,
    room, version, back ? 'done' : 'undone');
  for (const { seq } of rows) changed.add(flip(db, seq, back, actor, time, left));
  return { changed, left };
}

/** Brings a removed type back from the trash, with its records. */
export function restoreRemovedType(db: SqlConnection, name: string, actor: 'user' | 'her', time: string) {
  const row = db.getFirstSync<{ seq: number }>(`SELECT s.seq FROM structures s JOIN types t ON t.id=s.type
    WHERE s.after IS NULL AND s.state='done' AND t.removed IS NOT NULL AND t.name=? ORDER BY s.seq DESC LIMIT 1`, name);
  if (!row) return null;
  const left: string[] = [];
  return { type: flip(db, row.seq, true, actor, time, left), left };
}

/** Puts a type back as a backup held it, unless the store has it live. A name taken since refuses. */
export function reviveType(db: SqlConnection, entry: Entry, time: string): boolean {
  const cat = readCatalog(db);
  const live = cat.entry(entry.id);
  if (live && !live.removed) return false;
  const other = cat.byName(entry.name);
  if (other && other.id !== entry.id) reject(`a type named ${entry.name} exists now`);
  save(db, { ...entry, removed: null }, 'backup', time);
  return true;
}

type Removal = { seq: number; type: string; name: string; field: string; def: TypeDef['fields'][string]; time: string };
/** Fields a structure change removed that the type still lacks, latest first. */
function removals(db: SqlConnection): Removal[] {
  const cat = readCatalog(db);
  const out: Removal[] = [];
  for (const s of db.getAllSync<{ seq: number; type: string; before: string; after: string; time: string }>(
    "SELECT seq,type,before,after,time FROM structures WHERE before IS NOT NULL AND after IS NOT NULL AND state='done' ORDER BY seq DESC")) {
    const def = cat.def(s.type);
    if (!def) continue;
    const before: { def: TypeDef } = JSON.parse(s.before), after: { def: TypeDef } = JSON.parse(s.after);
    const kept = new Set(Object.values(after.def.fields).map(f => f.id));
    const now = new Set(Object.values(def.fields).map(f => f.id));
    for (const [field, f] of Object.entries(before.def.fields))
      if (!kept.has(f.id) && !now.has(f.id) && !out.some(o => o.type === s.type && o.def.id === f.id))
        out.push({ seq: s.seq, type: s.type, name: cat.name(s.type)!, field, def: f, time: s.time });
  }
  return out;
}
export function removedFields(db: SqlConnection) {
  return removals(db).map(({ name, field, time, seq }) => ({ type: name, field, removed: time,
    records: db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM structure_records WHERE structure=?', seq)!.n }));
}
/** Puts a removed field back on its type, with the values records had, where they have none now. */
export function restoreRemovedField(db: SqlConnection, type: string, field: string, actor: 'user' | 'her', time: string) {
  const found = removals(db).find(r => r.name === type && r.field === field);
  if (!found) return null;
  const cat = readCatalog(db);
  const def = cat.def(found.type)!;
  if (Object.hasOwn(def.fields, field)) reject(`${type} has a field ${field} now; rename it first`);
  const entry = cat.entry(found.type);
  save(db, { id: found.type, name: found.name, def: { ...(entry?.def ?? def), fields: { ...(entry?.def ?? def).fields, [field]: found.def } }, removed: null }, 'trash', time);
  let restored = 0, bytes = 0;
  for (const r of db.getAllSync<{ id: string; before: string }>('SELECT id,before FROM structure_records WHERE structure=?', found.seq)) {
    const was: StoredRecord = JSON.parse(r.before);
    const now = storedRecord(db, r.id);
    if (!now || now.deletedAt || !Object.hasOwn(was.fields, found.def.id) || Object.hasOwn(now.fields, found.def.id)) continue;
    const fields = { ...now.fields, [found.def.id]: was.fields[found.def.id] };
    db.runSync('UPDATE records SET fields=?,updatedAt=? WHERE id=?', JSON.stringify(fields), nextStamp(db, r.id, time), r.id);
    bytes += appendLog(db, { time, actor, op: 'restore', type: found.type, id: r.id, fields: { [found.def.id]: was.fields[found.def.id] } });
    restored++;
  }
  if (bytes) trimLog(db, bytes);
  return { type: found.type, restored };
}

/** Removed types, latest first. */
export function removedTypes(db: SqlConnection): { name: string; id: string; removed: string; records: number }[] {
  return db.getAllSync<{ name: string; id: string; removed: string; records: number }>(`SELECT t.name,t.id,t.removed,
    (SELECT count(*) FROM records r WHERE r.type=t.id) AS records FROM types t WHERE t.removed IS NOT NULL ORDER BY t.removed DESC`);
}

/** Migration 8: types and fields get permanent ids, and her records are keyed by them. */
export function migrateToIds(db: SqlConnection) {
  const rows = db.getAllSync<{ name: string; fields: string; room: string; time: string }>('SELECT name,fields,room,time FROM types ORDER BY time,name');
  db.execSync(`
    CREATE TABLE types8(id TEXT PRIMARY KEY, name TEXT NOT NULL, def TEXT NOT NULL, room TEXT, time TEXT NOT NULL, removed TEXT);
    CREATE TABLE structures(seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, version INTEGER NOT NULL, time TEXT NOT NULL,
      actor TEXT NOT NULL, type TEXT NOT NULL, before TEXT, after TEXT, state TEXT NOT NULL);
    CREATE INDEX structures_version ON structures(room,version);
    CREATE TABLE structure_records(structure INTEGER NOT NULL, id TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL, at TEXT NOT NULL,
      PRIMARY KEY(structure,id)) WITHOUT ROWID;
  `);
  const idOf = new Map<string, string>(Object.keys(BUILT_IN_DEFS).map(n => [n, n]));
  let t = 0;
  for (const r of rows) if (!idOf.has(r.name)) idOf.set(r.name, 't' + ++t);
  for (const r of rows) {
    const id = idOf.get(r.name)!;
    const spec: Record<string, { of?: string }> = JSON.parse(r.fields);
    let f = 0;
    const fields = Object.fromEntries(Object.entries(spec).map(([key, s]) => [key, { ...s, ...(s.of && { of: idOf.get(s.of) ?? s.of }), id: 'f' + ++f }]));
    db.runSync('INSERT INTO types8(id,name,def,room,time,removed) VALUES(?,?,?,?,?,NULL)', id, r.name, JSON.stringify({ id, fields, seq: f }), r.room, r.time);
    if (id !== r.name) db.runSync('UPDATE records SET type=? WHERE type=?', id, r.name);
    for (const rec of db.getAllSync<{ id: string; fields: string }>('SELECT id,fields FROM records WHERE type=?', id)) {
      const values: Record<string, unknown> = JSON.parse(rec.fields);
      for (const [key, d] of Object.entries(fields)) if (Object.hasOwn(values, key)) { values[d.id] = values[key]; delete values[key]; }
      db.runSync('UPDATE records SET fields=? WHERE id=?', JSON.stringify(values), rec.id);
    }
  }
  db.execSync(`
    DROP TABLE types;
    ALTER TABLE types8 RENAME TO types;
    PRAGMA user_version=8;
  `);
}
