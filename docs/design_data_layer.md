# On-Device Data Layer (Records, Room State and the `db` Socket)

> **Scope:** The device's durable store for the user's data: the built-in record types and their schemas, persisted room state (`useState` that survives closing and restarts), the `db` socket rooms use to read and write records, permission manifests, the per-turn transaction that commits a room's state and writes together, the change log, schema migrations, the storage engine and backup, and the archive that carries everything the app keeps.
> **Version:** 0.2.4
> **Status:** Partially built
> **Prerequisite:** [ADR-0003](decisions/ADR-0003-storage-follows-ownership.md); [design_building_system.md](design_building_system.md) §7, §10, §11; [design_isolated_engine.md](design_isolated_engine.md) §4.3, §5.2–§5.4, §5.8, §5.9; [PRINCIPLES.md](PRINCIPLES.md) §2.2
> **Location:** `docs/design_data_layer.md`
> **Code:** `app/src/data/**`, `app/src/protocol/persistence.ts`, `app/scripts/patch-sqlite-web*`, `app/scripts/accept-data-android.py`, `app/metro.config.js`

Implemented on the device and verified on the Android emulator and in
Chrome. iOS acceptance is pending.

## 0. Design Intent

The user's records live on the user's phone (ADR-0003). Two promises rest on
this layer: **what you entered is never lost or half-written**, and **a room
sees and changes only what it is allowed to**. Both are platform mechanism; a
room's code cannot be trusted to keep them.

The layer stays small by the sandbox test (PRINCIPLES.md §2.2). It provides
what a room's sandbox cannot: durable storage, data shared between rooms,
permissions, and filtering where the data lives. It does not provide domain
logic: no aggregation helpers, no money arithmetic, no scheduling algorithms.
A room reads records and computes what it needs itself.

## 1. Overview

```
 engine thread                       app JS thread (host)                    disk
 ─────────────                       ────────────────────                    ────
 room runtime ── turn result ──────▶ engine host ──▶ DataStore ── one ───▶ SQLite
   writes, subscriptions,             validate        · schema       transaction  (records,
   state checkpoint                   permissions     · permissions               room_state,
                                      ──────────────  · queries                   change_log)
 room runtime ◀── data turn ───────── changed query results ◀────────────────────
```

- A room **subscribes** to queries (`useQuery`, `useRecord`) and **buffers
  writes** (`db.insert`, `db.update`, `db.remove`) during a turn. Nothing
  touches storage inside the sandbox.
- When the turn succeeds, the host commits the room's persisted state, its
  writes and their change-log entries in **one SQLite transaction**, then
  publishes the turn's render messages.
- After a commit, the host re-runs the subscriptions the writes may affect,
  in every open room, and delivers changed results as a **data turn**.

## 2. Goals and Non-Goals

**Goals**
- **On the device:** a save is committed completely or rolled back
  completely; a crash at any point leaves the last committed state.
- **On a new or restored device:** data is recovered up to the last
  successful operating-system backup, and no further (ADR-0003).
- `useState` survives closing a room, restarting the app and replacing the
  room's package.
- Rooms share records of the built-in types; a write in one room shows in
  every open room that queries it.
- A room reads and writes only the types its manifest grants.
- Every committed write is recorded with who made it, from which room and
  when.
- The store is included in the operating system's app-data backup.

**Non-Goals (this version)**
- Types she defines, and schema patches for them (building system §10, §11).
- Her writes from conversation, proposals for changes to the user's data,
  and writes triggered by recurring tasks or durable events (only `user`
  turns exist; §5.8 keeps the seat).
- Reads inside a handler (`await db.query(...)`); all reads are
  subscriptions.
- Aggregation, full-text search, joins.
- Images and other files.
- Our own encrypted backup and sync between devices (ADR-0003).
- Anything stored on the server.

## 3. Boundary and Ownership

| Item | Owner |
|---|---|
| `DataStore`: open, migrate, commit a turn, run queries, change log | `app/src/data/` |
| Built-in type schemas and field validation | `app/src/data/schema.ts` (platform-owned) |
| Query evaluation (filters, order, limit) | `app/src/data/query.ts` |
| Permission checks against a room's manifest | `app/src/data/permissions.ts` |
| Storage engine: `expo-sqlite`, one database file | `app/src/data/sqlite.ts` |
| Shared record and checkpoint types, storage-facing package identity and data limits | `app/src/protocol/persistence.ts`, imported by both the store and the engine |
| Calling `DataStore` at turn commit; scheduling data turns | Engine host (`app/src/engine/host/`) |
| The archive (§5.12): its format, checks and restore | `app/src/data/archive.ts`; its screens and file pickers `app/src/shell/archive*` |
| The script API (`useQuery`, `useRecord`, `db`) and write buffering | Guest runtime (`app/src/engine/guest/`) |
| A room's manifest | Its package (§4.4); bundled packages declare it in the `.room` source |
| Formatting record values for display | Render layer and i18n, as for all values |

The engine owns subscription matching, turn scheduling and publication. The store accepts the room id, package hash, manifest and durable checkpoint. It has no dependency on the engine.

## 4. Interfaces and Data Shapes

### 4.1 Records and built-in types

```ts
interface RecordBase {
  readonly id: string            // unique on this device
  readonly type: TypeName
  readonly owner: 'user' | 'me'  // building system §10 ownership
  readonly createdAt: string     // ISO 8601 instant
  readonly updatedAt: string
}
type TypeName = string        // a built-in type, or one she defined (§4.1.1)
```

| Type | Fields (provisional) |
|---|---|
| `task` | `title: text` (required), `done: boolean`, `due?: date`, `important: boolean`, `note?: text`, `goal?: ref goal` |
| `note` | `title?: text`, `body: text` (required) |
| `goal` | `title: text` (required), `done: boolean`, `due?: date` |
| `event` | `title: text` (required), `start: datetime` (required), `end?: datetime`, `allDay: boolean`, `place?: text` |

Field kinds of this version: `text` (at most 10,000 characters), `number`
(finite), `boolean`, `date` (a calendar date, `YYYY-MM-DD`), `datetime` (an
ISO 8601 instant), `ref` (the id of a record of the named type). Optional
fields may be absent; booleans default to `false`. System fields cannot be
written by rooms.

The built-in types are the shared contract between rooms, her and the
conversation; that interoperability is why they are platform-owned. Their
fields grow only by the rules of building system §10 (add, alias on rename,
never delete or narrow).

#### 4.1.1 Types she defines

She defines record types with the room code that uses them (plan_her_scripts
§9.1, design_agent §4.5), and may later rename, change, hide and remove them.

```ts
type Kind = 'text' | 'number' | 'money' | 'date' | 'datetime' | 'duration'
          | 'boolean' | 'choice' | 'choices' | 'ref'
interface FieldSpec { kind: Kind; required?: true; choices?: string[]  // choice, choices
                      of?: TypeName                                    // ref
                      hidden?: true }
type TypeSpec = Record<string, FieldSpec>
```

- **Values.** `money` is `{minor, currency}`: a whole number of minor units and
  an ISO 4217 code. `duration` is whole seconds, at least 0. `choice` is one of
  its `choices`; `choices` is a list of distinct ones. `number` is finite. The
  rest are as above.
- **Names** are lowercase letters, digits and `_`, starting with a letter, at
  most 32 characters, and not `id`, `type`, `owner`, `createdAt`, `updatedAt`.
  A type has at most 32 fields, and a choice list at most 32 choices; the store
  holds at most 64 types of hers.
- **Ids.** Every type and field has a permanent id, numbered on from the
  store's when her change is read and checked again at commit (`t1`, `f1`, …; a built-in type and its own fields have their names as ids, so
  records from before keep their shape). Records hold ids: `records.type` is the
  type's id and `fields` is keyed by field ids. Names are what code, queries,
  tools and the change log's readers see; the store turns names into ids at its
  edge and ids back into names in results.
- **Where they live.** The store's table `types` holds each type's id, name,
  fields with their ids, and the room, version and time of its last change. A
  room's document holds the types its code uses, as that room saw them when the
  version was made (`types: Record<TypeName, TypeSpec & ids>`), and its package
  carries them. A room reads and writes by the names in its own package, so a
  rename made elsewhere does not break it. A field a room does not know is
  left out of its results and left alone by its updates.
- **Checking.** A room's writes, queries and code trials use its own types. A
  `money` field sorts by its minor units and cannot be filtered; a `choices`
  field can be neither. A hidden field is kept in the records but is not in any
  room's results, cannot be written, and cannot be used in a new version's code;
  her tools show it, marked hidden.
- **Built-in types** may get fields of hers. Their own fields are not changed,
  hidden or removed.

##### Changing a type

`type.put` with only new fields adds them, as before: an added field is never
required, so records from before stay valid. With `replace: true` it gives the
whole new definition:

```ts
{ op: 'type.put', name, fields, replace: true,
  rename?: Record<string, string>,   // old field name -> new name
  convert?: string,                  // JS: (record) => record, by names
  failed?: 'keep' }
{ op: 'type.rename', name, to }
{ op: 'type.remove', name }
```

- A field left out is removed; a field whose kind, choices or target changed is
  changed; `rename` keeps the field's id and values. `type.rename` keeps the
  type's id. A name freed by a rename or removal can be taken by a new type or
  field, which gets a new id.
- **Convert.** Without `convert`, a record keeps the values that still fit, and
  a value that no longer fits (a removed field, text in a field that is now
  money, a choice that is gone) goes to the trash. With it, the function gets
  each record by the old names and returns it by the new ones.
- **Tried first.** The change runs over copies of all the type's records in the
  sandbox (engine §4.2: no network, no `db`, a time and memory budget, at most
  10,000 records). If every record converts and fits, the change goes on. If
  any fails, nothing changes and she gets the counts and up to 10 failed
  records with their errors. She may fix the function, or say `failed: 'keep'`:
  then failed records stay as they were, readable to rooms that still bind the
  old definition and to her tools, until a later change converts them.
- **One transaction.** A backup is made first; if it cannot be made, the change
  does not run. Then the room's new version, the new definitions, the converted
  records, and every value they replaced (to the trash) are committed together.
- **Other rooms.** A room that binds the old definition keeps running on what
  still fits. Its writes to a field that changed kind or went away are refused
  by the host, as any wrong write is. The result of her change names the rooms
  whose code uses the type, so she can look at them.
- **Undo** of a version that changed a type takes the change back: the old
  definitions return, and the records it converted return to what they were.
  A record written after the change by anyone else is left as it is, and named.
  Redo puts the change and its converted values back, with the same exception.
  Types and fields a version only added stay after its Undo: records written to
  them since keep a type, and older code does not see them.
- **The code trial** runs for a structure change even when the code did not
  change, over the definitions the change would make.
- **Removing a type** moves its definition and all its records to the trash.
  Getting it back (§5.11) brings back both, with their ids.

### 4.2 Script API

```ts
/** A live list of records; updates when matching records change. */
declare function useQuery<T extends TypeName>(q: Query<T> | (() => Query<T> | null)): Readonly<Ref<Result<T> | undefined>>
interface Result<T extends TypeName> { items: Rec<T>[]; total: number }   // total: all matching records, beyond limit
/** One record by id; null when it does not exist or was removed. */
declare function useRecord<T extends TypeName>(type: T, id: string | (() => string | null)): Readonly<Ref<Rec<T> | null | undefined>>

interface Query<T extends TypeName> {
  type: T
  where?: { [F in FieldOf<T>]?: Value | { eq?: Value; ne?: Value; lt?: Value; lte?: Value; gt?: Value; gte?: Value; in?: Value[] } }
  orderBy?: [FieldOf<T> | 'createdAt' | 'updatedAt', 'asc' | 'desc'][]
  limit?: number                 // default and maximum: the result cap (§5.6)
}

// An optional field may be cleared. Required fields accept only their declared value.
type UpdateFields<T extends TypeName> = {
  [K in Exclude<keyof Rec<T>, keyof RecordBase>]?: {} extends Pick<Rec<T>, K> ? Rec<T>[K] | null : Rec<T>[K]
}
declare const db: {
  /** Buffered; takes effect when the turn commits. Returns the new record. */
  insert<T extends TypeName>(type: T, fields: Fields<T>): Rec<T>
  update<T extends TypeName>(type: T, id: string, fields: UpdateFields<T>): void
  remove(type: TypeName, id: string): void
}
```

- A query is **data**, not a function, so the host can evaluate it where the
  records are. `where` terms are combined with AND. A function form returns a
  new description when the state it reads changes; `null` means no query.
- **Order is stable:** after the `orderBy` terms, ties are broken by `id`.
  Without `orderBy`, results are ordered by `createdAt`, then `id`.
- **More than one batch:** `items` holds at most `limit` records; `total`
  counts every match. A room reads further by changing its query (a later
  range in `where`, a different order, a narrower filter). A room never
  needs every record to show a correct count: it shows `total`.
- Results are `undefined` until the first result arrives. The first result
  of every subscription made during load arrives before the room's first
  snapshot (§5.3), so a room never renders a loading state on open.
- **Writes are buffered.** Within the turn that writes, queries still show
  the records as they were; the new results arrive in the next data turn
  (§5.4). `insert` returns the record immediately (with its id) so the
  script can refer to it in a later write of the same turn (a task whose
  `goal` is a goal inserted just before) or navigate to it.
- In an update, omitting a field preserves its value. Passing `null` for an
  optional field removes the key from the stored record and subsequent reads.
  Required fields and defaulted booleans reject `null`. On insert, omit an
  unused optional field.
- **Only turns that handle user input may write:** an `event` or `input`
  message (engine §5.2). In `load`, `pages`, `resync` and `data` turns, and
  in any reconstruction, `db.insert`, `db.update` and `db.remove` throw. So
  recovery, replay and refresh can never write twice, and a watcher reacting
  to new data cannot write in a loop.
- A write that cannot be valid (unknown type, field or kind, a type the
  manifest does not grant) throws at once in the sandbox. Writes that depend
  on the store (an `update` of a record that no longer exists, a `ref` to a
  missing record) are checked at commit (§5.4).

### 4.3 Ids

The host gives every turn an `idBase` (a device-unique prefix that never
repeats). Ids are `idBase` plus a per-turn counter, so they are unique without
consulting the store and are deterministic under replay (engine §5.8).

### 4.4 Permission manifest

```ts
interface DataManifest { read: TypeName[]; write: TypeName[] }   // write implies read
```

The manifest of her code is made from it: every type whose name the script holds
as a string, among the built-in types, the store's and the room's own (design_agent
§4.5).

`RoomPackage` gains `data?: DataManifest` (absent means no access).
Bundled rooms declare it in their `.room` source; the compiler copies it into
the package. Granting a manifest to an external room is the user's consent
step (building system §10), deferred with external rooms.

### 4.5 Engine turn additions

```ts
// Turn
| { kind: 'load'; …; checkpoint?: Checkpoint; idBase: string }          // checkpoint may come from disk
| { kind: 'message'; …; idBase: string; data?: DataResults }
| { kind: 'data'; data: DataResults; idBase: string; now: string; budgetMs: number }

type DataResults = Record<SubscriptionId, { items: Rec[]; total: number } | Rec | null>   // full results of new or changed subscriptions

// Successful TurnResult gains
  subscriptions?: { id: SubscriptionId; query: Query | { type: TypeName; id: string } }[]   // full list, when it changed
  writes?: Write[]
type Write =
  | { op: 'insert'; type: TypeName; id: string; fields: Json }
  | { op: 'update'; type: TypeName; id: string; fields: Json }
  | { op: 'remove'; type: TypeName; id: string }
```

A `data` turn runs like a message turn (engine §5.2): watchers, render,
diff, one patch, all or nothing. Writes and subscriptions count toward the
turn's effects budget (engine §5.5).

### 4.6 Problems

| Code | When |
|---|---|
| `data_denied` | A subscription or write names a type the manifest does not grant |
| `data_rejected` | A write failed validation at commit (missing record, broken `ref`, field rules) |
| `data_limit` | A query, a turn's writes or the persisted state exceeded a limit (§5.6) |
| `data_unavailable` | The store could not be opened, migrated or written |

## 5. Runtime / Lifecycle Semantics

### 5.1 Storage

- One SQLite database file on the device, through `expo-sqlite`, in its
  default database directory, with WAL journaling. The host uses the
  synchronous API on the app's JavaScript thread; every transaction is short
  (one turn's writes).
- Tables: `records` (one row per record: id, type, owner, times, fields as
  JSON, `deletedAt`), `room_state` (per room), `change_log` (append-only),
  the room history's tables (`objects`, `versions`, `rooms`, `pins`,
  `layouts`, `owners`; [design_patch_log.md](design_patch_log.md) §4.3),
  and the migration version (`PRAGMA user_version`).
- The room history shares this connection. `read` and `write` run an action
  on it, `write` inside one transaction; there is no second database.
- Removing a record sets `deletedAt`; removed records are invisible to
  queries and `useRecord`. It stays in the trash (§5.11).
- On the web, `expo-sqlite`'s WebAssembly build is used. It requires the
  cross-origin isolation headers of its documentation and is a development
  target, like the web engine. Its install script checks the reviewed
  `expo-sqlite` version before patching the synchronous worker. On a version
  mismatch installation fails with instructions to review the worker and
  rerun the Chrome 501-task acceptance case.
- The isolation is `Cross-Origin-Opener-Policy: same-origin` with
  `Cross-Origin-Embedder-Policy: require-corp` (`metro.config.js` in
  development). Safari does not isolate a page with `credentialless`.
- **Free room on the web.** Synchronous calls go to a worker that the page
  waits for. In Safari, a synchronous write that grows the file stalls until
  that wait times out; the same growth made with an asynchronous call does
  not. So on opening, before any synchronous call, the store keeps at least
  16 MB of free pages in the file, filled and freed with one asynchronous
  write. A session that grows the file by more than that may stall again
  until the next start.

### 5.2 Persisted room state

- A room's committed checkpoint (engine §5.4) is persisted: its `useState`
  values, date paths and random-generator position, keyed by room id, with
  the package hash it was written under. Input acknowledgements and pages
  are not persisted; they belong to the session.
- It is written in the same transaction as the turn's writes (§5.4), only
  when it changed or an upgraded package is first accepted. The commit checks
  the expected room-state revision in the transaction. A stale writer reloads
  the committed checkpoint before rebuilding.
- Opening a room loads its persisted checkpoint if one exists. An actual
  `close()` releases the connection's memory; the persisted state stays.
- `useState` is for a room's own small state (a timer's end time, the
  selected tab, a flashcard position). The user's records belong in `db`;
  the checker warns when `useState` holds record-like collections. The
  persisted state has its own size cap (§5.6).

### 5.3 Opening

1. Load the persisted checkpoint (if any) and run the engine's `load` turn
   with it. If the stored package hash differs from the room's current
   package, this is an **upgrade load**: names the new `setup` no longer
   declares are kept in the stored state untouched, and the engine's
   "reconstruction must not change state" check does not apply.
2. The load result lists the room's subscriptions. The host checks them
   against the manifest and runs them.
3. The first `pages` turn carries their results, so the first snapshot is
   rendered from real data.
4. If an upgrade load fails, the room is suspended (engine §5.4) and the
   stored state is left exactly as it was. When the script changed, the states
   in step 5 are tried first.
5. **A changed script and its state.** Stored state remembers the script that
   wrote it. When the room opens with another script, the host tries, in order:
   the state set aside for that script, if any; the stored state; no state.
   The first that opens is used. In the same transaction, stored state that was
   not used is **set aside under the script that wrote it** (table `aside`), and
   a set-aside state that was used leaves the table. Nothing is deleted. Only a
   failure of the room's code moves on to the next state; a storage failure does
   not. When the room starts with no state for this reason, the host reports
   `state_set_aside` and the user is told.

### 5.4 Committing a turn

For a successful turn of the live generation, in order:

1. **Check subscriptions:** every new or changed subscription names a type
   the manifest grants.
2. **Commit** one SQLite transaction. Take the writes **in the order the
   script made them**; validate each against the store as already changed
   by the earlier writes of this batch, then apply it and append its
   change-log entry. A write is valid when the manifest grants its type, its
   fields match the schema, an `update` or `remove` targets an existing, not
   removed record of that type, and a `ref` points to an existing record of
   the named type. The host sets `owner` from the turn's trigger (§5.8) and
   `updatedAt`. Finally upsert the room's persisted state if it changed. If
   any step fails, the whole transaction rolls back.
3. **Publish** the turn's render messages and `navigate` requests (engine
   §5.2), then adopt its checkpoint. "Nothing is shown before it is on disk"
   applies to what the room publishes; text the user is typing still appears
   at once, as the renderer's input contract already requires.
4. **Refresh:** run every new or changed subscription of the committing
   room, and, if the turn wrote, every open subscription whose type had a
   write, in every open room including the writer. Schedule a data turn for
   each room with new or changed results. A result is delivered only to the
   subscription that still asks for it: if a room changed a query again
   before the result arrived, the stale result is dropped and the newer
   query is run. Data turns queue like any other turn (engine §5.1).
   Count consecutive deliveries caused by the room changing its own subscriptions.
   A committed write to a subscribed type resets that chain, even if its refresh
   coalesces with a pending query change. User input and a settled chain also
   reset it. Writes to unrelated types leave the chain alone.

If a write is invalid, the turn is a failed turn: nothing from it is
committed or published, `data_rejected` is reported, and the engine's
rebuild path applies (engine §5.4). If the transaction itself fails (disk
full, I/O error), report `data_unavailable`, publish nothing, and suspend the
room; the store and every other room's committed state are unchanged.

Because the commit happens before publication, the screen never shows a
change that is not on disk. If the app is killed between commit and
publication, the next launch shows the committed state.

### 5.5 Change log

Each committed write appends: sequence number, time, actor (`user` or
`her`), room id and package hash (none for a write outside a room, §5.8), operation, type, record id, and the
fields it set (all fields for an insert, only the changed fields' new values
for an update, `null` for a field actually cleared, none for a remove). The log is not a source of truth: the
`records` table is. It feeds the room history's data entries later and lets
her see what changed; undo, backup and sync will extend it (ADR-0003). It is
bounded by size (§5.6): when over its cap, the oldest entries are removed in
the same transaction.

### 5.6 Limits

The guest, host and store share the limits in `protocol/persistence.ts`.

| Limit | Value | On breach |
|---|---|---|
| Records per query result (`limit`) | 500 | A larger `limit` makes the turn fail, `data_limit`; more matches are counted in `total`, not an error |
| Subscriptions per room | 32 | Turn fails, `data_limit` |
| Writes per turn | 100 | Turn fails, `data_limit` |
| Persisted room state (encoded JSON) | 64 KiB | Turn fails, `data_limit` |
| Consecutive refreshes caused by a room changing its queries | 8 | Report `data_limit` once and pause the chain until user input or a write to a subscribed type |
| Change log | 4 MiB | Oldest entries removed (§5.5) |
| `text` field length | 10,000 characters | Write throws in the sandbox |
| Room history patches and saved layouts | design_patch_log §5.8 (`historyLimits`) | `history_limit` |

Results delivered to a room also count against its memory cap.

### 5.7 Migrations and backup

- The store's own tables and the built-in types' fields change only through
  numbered, forward-only migrations that add, never remove or narrow.
  A migration runs in one transaction at open; failure reports
  `data_unavailable` and leaves the file untouched. Migration 1 creates the
  records, room state and change log; 2 adds the room state revision; 3
  adds the room history's tables; 4 adds the keys of her writes (§5.8); 5 adds what writes replaced (§5.11).
  A database that needs a migration is backed up first, and is not migrated
  without the backup. A version-3 file without `owners` gets it
  at open, filled from `versions`.
- The database lives in the app's default data directory, which both
  platforms include in their app-data backup. The first version relies on
  that (ADR-0003). Android's cloud backup quota is 25 MB per app; above it,
  new cloud backups stop. The store stays well below it (the change log is
  capped), and files (deferred) will live outside it. `backups.db` (§5.11)
  must be excluded from Android's cloud backup in the device pass.

### 5.8 On whose behalf

Only live `event` and `input` turns may write (§4.2). They act on the user's behalf. The host assigns `owner` as `user`
for inserted records, and the change log's actor is `user`. Room-triggered
writes (recurring tasks, durable events) will use the same commit path with a
different actor and the rules of building system §10.

**Her writes.** Her tools (design_agent §4.5) write through the store, not
through a room. They belong to no room, so no manifest applies:

```ts
interface RecordActs {
  /** The stored record, deleted or not. Rights are decided from this, never from arguments. */
  record(id: string): StoredRecord | null
  /** One write by her, in one transaction with its change-log entry (actor `her`, no room). */
  act(r: { key: string; write: HerWrite; expect?: string }): ActResult
  /** The user takes one of her writes back (actor `user`). */
  takeBack(r: { key: string; undo: RecordUndo }): { ok: true } | { ok: false; reason: 'changed' | 'refused' }
}
type HerWrite =
  | { op: 'create'; type: TypeName; owner: 'user' | 'me'; fields: Fields }
  | { op: 'update'; type: TypeName; id: string; fields: FieldPatch }
  | { op: 'delete'; type: TypeName; id: string }
type ActResult =
  | { ok: true; id: string; title: string; undo?: RecordUndo; fields: FieldPatch }
  | { ok: false; reason: 'changed' | 'duplicate' }
/** Enough to take a write back. `updatedAt` is the record's value right after the write. */
interface RecordUndo { op: 'create' | 'update' | 'delete'; type: TypeName; id: string
                       updatedAt: string; before: FieldPatch }
```

- **Idempotency.** `key` is the caller's. The key, the write and its result
  are stored in the same transaction (migration 4, table `acts`). The same
  key with the same write returns the stored result and writes nothing. The
  same key with another write is `duplicate`. Keys are kept for 30 days.
- **`expect`** is the `updatedAt` the caller saw. If the record has changed
  since, the result is `changed` and nothing is written.
- **`updatedAt` always rises** when a record is written, even within one
  millisecond, so it identifies a state of the record.
- **Taking back** is a new recorded change, not time travel. Undo of an
  update writes the previous values back; undo of a create removes the
  record; undo of a delete restores it (change-log operation `restore`). It
  is refused with `changed` when the record's `updatedAt` is no longer the
  one in `undo`.
- An update that changes no value writes nothing and has no `undo`.
- Open rooms that read the type are refreshed, as after a room's write.

### 5.9 Determinism

Data results are turn inputs. Full replay (engine §5.8) records each turn's
`data` and `idBase` with its messages, and reproduces the same writes and
render output.

### 5.10 The sandbox test, applied

| Capability | Why the platform provides it |
|---|---|
| Durable storage, transactions | The sandbox has no storage and is discarded on failure |
| Shared records between rooms | A room's runtime cannot reach another room |
| Permissions, ownership, change log | Promises a room's code cannot be trusted to keep |
| `where`, `orderBy`, `limit`, `total` | The records are outside the sandbox and do not fit inside it; filtering and counting must happen where they are |
| Built-in types | The shared contract between rooms, her and conversation |
| Not provided: sums, averages, grouping, money arithmetic, domain types | A room computes these from its results. Aggregation over more records than fit in the sandbox would pass the test; it is judged again when her own types arrive |

### 5.11 Trash, earlier values and backups

What exists and what is removed is the content owners' business. That it can be
got back is the platform's promise, so it never depends on a room's code or on
her care: neither can reach what this section stores.

- **Structures in the trash.** A removed type with its records, and the values
  a structure change removed or replaced, stay until the user empties the
  trash: they do not go after 90 days. Restoring a removed type from the trash or
  from a backup brings back its definition with its ids, then its records; a
  name taken since makes the restore fail with that name. A removed field comes
  back from the trash with its id, and records that have no value for it now get
  the value they had.
- **Trash.** Removed records stay until the user empties the trash in the
  settings, after a second tap. Emptying also deletes their earlier values.
  Backups made before may still hold them until they rotate.
- **Earlier values.** Every write also stores, in the same transaction, the
  record as it was before (nothing, for an insert), the time, the actor, and for
  a room's write the room and its package hash (table `kept`). They go after 90
  days.
- **Putting back** is a new recorded change (`restore`) whose replaced value is
  kept too. One record returns to what it was before a kept write, or out of the
  trash. Everything one room wrote since a time can be taken back at once; a
  record that something else wrote after it is left, and named.
- **Backups.** A backup is a copy of the whole database, opened and checked
  before it counts, in a second database `backups.db`. Tags say why it is kept:
  before a change that could lose much (20 kept), the first of a local day (14),
  week (8) and month (12). A backup stays while one tag keeps it. Equal data in
  the same period makes no new copy. Periodic ones are due on opening the app and
  on coming back to it. A failed one is tried again then.
  On the web a backup copies the database without its free room (§5.1).
- **Restoring from a backup:** one record, one type or all records. The state now
  is backed up first; if that fails, nothing changes. Records made since stay.
  Records the backup holds as removed are not removed again. Rooms are not
  restored by it; they have their own history.
- **A damaged database.** Opening checks the file. Only damage, not a full disk or
  a newer version, opens the newest backup that passes its check, under a new
  file name that is remembered. The damaged file stays. The user is told once,
  with the backup's time.
- **Who sees it.** Nothing is shown unless the user opens Data in the settings,
  or asks her. Her tools are in design_agent §4.5.

### 5.12 The archive: everything in one file

The backups of §5.11 live inside the app and go with it. The archive is the
copy the user holds: it outlives removing the app, a new phone, and a change of
the app's package name or signing key.

- **What it holds.** One JSON file, `{ format: 'berrycubby-archive', version,
  createdAt, files, settings, database }`: a checked copy of the main database
  (base64), every character's files (chats with their pictures, stickers, memory, diary), the user's own stickers, and the settings.
  Not in it: API keys; the words and pictures of deleted messages (design_agent §4.7); what
  belongs to this device or run (its notification ledger, the demo, the
  addresses it trusts, debug mode's switch, reworded prompts and the record of
  its runs, design_agent §4.9); `backups.db`. It is not encrypted, and settings say who
  can read it. SPEC §5 exports only the diary and chat; the showcase keeps all
  of it on the device (ADR-0007), so there all of it can leave with the user.
- **Saving** goes to a folder the user picks, and the file is read back before
  it counts as saved. The web downloads it. The user starts it; nothing is
  saved by itself.
- **Checking.** A file is refused, with nothing changed, when it is not an
  archive, is cut short, names a path outside her files or a setting that does
  not travel, comes from a newer format or database version, or holds a
  database that does not pass its check. Debug mode's switch, which files of
  0.2.0 may carry, is ignored instead.
- **Restoring replaces everything,** so it never runs under a live app. The
  checked file is staged in `backups.db` and the app starts again. Before
  anything reads the user's data, it records what it found, writes the
  database to a new file, replaces files and settings, points to the new
  database, and settles the records in one transaction. Then it starts once
  more. An older database migrates when it opens (§5.7).
- **Going back** to what was here before the last restore works the same way,
  and is offered until it is used or another restore takes its place.
- **When it goes wrong,** either way: stopped halfway, it runs again from the
  start and still knows what it first found; failing, it puts that back and
  says so. If even that fails, the app does not open on half of each: it says
  so and offers another try. A database file goes only when nothing can come
  back to it.

## 6. Invariants

1. A room's persisted state, its record writes and their change-log entries
   from one turn are committed in one transaction, or not at all.
2. Nothing from a turn reaches the screen before its commit succeeds.
3. A room reads and writes only the types its manifest grants; the host
   checks every subscription and write.
4. Rooms never touch storage; they only subscribe and buffer writes.
   Only turns handling user input may write; a turn's writes are validated
   and applied in script order within one transaction.
5. A new or changed subscription receives its results without waiting for
   a write; a result reaches only the subscription that still asks for it.
6. Every committed write has a change-log entry with its actor and room.
7. Removal sets `deletedAt`. Only the user emptying the trash deletes a record
   physically. No room and no tool of hers can.
8. What a write replaced is kept in the same transaction (§5.11).
9. Migrations only add; a failed migration leaves the file unchanged.
10. Persisted room state survives closing, restarting and package upgrades;
   a failed upgrade load leaves it untouched.
11. System fields (`id`, `type`, `owner`, times) are set only by the host.
12. The data layer provides no domain logic (§5.10).
13. After a restore, or a failed one, the database, files and settings all come
   from the same side.

## 7. Failure Modes and Validation

| Failure | Result |
|---|---|
| Write to an ungranted type, unknown field, wrong kind | Throws in the sandbox; the turn fails as an `engine_error` with that detail |
| `update`/`remove` of a missing record, broken `ref` | `data_rejected`; turn failed; room rebuilt from its last commit |
| Query or write over a limit | `data_limit`; turn failed |
| `db` write outside a user-input turn | Throws in the sandbox; the turn fails as an `engine_error` |
| Disk full or I/O error during commit | `data_unavailable`; nothing published; room suspended |
| Store cannot open or migrate | `data_unavailable`; rooms needing data show the placeholder; the file is not modified |
| App killed during a commit | SQLite rolls the transaction back; the next launch shows the previous commit |
| App killed after commit, before publication | The next launch shows the committed state |
| Upgrade load fails | Room suspended; persisted state untouched |
| An archive cannot be restored | Refused with its reason, or undone; the earlier data stays (§5.12) |

**Automated tests** (Node and the WebAssembly engine, with SQLite in memory
or a temporary file):
- a turn's state and writes commit together; a failing write leaves both
  the store and the persisted state as they were;
- inserting a goal and then a task whose `goal` refers to it, in one turn,
  commits both; if the second write is invalid, neither is stored;
- changing a query from task A to task B with no write delivers B's record
  in the next data turn; a result for A arriving after the change is
  dropped;
- a forced rebuild (engine §5.4) of a room that wrote earlier leaves the
  record count and the change log unchanged; `db` writes in `load`,
  `pages`, `resync` and `data` turns throw;
- twelve separate commits update a passive room twelve times. A watcher that
  changes its query on every delivery stops after eight self-triggered turns.
  An unrelated write leaves it stopped. A relevant write delivers new data
  and allows eight further self-triggered turns;
- clearing a due date or goal reference removes the key. The log records
  the clear once. Clearing a required field rejects the entire batch;
- a write in one room updates a second open room's query through a data
  turn, and the writer's own query updates in its next data turn;
- `where`/`orderBy`/`limit` match a reference evaluation on generated data;
  removed records never appear;
- manifest checks reject ungranted subscriptions and writes;
- persisted state is restored after close and reopen, and after a simulated
  restart; an upgrade load keeps undeclared names; a failing upgrade load
  leaves the stored row unchanged;
- each limit fails its turn with `data_limit`; the change log stays under
  its cap and the records are unaffected by trimming;
- ids are unique across turns and rooms and identical under replay;
- migrations from every earlier version produce the same schema as a fresh
  store.
- the archive (§5.12): every step of a restore and of going back fails or stops
  once, and the data is whole on one side; a file that is foreign, cut short,
  newer, or names a path or setting it may not is refused;
- making free room grows the file once, after which a 1 MB write does not grow
  it; with the room already there it writes nothing.

**Acceptance on Android and web:** Today keeps its tasks as `task` records:
add, complete and reopen survive killing and relaunching the app; "Save"
inserts the task and clears the draft in one commit before the sheet closes;
a second development room listing open tasks updates when Today changes one;
the flashcard room resumes at its card after a restart. With 501 tasks,
Today opens, its open-task count shows the true total, and earlier tasks
remain reachable through its queries.

**Backup and restore on Android:** add records, run a backup and a restore
with the platform's backup tool on an emulator, and confirm the records and
room state return as of that backup.

## 8. Deferred Scope

- Types she defines and their schema patches; field kinds `money`, `choice`,
  `duration`, `image`.
- Her writes and proposals; room-triggered writes (recurring tasks, durable
  events).
- Reads inside handlers; aggregation and search, if the sandbox test ever
  justifies them.
- Our end-to-end encrypted backup and multi-device sync, built on the change
  log.
- Archives made by themselves, and encrypted ones.
- What she may read from the device for conversation, and how it leaves the
  device (chat and memory design).

## 9. Changelog

Full history: [On-Device Data Layer Changelog](changelog/design_data_layer.md).
