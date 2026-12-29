/** The device owns one append-only timeline per room. Every decision about a write runs under the store's write lock. */
import { wallArtByHash } from '../music/wallArt';
import type { Art } from '../blocks/types';
import { applyOverlay, TITLE_CHARS, type StructuralPatch } from '../blocks/overlay';
import { DataError } from '../data/schema';
import type { DataStore, SqlConnection } from '../data/store';
import { applyStructure, revertStructures } from '../data/structures';
import { historyLimits } from '../protocol/persistence';
import { compare, ids } from './compare';
import { EMPTY_ROOM, ROOM_ID } from './emptyRoom';
import { canonical, formatOne, hashObject, readDocument, readObject, readScript, saveDocument } from './objects';
import type {
  Actor,
  Attribution,
  Build,
  Change,
  Differences,
  HerRoom,
  HistoryEntry,
  Init,
  Kind,
  Layout,
  Origin,
  Provenance,
  Renew,
  Restore,
  Result,
  RoomDocument,
  Step,
} from './types';
import { appClock } from '../time/appClock';

export { EMPTY_ROOM, ROOM_ID };

type State = { head: number; undo: string; redo: string; pinnable: number };
type RecordRow = {
  id: string;
  room: string;
  n: number;
  manifest: string;
  actor: Actor | 'system';
  time: string;
  kind: Kind;
  patch: string | null;
  changes: string;
  reason: string | null;
  source: number | string | null;
  affectsHers: number;
};
type Command =
  | ({ kind: 'change' } & Change)
  | ({ kind: 'undo' | 'redo' } & Step)
  | ({ kind: 'restore' } & Restore)
  | ({ kind: 'renew' } & Renew);
/** What a new shape keeps of its blueprint: which one it was, and all of it. */
type BlueprintMark = { id: string; hash: string; manifest: string };
const empty = { pages: [], arts: {} };
/** Her blueprint mark in `rooms`: a room she built has none. */
const HERS = '';
function state(db: SqlConnection, room: string) {
  const row = db.getFirstSync<State>('SELECT head,undo,redo,pinnable FROM rooms WHERE room=? AND removed IS NULL', room);
  if (!row) throw new DataError('unknown-target', 'Unknown room ' + room);
  return row;
}
function version(db: SqlConnection, room: string, n: number) {
  return db.getFirstSync<RecordRow>('SELECT * FROM versions WHERE room=? AND n=?', room, n);
}
function entry(row: RecordRow): HistoryEntry {
  const { nodes, arts, scores, script }: Differences = JSON.parse(row.changes);
  const s = scores ?? { added: [], removed: [], changed: [] };
  return {
    version: row.n,
    time: row.time,
    actor: row.actor,
    kind: row.kind,
    affectsHers: !!row.affectsHers,
    ...(script && { script }),
    ...(row.source !== null && { source: row.source }),
    ...(row.reason !== null && { reason: row.reason }),
    changes: {
      added: [...nodes.added, ...arts.added, ...s.added],
      removed: [...nodes.removed, ...arts.removed, ...s.removed],
      changed: [...nodes.changed, ...arts.changed, ...s.changed],
    },
  };
}
function attribution(db: SqlConnection, room: string, id: string, part: 'nodes' | 'arts'): Provenance {
  // json_each compares whole ids (including quotes and punctuation) without a LIKE scan of serialized text.
  const matching = (field: string) =>
    `EXISTS (SELECT 1 FROM json_each(changes,'$.${part}.${field}') WHERE value=?)`;
  const first = db.getFirstSync<RecordRow>(
    `SELECT n,actor,time,reason FROM versions WHERE room=? AND ${matching('added')} ORDER BY n LIMIT 1`,
    room,
    id,
  );
  const last = db.getFirstSync<RecordRow>(
    `SELECT n,actor,time,reason FROM versions WHERE room=? AND n>? AND
    (${matching('changed')} OR ${matching('added')} OR ${matching('removed')}) ORDER BY n DESC LIMIT 1`,
    room,
    first?.n ?? 0,
    id,
    id,
    id,
  );
  const stamp = (r: RecordRow): Attribution => ({
    version: r.n,
    actor: r.actor as Actor,
    time: r.time,
    ...(r.reason !== null && { reason: r.reason }),
  });
  return {
    created: first && first.actor !== 'system' ? stamp(first) : 'blueprint',
    ...(last && { lastChanged: stamp(last) }),
  };
}
function affectsHerWork(db: SqlConnection, room: string, differences: Differences): boolean {
  // Only she writes code.
  if (differences.script) return true;
  const targets = { nodes: ids(differences.nodes), arts: ids(differences.arts) };
  if (!targets.nodes.length && !targets.arts.length) return false;
  // Probe the composite key once per target, before inserting this version.
  return !!db.getFirstSync(
    `SELECT 1 FROM json_each(?) part CROSS JOIN json_each(part.value) item
     CROSS JOIN owners o
     WHERE o.room=? AND o.part=part.key AND o.id=item.value AND (o.creator='her' OR o.last='her')
     LIMIT 1`,
    JSON.stringify(targets),
    room,
  );
}
function requestId(db: SqlConnection) {
  return (
    appClock.now().toString(16).padStart(12, '0') +
    db.getFirstSync<{ salt: string }>('SELECT lower(hex(randomblob(8))) AS salt')!.salt
  );
}
type Listener = (room: string, entry: HistoryEntry) => void;
type RoomsListener = (room: string) => void;
const storeListeners = new WeakMap<DataStore, Set<Listener>>();
const storeRoomsListeners = new WeakMap<DataStore, Set<RoomsListener>>();
/** At most this many rooms of hers exist at once, removed ones not counted (design_agent §4.5). */
export const MAX_HER_ROOMS = 24;
export class RoomHistory {
  private readonly listeners: Set<Listener>;
  private readonly roomsListeners: Set<RoomsListener>;
  constructor(
    private store: DataStore,
    private adapters: ReadonlyMap<number, typeof formatOne> = new Map([[1, formatOne]]),
  ) {
    this.listeners = storeListeners.get(store) ?? new Set<Listener>();
    storeListeners.set(store, this.listeners);
    this.roomsListeners = storeRoomsListeners.get(store) ?? new Set<RoomsListener>();
    storeRoomsListeners.set(store, this.roomsListeners);
  }
  /** Rooms she built, removed, or brought back (patch_log §5.1). */
  onRooms(listener: RoomsListener) {
    this.roomsListeners.add(listener);
    return () => {
      this.roomsListeners.delete(listener);
    };
  }
  private notifyRooms(room: string) {
    for (const listener of [...this.roomsListeners]) {
      try {
        listener(room);
      } catch (error) {
        console.error('Room listener failed', error);
      }
    }
  }
  /** Builds her room: her patch on the empty room, stored as version 1 (patch_log §5.1). Always a major change. */
  build(b: Build): Result {
    let event: HistoryEntry | undefined;
    let changedTypes = new Set<string>();
    const result = this.store.write((db): Result => {
      const { room, patch } = b;
      const prior = db.getFirstSync<RecordRow>('SELECT room,n,kind,patch FROM versions WHERE request=?', patch.id);
      if (prior) {
        if (prior.room !== room || prior.kind !== 'create' || canonical(patch) !== prior.patch) return { ok: false, reason: 'duplicate' };
        return { ok: true, version: prior.n };
      }
      if (!ROOM_ID.test(room) || db.getFirstSync('SELECT 1 FROM rooms WHERE room=?', room)) return { ok: false, reason: 'taken' };
      const count = db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM rooms WHERE blueprint=? AND removed IS NULL', HERS)!.n;
      if (count >= MAX_HER_ROOMS) return { ok: false, reason: 'too-many' };
      if (
        patch.ops.length > historyLimits.operations ||
        new TextEncoder().encode(JSON.stringify(patch)).length > historyLimits.patchBytes
      )
        throw new DataError('history_limit', 'Patch exceeds history limits');
      const title = b.title.trim();
      if (!title || [...title].length > TITLE_CHARS) return { ok: false, reason: 'not-allowed' };
      const named: StructuralPatch = { id: patch.id, ops: [{ op: 'room.set', title }, ...patch.ops] };
      const { tree: after, results } = applyOverlay(EMPTY_ROOM, [named]);
      const applied = results[0];
      if (!applied.ok) return { ok: false, reason: 'apply', op: applied.op - 1, failure: applied.reason };
      if (!b.consent) return { ok: false, reason: 'needs-consent' };
      const { differences } = compare(EMPTY_ROOM, after);
      const n = 1,
        time = appClock.iso(),
        kind = 'create';
      changedTypes = applyStructure(db, patch.ops, { room, version: n, actor: 'her', time }, b.converted);
      const manifest = saveDocument(db, after);
      const id = hashObject({ room, n, parent: null, manifest, kind, time });
      db.runSync(
        `INSERT INTO versions(id,room,n,parent,manifest,time,actor,kind,request,patch,source,reason,size,importance,changes,affectsHers)
        VALUES(?,?,1,NULL,?,?,'her','create',?,?,NULL,?,'major',?,?,1)`,
        id,
        room,
        manifest,
        time,
        patch.id,
        canonical(patch),
        b.reason ?? null,
        b.importance ?? null,
        canonical(differences),
      );
      db.runSync("INSERT INTO rooms(room,head,blueprint,pinnable,undo,redo) VALUES(?,1,?,1,'[]','[]')", room, HERS);
      event = entry(version(db, room, n)!);
      return { ok: true, version: n };
    });
    this.store.structuresChanged?.(changedTypes);
    if (event) {
      this.notify(b.room, event);
      this.notifyRooms(b.room);
    }
    return result;
  }
  /** Takes her room out; its versions, art and records stay (patch_log §5.1). */
  removeRoom(room: string): Result {
    return this.setRemoved(room, appClock.iso());
  }
  /** Brings a removed room of hers back. */
  bringBack(room: string): Result {
    return this.setRemoved(room, null);
  }
  private setRemoved(room: string, removed: string | null): Result {
    const result = this.store.write((db): Result => {
      const row = db.getFirstSync<{ head: number; removed: string | null }>(
        'SELECT head,removed FROM rooms WHERE room=? AND blueprint=?',
        room,
        HERS,
      );
      if (!row) return { ok: false, reason: 'unknown-target' };
      if ((row.removed === null) === (removed === null)) return { ok: false, reason: 'nothing' };
      if (removed === null) {
        const count = db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM rooms WHERE blueprint=? AND removed IS NULL', HERS)!.n;
        if (count >= MAX_HER_ROOMS) return { ok: false, reason: 'too-many' };
      }
      db.runSync('UPDATE rooms SET removed=? WHERE room=?', removed, room);
      return { ok: true, version: row.head };
    });
    if (result.ok) this.notifyRooms(room);
    return result;
  }
  /** Her rooms with their title and icon; removed ones only when asked. */
  herRooms({ removed = false } = {}): HerRoom[] {
    return this.store.read((db) =>
      db
        .getAllSync<RecordRow & { removed: string | null }>(
          `SELECT r.room,r.removed,v.n,v.manifest FROM rooms r JOIN versions v ON v.room=r.room AND v.n=r.head
           WHERE r.blueprint=? AND (r.removed IS NULL OR ?) ORDER BY v.room`,
          HERS,
          +removed,
        )
        .map((row) => {
          const doc = readObject<{ title?: string; icon?: string }>(db, row.manifest);
          return {
            room: row.room,
            title: doc.title ?? row.room,
            ...(doc.icon && { icon: doc.icon }),
            ...(row.removed !== null && { removed: row.removed }),
          };
        }),
    );
  }
  requestId() {
    return this.store.read(requestId);
  }
  onChange(listener: (room: string, entry: HistoryEntry) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private notify(room: string, e: HistoryEntry) {
    for (const listener of [...this.listeners]) {
      try {
        listener(room, e);
      } catch (error) {
        console.error('Room history listener failed', error);
      }
    }
  }
  create({ room, blueprint, pinnable }: Init) {
    const result = this.store.write((db) => {
      const current = db.getFirstSync<{ head: number }>('SELECT head FROM rooms WHERE room=?', room);
      if (current) return { version: current.head };
      const manifest = saveDocument(db, blueprint.document);
      const time = appClock.iso(),
        n = 1,
        kind = 'create';
      const id = hashObject({ room, n, parent: null, manifest, kind, time });
      const source = canonical({ id: blueprint.id, hash: blueprint.hash });
      const changes = canonical(compare(empty, blueprint.document).differences);
      db.runSync(
        "INSERT INTO versions(id,room,n,manifest,time,actor,kind,source,changes,affectsHers) VALUES(?,?,1,?,?,'system','create',?,?,0)",
        id,
        room,
        manifest,
        time,
        source,
        changes,
      );
      db.runSync("INSERT INTO rooms(room,head,blueprint,pinnable,undo,redo) VALUES(?,1,?,?,'[]','[]')", room, source, +pinnable);
      return { version: n, event: entry(version(db, room, n)!) };
    });
    if (result.event) this.notify(room, result.event);
    return { version: result.version };
  }
  private document(db: SqlConnection, row: RecordRow) {
    return readDocument(db, row.manifest, this.adapters);
  }
  readArt(hash: string): Art {
    const wall = wallArtByHash(hash);
    if (wall) return wall;
    return this.store.read(db => {
      const art = readObject<Art>(db, hash);
      if (hashObject(art) !== hash) throw new DataError('history_format', 'Invalid art object ' + hash);
      return art;
    });
  }
  /** Her patch at a version, with the room before and after it, for her build on screen (block world §5.10.1). */
  herChange(room: string, n: number) {
    return this.store.read((db) => {
      const row = version(db, room, n);
      if (!row || row.actor !== 'her' || !row.patch) return undefined;
      const parent = n > 1 ? version(db, room, n - 1) : undefined;
      return {
        patch: JSON.parse(row.patch) as StructuralPatch,
        before: parent ? this.document(db, parent) : EMPTY_ROOM,
        after: this.document(db, row),
      };
    });
  }
  existingHead(room: string) {
    return this.store.read((db) => {
      const row = db.getFirstSync<RecordRow>(
        'SELECT v.n,v.manifest FROM versions v JOIN rooms r ON r.room=v.room AND r.head=v.n WHERE r.room=? AND r.removed IS NULL',
        room,
      );
      return row && { version: row.n, document: this.document(db, row) };
    });
  }
  head(room: string) {
    const head = this.existingHead(room);
    if (!head) throw new DataError('unknown-target', 'Unknown room ' + room);
    return head;
  }
  outcome(r: { room: string; undo?: number; redo?: number }) {
    return this.store.read((db) => {
      const target = r.undo !== undefined ? r.undo - 1 : (r.redo ?? state(db, r.room).head);
      const row = version(db, r.room, target);
      if (!row) throw new DataError('unknown-target', 'Unknown outcome');
      return this.document(db, row);
    });
  }
  history(room: string, since = 0) {
    return this.store.read((db) =>
      db
        .getAllSync<RecordRow>(
          'SELECT n,time,actor,kind,source,reason,changes,affectsHers FROM versions WHERE room=? AND n>? ORDER BY n',
          room,
          since,
        )
        .map(entry),
    );
  }
  provenance(room: string, node: string) {
    return this.store.read((db) => attribution(db, room, node, 'nodes'));
  }
  changedSince(room: string, base: number) {
    return this.store.read((db) => {
      const nodes = new Set<string>(),
        arts = new Set<string>();
      for (const row of db.getAllSync<{ changes: string }>(
        'SELECT changes FROM versions WHERE room=? AND n>? ORDER BY n',
        room,
        base,
      )) {
        const d: Differences = JSON.parse(row.changes);
        ids(d.nodes).forEach((id) => nodes.add(id));
        d.ambiguousMoves?.forEach((id) => nodes.add(id));
        ids(d.arts).forEach((id) => arts.add(id));
      }
      return { nodes: [...nodes], arts: [...arts] };
    });
  }
  /** Whether this patch is already committed; read-only (patch_log §4.6). */
  committed({ room, patch }: { room: string; patch: StructuralPatch }): { version: number } | 'duplicate' | null {
    return this.store.read((db) => {
      const row = db.getFirstSync<RecordRow>('SELECT room,n,patch FROM versions WHERE request=?', patch.id);
      if (!row) return null;
      return row.room === room && row.patch === canonical(patch) ? { version: row.n } : 'duplicate';
    });
  }
  private top(room: string, stack: 'undo' | 'redo'): number | null {
    return this.store.read((db) => JSON.parse(state(db, room)[stack]).at(-1) ?? null);
  }
  canUndo(room: string) {
    return this.top(room, 'undo');
  }
  canRedo(room: string) {
    return this.top(room, 'redo');
  }
  change(r: Change) {
    return this.submit({ ...r, kind: 'change' });
  }
  undo(r: Step) {
    return this.submit({ ...r, kind: 'undo' });
  }
  redo(r: Step) {
    return this.submit({ ...r, kind: 'redo' });
  }
  restore(r: Restore) {
    return this.submit({ ...r, kind: 'restore' });
  }
  renew(r: Renew) {
    return this.submit({ ...r, kind: 'renew' });
  }
  /** Which blueprint the head goes back to; null for a room she built. */
  origin(room: string): Origin | null {
    return this.store.read((db) => {
      let row = version(db, room, state(db, room).head);
      while (row) {
        if (row.kind === 'create') {
          if (row.actor !== 'system') return null;
          return { version: row.n, hash: (JSON.parse(String(row.source)) as { hash: string }).hash, document: this.document(db, row) };
        }
        if (row.kind === 'renew') {
          const { hash, manifest } = JSON.parse(String(row.source)) as BlueprintMark;
          return { version: row.n, hash, document: readDocument(db, manifest, this.adapters) };
        }
        // An undo, a redo or a restore is another version again, unless only the code came from there.
        const again: RecordRow | null = row.kind === 'change' ? null : version(db, room, Number(row.source));
        row = again?.manifest === row.manifest ? again : version(db, room, row.n - 1);
      }
      return null;
    });
  }
  /** The scripts the app itself gave this room, at first and with every new shape. */
  officialScripts(room: string): string[] {
    return this.store.read((db) => db
      .getAllSync<RecordRow>("SELECT kind,actor,manifest,source FROM versions WHERE room=? AND (n=1 OR kind='renew') ORDER BY n", room)
      .filter((row) => row.actor === 'system' || row.kind === 'renew')
      .map((row) => readScript(db, row.kind === 'renew' ? (JSON.parse(String(row.source)) as BlueprintMark).manifest : row.manifest)));
  }
  private submit(c: Command): Result {
    let event: HistoryEntry | undefined;
    let changedTypes = new Set<string>();
    const result = this.store.write((db): Result => {
      const { room, kind } = c;
      const request = c.kind === 'change' ? c.patch.id : c.request;
      const prior = db.getFirstSync<RecordRow>(
        'SELECT room,n,kind,patch FROM versions WHERE request=?',
        request,
      );
      if (prior) {
        if (
          prior.room !== room ||
          prior.kind !== kind ||
          (c.kind === 'change' && canonical(c.patch) !== prior.patch)
        )
          return { ok: false, reason: 'duplicate' };
        return { ok: true, version: prior.n };
      }
      const s = state(db, room);
      const undo: number[] = JSON.parse(s.undo),
        redo: number[] = JSON.parse(s.redo);
      const stack = c.kind === 'undo' ? undo : redo;
      if ((c.kind === 'undo' || c.kind === 'redo') && !stack.length) return { ok: false, reason: 'nothing' };
      if (c.kind !== 'restore' && (c.base !== s.head || ('expect' in c && c.expect !== stack.at(-1))))
        return { ok: false, reason: 'stale', head: s.head };
      const parent = version(db, room, s.head)!;
      const before = this.document(db, parent);
      let after: RoomDocument,
        source: number | string | null = null;
      if (c.kind === 'change') {
        if (c.actor === 'user' && c.patch.ops.some((op) => op.op === 'script' || op.op.startsWith('page.') || op.op === 'room.set' || op.op.startsWith('score.') || op.op.startsWith('wall.'))) return { ok: false, reason: 'not-allowed' };
        if (
          c.patch.ops.length > historyLimits.operations ||
          new TextEncoder().encode(JSON.stringify(c.patch)).length > historyLimits.patchBytes
        )
          throw new DataError('history_limit', 'Patch exceeds history limits');
        const { tree, results } = applyOverlay(before, [c.patch]);
        const applied = results[0];
        if (!applied.ok) return { ok: false, reason: 'apply', op: applied.op, failure: applied.reason };
        after = tree;
      } else if (c.kind === 'renew') {
        // Only an official room has a new shape.
        if (version(db, room, 1)?.actor !== 'system') return { ok: false, reason: 'not-allowed' };
        const mark: BlueprintMark = { id: c.blueprint.id, hash: c.blueprint.hash, manifest: saveDocument(db, c.blueprint.document) };
        source = canonical(mark);
        after = c.document;
      } else {
        let target: number | undefined;
        if (c.kind === 'restore') {
          if ('layout' in c.to) {
            target = db.getFirstSync<Layout>(
              'SELECT version FROM layouts WHERE room=? AND id=?',
              room,
              c.to.layout,
            )?.version;
          } else target = 'code' in c.to ? c.to.code : c.to.version;
        } else target = c.kind === 'undo' ? c.expect - 1 : c.expect;
        const row = target === undefined ? null : version(db, room, target);
        if (!row) return { ok: false, reason: 'unknown-target' };
        source ??= row.n;
        after = this.document(db, row);
        if (c.kind === 'restore' && 'code' in c.to) {
          const { script, data } = after;
          const { data: _, ...picture } = before;
          after = { ...picture, script, ...(data && { data }) };
        }
      }
      const { differences, touches } = compare(before, after);
      const actor = c.kind === 'restore' || c.kind === 'renew' ? 'user' : c.actor;
      if (actor === 'her' && c.kind !== 'restore' && c.kind !== 'renew') {
        const nodes = db
          .getAllSync<{ node: string }>('SELECT node FROM pins WHERE room=? ORDER BY node', room)
          .map((p) => p.node)
          .filter(touches);
        if (nodes.length) return { ok: false, reason: 'pinned', nodes };
        if (c.size === 'major' && !c.consent) return { ok: false, reason: 'needs-consent' };
      }
      const affectsHers = affectsHerWork(db, room, differences);
      const n = s.head + 1,
        time = appClock.iso();
      // Structures change with the version that changes them, and go back and forth with it (data layer §4.1.1).
      if (c.kind === 'change') changedTypes = applyStructure(db, c.patch.ops, { room, version: n, actor: c.actor, time }, c.converted);
      else if (c.kind === 'undo' || c.kind === 'redo') changedTypes = revertStructures(db, room, c.expect, c.kind === 'undo', c.actor, time).changed;
      const manifest = saveDocument(db, after);
      const id = hashObject({ room, n, parent: parent.id, manifest, kind, time });
      db.runSync(
        `INSERT INTO versions(id,room,n,parent,manifest,time,actor,kind,request,patch,source,reason,size,importance,changes,affectsHers)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        room,
        n,
        parent.id,
        manifest,
        time,
        actor,
        kind,
        request,
        c.kind === 'change' ? canonical(c.patch) : null,
        source,
        c.kind === 'change' ? (c.reason ?? null) : null,
        c.kind === 'restore' || c.kind === 'renew' ? null : c.size,
        c.kind === 'change' ? (c.importance ?? null) : null,
        canonical(differences),
        +affectsHers,
      );
      if (kind === 'undo') redo.push(undo.pop()!);
      else if (kind === 'redo') undo.push(redo.pop()!);
      else {
        undo.push(n);
        redo.length = 0;
      }
      db.runSync(
        'UPDATE rooms SET head=?,undo=?,redo=? WHERE room=?',
        n,
        JSON.stringify(undo),
        JSON.stringify(redo),
        room,
      );
      event = entry(version(db, room, n)!);
      return { ok: true, version: n };
    });
    this.store.structuresChanged?.(changedTypes);
    if (event) this.notify(c.room, event);
    return result;
  }
  pin(r: { room: string; node: string; pinned: boolean }) {
    return this.store.write((db) => {
      if (!state(db, r.room).pinnable) return { ok: false, reason: 'not-allowed' } as const;
      if (r.pinned)
        db.runSync('INSERT OR IGNORE INTO pins VALUES(?,?,?)', r.room, r.node, appClock.iso());
      else db.runSync('DELETE FROM pins WHERE room=? AND node=?', r.room, r.node);
      return { ok: true } as const;
    });
  }
  pins(room: string): string[] {
    return this.store.read((db) =>
      db.getAllSync<{ node: string }>('SELECT node FROM pins WHERE room=? ORDER BY node', room).map((r) => r.node),
    );
  }
  layouts(room: string) {
    return this.store.read((db) =>
      db.getAllSync<Layout>('SELECT id,name,time,version FROM layouts WHERE room=? ORDER BY time,id', room),
    );
  }
  saveLayout({ room, name }: { room: string; name: string }) {
    return this.store.write((db) => {
      const count = db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM layouts WHERE room=?', room)!.n;
      if (count >= historyLimits.layouts || Array.from(name).length > historyLimits.layoutName)
        throw new DataError('history_limit', 'Saved layout limit exceeded');
      const id = requestId(db);
      db.runSync(
        'INSERT INTO layouts VALUES(?,?,?,?,?)',
        id,
        room,
        name,
        appClock.iso(),
        state(db, room).head,
      );
      return { id };
    });
  }
  deleteLayout(id: string) {
    this.store.write((db) => {
      db.runSync('DELETE FROM layouts WHERE id=?', id);
    });
  }
}
