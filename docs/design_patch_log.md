# Room History (Versions, Undo, Restore and Saved Layouts)

> **Scope:** The device's history of every room the user has. It covers: creating a room by copying a blueprint; the room's document; the linear timeline of content-addressed versions; changes by structural patch; undo, redo and restore; saved layouts; pins; editing rights; the package a room opens with; and the history and provenance read by her view, notices and chat.
> **Version:** 0.4.0
> **Status:** Partially built (storage, opening and reloading rooms, development page; arrange mode, notices and her pipeline pending)
> **Prerequisite:** [ADR-0006](decisions/ADR-0006-room-history-snapshots.md); [plan_patch_log.md](in_process/plan_patch_log.md); [design_block_world.md](ui/design_block_world.md) §4.10; [design_data_layer.md](design_data_layer.md) §5.1–§5.4, §5.7; [design_building_system.md](design_building_system.md) §11, §14, §15; [design_isolated_engine.md](design_isolated_engine.md) §4.1, §5.4; [ADR-0003](decisions/ADR-0003-storage-follows-ownership.md); [PRINCIPLES.md](PRINCIPLES.md) §2.2, §2.5
> **Location:** `docs/design_patch_log.md`
> **Code:** `app/src/history/**`, `app/src/protocol/canonical.ts`, `app/src/shell/roomHistory.ts`, `app/src/dev/HistoryPanel.tsx`, `app/src/dev/HistoryTypingSheet.tsx`, `app/src/dev/historyChecks.ts`, `app/scripts/accept-history-*`

The file keeps its earlier name, `design_patch_log.md`, because other docs
link to it. The tables are added by data layer migration 3 (data layer §4.1).

## 0. Design Intent

A room belongs to the user from the moment it exists. She and the user
change it. Every change is kept, so the user can always go back: to the
state before the last change, to any earlier state, or to a layout they
saved. The history is a mechanical record kept by the platform. She does not
write it, and the user never browses it. The user meets it through notices,
selecting an item in arrange mode, saved layouts and actions in chat. She
reads it through her view.

By the sandbox test (PRINCIPLES §2.2) this is platform work: storage outside
her sandbox, and promises her code cannot be trusted to keep (history, undo,
pins). The user's records are not part of a room's history and never roll
back with it (building system §11).

## 1. Overview

```
 blueprint (official room) ──copy──▶ version 1
                                         │
 arrange mode (user) ─┐                  ▼
 her, via server ─────┼─▶ change ─▶ version n+1 ─▶ … ─▶ head
 undo / redo ─────────┤             (each: manifest of hashed parts
 restore (user) ──────┘              + the patch that made it)
                                         │
                       head document ──▶ room package ──▶ engine (upgrade load)
```

- **A room's document** is its UI (page trees and art) and, when her scripts
  are on, its script and data manifest. Creating a room copies its blueprint
  into version 1. An app update never changes an existing room; the user may
  put the app's new shape on it (§5.9).
- **Every change makes a new version**: a complete snapshot whose parts are
  stored once by content hash. The timeline is linear and append-only; undo,
  redo and restore also make new versions.
- **The head** is the latest version; the room opens with it.
- **Undo** returns to the state before the latest undoable step. **Redo**
  reapplies it, until anything new is changed. **Restore** copies any
  earlier version, or a saved layout, into a new version.

## 2. Goals and Non-Goals

**Goals**
- Every state a room has shown remains restorable for the life of the
  install.
- A change, undo, redo or restore commits completely or not at all; a crash
  leaves the last committed head.
- The user can save a layout and switch back to it at any time.
- After an undo, redo is available until anything new is changed.
- A pinned item is never changed by her, directly or as a consequence.
- A retried request has the effect of one request.
- Unchanged parts, especially art, are stored once.
- The format is ready for sync and backup: global version ids and
  content-addressed parts (ADR-0006).

**Non-Goals (this version)**
- Undoing one older change while keeping later ones (a revert).
- Data-schema patches (building system §11).
- Sync, backup, and a server copy of the history (ADR-0003).
- Offering official updates to her; the user takes them (§5.9).
- Restore and saved layouts used by her.
- Pending proposals awaiting the user's consent; the caller holds them.
- Page checks; the checker runs them (block world §4.10, §7.1).

## 3. Boundary and Ownership

| Item | Owner |
|---|---|
| `RoomHistory`: create, change, undo, redo, restore, layouts, pins, history, provenance | `app/src/history/` |
| Its tables, added by a forward-only migration of the one database | Data layer migration sequence (data layer §5.7) |
| SQLite connection and transaction helper | Data layer (`app/src/data/`) |
| `applyOverlay`, `StructuralPatch`, ids and failure reasons | Block world §4.10 (`app/src/blocks/`) |
| Page checks and the small/major classifier | The checker (building system §12, §14) |
| Merging a stale change and checking it again (building system §11) | The caller: her action pipeline on the server; arrange mode on the device |
| Loading a room's head and reloading an open room | Engine host (`app/src/engine/host/`) |
| Arrange mode (selection, provenance), notices, saved-layout list | Shell (future), through §4 |
| Her patches and undo requests | Her action pipeline on the server (future), through §4 |
| Recent changes and provenance in her view | Her view (building system §15), through §4.6 |

The history treats page trees and art as opaque values passed to and from
`applyOverlay`, plus the node and art ids of block world §4.10.

## 4. Interfaces and Data Shapes

### 4.1 Ids and hashes

- **Patch ids and request ids** are made by whoever writes the patch or
  request, on the device or the server, with no coordination:
  `<12 hex digits of Unix time in ms><16 hex random digits>`. They fit block
  world's created ids, `u.<patch id>.<n>`.
- **Object hashes** are SHA-256 of an object's canonical JSON, in lowercase
  hex. Canonical JSON is `JSON.stringify` with object keys sorted and array
  order kept (`protocol/canonical.ts`); the room compiler, snapshots and
  package hashes share it. An encrypted backup may name objects differently
  (ADR-0006).
- **A version** has a per-room number `n`, its revision, starting at 1 and
  never reused. It also has a global `id`: the hash of its record (room,
  `n`, parent id, manifest hash, kind, time). The global id lets sync exchange
  versions later without renumbering.

### 4.2 Document and manifest

```ts
interface RoomDocument {
  pages: { name: string; tree: TreeNode }[]   // a page's root node (renderer §4.1)
  arts: Record<string, Art>                   // by name (block world §4.4)
  script: string                              // the blueprint's script; hers later
  data?: DataManifest                         // data layer §4.4
  blocks?: true                               // a block room (block world §4.9)
}

interface Manifest {                          // stored as an object; parts by hash
  format: number                              // document format; 1 in this version
  blocks?: true
  pages: { name: string; tree: string }[]
  arts: Record<string, string>
  script: string
  data?: DataManifest
}
```

`pages` and `arts` are the part of the document that `applyOverlay` reads
and returns (block world §4.10); the other fields pass through unchanged.
`blocks` marks a block room. It is kept in every version and passed into
the room's package; a format 1 manifest without it is an older room.

Each page tree, art piece and script is one object. An art piece's object
hash is also its `ArtRef` (block world §4.9), so storage, the package hash
and the renderer's cache use one identity. A change stores only the
objects that do not exist yet. An art piece used in a thousand versions is
stored once.

**Format.** Every manifest records the document format it was written in.
Snapshots are kept for the life of the install, while the app's tree,
expression and art formats may change. A newer app reads an older snapshot
through an adapter for its format, in memory, and never rewrites the stored
snapshot. A change made on an adapted document stores its new objects in the
current format. Restoring an old version adapts it the same way. A format
with no adapter is a `problem`, and the room keeps its current head.

### 4.3 Tables

```
objects(hash PK, body)
versions(id PK, room, n, parent, manifest, time, actor, kind,
         request UNIQUE, patch JSON, source, reason, size, importance,
         changes JSON, UNIQUE(room, n))
rooms(room PK, head, blueprint, pinnable, undo JSON, redo JSON)
pins(room, node, time, PRIMARY KEY(room, node))
layouts(id PK, room, name, time, version)
owners(room, part, id, creator, last, PRIMARY KEY(room, part, id))
```

- `kind` is `create`, `change`, `undo`, `redo`, `restore` or `renew`. `actor` is
  `user`, `her`, or `system` for `create`.
- `request` is the request id; for a `change`, it is the patch id. `patch`
  is the change's patch; `source` is the version an undo, redo or restore
  copied, or the blueprint for `create`. For a `renew` it is the blueprint's
  id, its hash and a manifest of all of it.
- `changes` lists what differs from the parent: node ids added, removed and
  changed, and art names added, removed and changed (§5.2). When a move
  could be attributed to either of two nodes, it also lists the other in
  `ambiguousMoves`, which only `changedSince` reads.
- `rooms.undo` and `rooms.redo` are stacks of version numbers (§5.4).
  `pinnable` records whether the user may pin items in the room (§4.7).
- `owners` is derived from `versions` and can be rebuilt from it. For each
  node id or art name (`part` is `nodes` or `arts`), `creator` is the actor
  of the first version that added it, and `last` is the actor of the latest
  version that touched it. A trigger updates it in the transaction that
  inserts the version. `affectsHers` reads it with one indexed lookup per
  id, so the cost of a commit does not grow with the history.
- Nothing in `objects` or `versions` is ever updated or deleted. Deleting a
  saved layout deletes only its row.

### 4.4 Writing

```ts
type Actor = 'user' | 'her'
type Size = 'small' | 'major'

interface RoomHistory {
  create(r: { room: string; blueprint: { id: string; hash: string; document: RoomDocument };
              pinnable: boolean }): { version: number }

  change(r: { room: string; patch: StructuralPatch; actor: Actor
              base: number             // the head the patch was made against
              reason?: string; size: Size; importance?: 'low' | 'normal' | 'high'
              consent?: true }): Result

  undo(r: { request: string; room: string; actor: Actor
            base: number               // the head when the outcome was previewed
            expect: number             // the version this undo reverses
            size: Size; consent?: true }): Result
  redo(r: { request: string; room: string; actor: Actor
            base: number
            expect: number             // the version this redo reapplies
            size: Size; consent?: true }): Result

  // the user only
  restore(r: { request: string; room: string
               to: { version: number } | { layout: string }
                 | { code: number } }): Result     // that version's script and manifest, the head's picture
  renew(r: { request: string; room: string; base: number
             blueprint: { id: string; hash: string; document: RoomDocument }
             document: RoomDocument }): Result     // the room as it will be (§5.9)
  origin(room: string): { version: number; hash: string; document: RoomDocument } | null
                                                   // the blueprint the head goes back to
  officialScripts(room: string): string[]          // what the app itself gave this room to run
  saveLayout(r: { room: string; name: string }): { id: string }
  deleteLayout(id: string): void
  pin(r: { room: string; node: string; pinned: boolean }):
    { ok: true } | { ok: false; reason: 'not-allowed' }
}

type Result =
  | { ok: true; version: number }
  | { ok: false; reason: 'stale'; head: number }
  | { ok: false; reason: 'pinned'; nodes: string[] }
  | { ok: false; reason: 'needs-consent' }
  | { ok: false; reason: 'apply'; op: number; failure: PatchFailure }
  | { ok: false; reason: 'not-allowed' | 'nothing' | 'unknown-target' | 'duplicate' }
```

- `size` comes from the checker's classifier, run by the caller on the
  outcome: the patched tree for a change, or the document the undo or redo
  would produce. A preview of that document is available from `outcome`
  (§4.6).
- **Code changes** (ADR-0008). A patch with a `script` op is accepted from her
  only; from the user it is `not-allowed`. A version is the whole document, so
  undo, redo and restore carry the script like the rest. Its differences hold
  `script: true` when the script changed, and `HistoryEntry.script` says so. A
  version by the user that changes the script has `affectsHers`, since only she
  writes code.
- `needs-consent` is not final. The caller asks the user and calls again
  with the same request and `consent: true`. If anything changed meanwhile,
  the call returns `stale` instead, and the caller previews again.

### 4.5 Pins

- Only the user pins and unpins, and only in pinnable rooms (§4.7). Pins
  restrict only actor `her`.
- **A change touches a pinned node `P`** when, comparing the head document
  with the outcome, any of these differs:
  - whether `P` exists, its parent, and its place (§4.5.1);
  - `P`'s props, bindings, text and hidden flag;
  - `P`'s subtree, compared the same way;
  - any ancestor's parent, place or hidden flag;
  - an art piece referenced by `P` or its subtree.

  Layout effects of content elsewhere (a longer text above `P`) do not
  touch `P`. The tree, not the rendered layout, is compared. A pin protects
  `P`'s place and its relations with existing items, not its visibility: a
  new item may cover it.
- Pins are the user's current marks. They are not part of a version and are
  not changed by undo, redo or restore. A pin whose node is absent stays
  dormant and holds again when the node returns.

#### 4.5.1 Place

Adding or removing other items never moves a node. Place is compared only
against the **common siblings**: the children of the same parent that exist
under that parent in both documents.
- **Flow container.** A node's place is its order relative to the common
  siblings.
  - For a pin, `P` is touched when its order relative to any common sibling
    changed.
  - For `changes`, the moved nodes are those outside a longest subsequence
    of common siblings whose order did not change. At each length the
    subsequence keeps the smallest old index, so `A B` to `B A` records `B`.
    Moving one item to the bottom of a list records only that item.
- **Canvas.** A node's place is its cell (with its `from`, navigation
  §5.10), plus its front/back relation with each common sibling it
  overlaps. A move re-appends a node, so it can bring it in front of
  another. When one node counts from the page top and the other from the
  shell's band, whether they overlap depends on the band's height; their
  overlap is the range of band heights for which they meet, and it changes
  when that range does.
  - For a pin, `P` is touched when its cell changed, or when its overlap or
    front/back relation with a common sibling changed. A new item placed
    over `P` does not touch it. An existing item moved onto `P`, or brought
    in front of it, does.
  - For `changes`, a node is moved when its own cell changed. A front/back
    swap between two overlapping items that keep their cells records one
    of them by the same longest-subsequence rule. An overlap appearing or
    disappearing because the other item moved does not move this one.
- When the rule picks one of two nodes in an ambiguous swap, the other is
  kept in `ambiguousMoves`, and `changedSince` returns both (§5.3).

### 4.6 Reading

```ts
interface RoomHistory {
  head(room: string): { version: number; document: RoomDocument }
  outcome(r: { room: string; undo?: number; redo?: number }): RoomDocument
  history(room: string, since?: number): HistoryEntry[]
  provenance(room: string, node: string): Provenance
  layouts(room: string): { id: string; name: string; time: string; version: number }[]
  changedSince(room: string, base: number):  // ids and art names changed after base
    { nodes: string[]; arts: string[] }
  committed(r: { room: string; patch: StructuralPatch }):
    { version: number } | 'duplicate' | null // was this patch already committed?
  canUndo(room: string): number | null       // the version an undo would reverse
  canRedo(room: string): number | null
  onChange(listener: (room: string, entry: HistoryEntry) => void): () => void
}

interface HistoryEntry {
  version: number; time: string
  actor: Actor | 'system'
  kind: 'create' | 'change' | 'undo' | 'redo' | 'restore' | 'renew'
  reason?: string
  source?: number | string                   // the copied version, layout or blueprint
  changes: { added: string[]; removed: string[]; changed: string[] }
  affectsHers: boolean                       // changed something she placed or last changed
}

interface Provenance {
  created: 'blueprint' | { version: number; actor: Actor; time: string; reason?: string }
  lastChanged?: { version: number; actor: Actor; time: string; reason?: string }
}
```

- **`committed`** is read-only and looks up `patch.id`. `null` means nothing
  is committed under it. The same patch returns its version; a different
  patch, or another room, is `duplicate`. Her tool asks before any check, so
  a call run again after a restart is never checked against a head it moved
  itself (her_view §5.1).
- **Her view** (building system §15) reads `history` for recent changes and
  `provenance` per node. A user's undo or removal of something she made has
  `actor: 'user'` and `affectsHers: true`.
- **Notices.** The shell subscribes with `onChange`. A change by her
  produces a notice whose undo action is `undo` with `expect` set to that
  version. An undo by her produces a notice whose action is `redo` with
  `expect` set to the version she reversed. If the action is no longer
  possible (`stale` or `nothing`), the notice says so. It then offers to
  restore the version before her step instead, with a warning that later
  changes go with it.
- **Selecting an item in arrange mode** shows its `provenance`: who placed
  it and who last changed it, and when. It offers undo when that item's last
  change is the version `canUndo` returns. Long-press keeps its own
  meanings: in use mode it reveals text, in arrange mode it picks an item up.
- **Chat.** When the user asks about a change, the platform attaches the
  same actions to her reply. The user never sees the history itself.
- **Saved layouts** are listed in arrange mode by name and time.

### 4.7 Editing rights

The user may change every room, her room included, and she may change every
room. In every room the user may undo, redo, restore and save layouts.

A room's `pinnable` is set at creation from its kind. Pins are allowed in
service spaces and in the apps she builds, but not in her room: there, the
user's changes are ordinary changes she may change back. `pin` in a room
that is not pinnable returns `not-allowed`, and arrange mode does not offer
it there (building system §14).

## 5. Runtime / Lifecycle Semantics

### 5.1 Creating a room

When a room is first needed (first launch, or her placing a new room from a
blueprint), `create` stores the blueprint's document as version 1 with
`kind: 'create'`, `actor: 'system'` and the blueprint's id and hash as its
source. A second `create` for an existing room changes nothing. The
blueprint's art comes from its `artObjects` (engine §4.1): each art name's
hash is read there and checked, and a missing or mismatched art fails the
install with `history_format`. Its `blocks` mark is kept. Later app
versions may ship a different official room; existing rooms keep their own
document until the user takes the new one (§5.9).

**A room she builds** (design_agent §4.5) has no blueprint. Her first change
is applied to an empty room (one page `main`, an empty script, `blocks`),
and the outcome is stored as version 1 with `kind: 'create'`, `actor:
'her'`, the patch's changes, and no source, in the same transaction as any
structure the patch makes. There is nothing before it to undo to.

**Removing a room** sets `removed` (a time) on its `rooms` row; its versions,
art and the records it wrote stay. A removed room has no head for anyone
but restore, and its id cannot be used again. Restoring clears `removed`.
Neither is a version: the document does not change. Both notify the room
listeners.

### 5.2 A change

In one SQLite transaction:

1. If `request` (the patch id) belongs to a committed version, return that
   result. A different patch with the same id is `duplicate`.
2. If `base` is not the head, `stale` with the head.
3. Apply the patch to the head's page trees and art with `applyOverlay`. If
   it fails, `apply` with the failing operation.
4. For actor `her`: if the outcome touches a pinned node, `pinned`; if
   `size` is `major` and `consent` is not given, `needs-consent`.
5. Store the objects that are new, the manifest and the version `n + 1`
   with its patch and `changes`. Make it the head. Push it on the undo
   stack and clear the redo stack.

`changes` is found by comparing the parent and the new document: node ids
whose existence, parent, place (§4.5.1), props, bindings, text or hidden
flag differ, and art names whose art differs.

A refusal commits nothing. After a commit, `onChange` fires and an open room
reloads (§5.6).

### 5.3 Stale changes

The history never merges. A change made against an older head returns
`stale`, and so does a `base` above the head. The caller then merges:
- **her action pipeline** first asks `changedSince(room, base)`. If any node
  or art her patch names, or her outcome would change, was changed since her
  base, the conflict goes back to her with the user's new state, and she
  decides again: the user's change wins (building system §11). Only if
  nothing overlaps does the pipeline apply her patch to the current head,
  run the checker on the result and submit it as a new patch with a new id.
  Passing the checks is never enough by itself: a move of hers onto a lamp
  the user has just moved passes every check and is still sent back;
- **arrange mode** rebuilds the user's gesture against the current head,
  runs the page checks and submits again. The user's change wins; it is
  never sent back to her.

### 5.4 Undo and redo

The undo stack holds the versions that undo can reverse; the redo stack
holds versions that undo reversed.
- A `change`, `restore` or `renew` pushes its version on the undo stack and clears
  the redo stack. This is the author's rule 4: once something new is
  changed, an undone step cannot be redone.
- **Undo** of version `U` (the top of the undo stack) makes a new version
  with `kind: 'undo'` whose document is `U`'s parent's document, and
  `source` = that parent. It moves `U` to the redo stack.
- **Redo** of version `R` (the top of the redo stack) makes a new version
  with `kind: 'redo'` whose document is `R`'s document. It moves `R` back to
  the undo stack.
- Undo and redo are shared by the user and her: undo reverses the latest
  undoable step, whoever made it.

In one transaction, each:
1. If `request` belongs to a committed version, return that result.
2. If the stack is empty, `nothing`. If the head is not `base`, or the
   stack's top is not `expect`, `stale`. Both are checked: after an undo and
   a redo the top can be the same version while the room has changed.
3. For actor `her`: `pinned` if the outcome touches a pinned node;
   `needs-consent` if `size` is major without `consent`.
4. Store the new version, update both stacks and the head.

The user's undo and redo are not page-checked. They return to a state that
existed, and they are the user's way back.

### 5.5 Restore and saved layouts

Only the user restores and saves layouts in this version.
- `saveLayout` names the head version. It makes no version.
- `restore` to a version of the room, or to a saved layout's version, makes
  a new version with `kind: 'restore'` whose document is that version's
  document. Any version may be restored, including ones that undo and redo
  can no longer reach. Changes made since are not lost: they stay in
  earlier versions, and an undo of the restore returns to them.
- `restore` to `code` keeps the head's pages and art and takes the script and
  data manifest of that version. The caller makes sure that the names match
  (engine §5.4).
- A restore pushes on the undo stack and clears the redo stack, like a
  change. It is not page-checked, and pins do not restrict it.
- An unknown version or layout is `unknown-target`.

### 5.6 Opening and reloading a room

**Opening.** The room's package is built from the head document: its id,
pages, script, data manifest and **art table**, each art name with its
content hash. The hash is computed over the whole package as engine §4.1
defines, so a version that only redraws an art piece under the same name is
a different package. The renderer receives art by content hash (block world
§4.9), so it shows the new drawing. A package whose hash differs from the
persisted state's is an upgrade load (data layer §5.3), so `useState` is
kept.

The engine host takes a package source (`shell/roomHistory.ts`). It also
reads art for the host by hash (`readArt`), checking each object against
its hash, so a block room shows the drawing of the version it was opened
at, whatever its blueprint held. Each open
resolves the bundled package to the room's head: the first open runs
`create` from the bundled package, carrying the bytes of its art; every
later open reads the head. A room compiled with no art has the same hash
as its fresh head, so the first open is not an upgrade load. Before the
first page list, the shell reads each existing head's page names, so cold
links resolve against the room as it is now.

**Reloading an open room.** When a new head is committed while the room is
open, the engine host reloads it at the next turn boundary. It uses the
engine's atomic recovery (engine §5.4) with the new package as the
candidate's package. That keeps:
- the persisted `useState`, through the upgrade load;
- the shell's page list, replayed into the candidate, so the user stays on
  the page they are on;
- user messages queued behind the reload, in order; a still-queued edit
  keeps its local text and pending flag.

Nothing from the old generation is published after the reload. Several
heads committed behind one turn reload once, to the latest; every
intermediate version stays in the history.

**Two failure outcomes.**
- **A change cannot be committed** (disk full, I/O error): nothing changes.
  The head and the room on screen stay as they were, and the caller is told
  `data_unavailable`.
- **The change is committed, but the reload cannot complete.** This
  includes the engine's upgrade write failing. The room is suspended with
  Retry (engine §5.4), and a `problem` names the reload. The history is
  unchanged and its head is the new version; Retry loads it.

### 5.7 Retries

Only completed work is remembered. A request id (or patch id) of a committed
version returns that version, without a new one. A refusal records nothing,
so a retry is evaluated again; this lets `needs-consent` continue with
`consent: true`.

### 5.8 Limits (provisional)

| Limit | Value | On breach |
|---|---|---|
| Encoded patch | 256 KiB | `change` throws `history_limit` |
| Operations per patch | 500 | `change` throws `history_limit` |
| Saved layouts per room | 50; names up to 80 code points | `saveLayout` throws `history_limit` |
| History size | No cap | Lifetime retention (plan_patch_log Part I). About 1 MiB per year is a metric to watch, measured with real art changes |

### 5.9 The app's new shape of an official room

When the blueprint a room goes back to is not the one the app ships now, the
settings offer the new shape. Only the user takes it, room by room, and it is a
version like any other (`kind: 'renew'`, `actor: 'user'`).

**What the room becomes** (`history/renew.ts`) is worked out from three
documents: the blueprint it began with, the room, and the new blueprint.
- **What the room came with** is taken from the new blueprint: pages, art,
  script and data manifest. Changes made to those nodes and drawings are not
  carried over.
- **What was added** comes along. A node counts as added when the first
  blueprint does not have its id. An added page comes whole. An added piece
  goes, with everything added inside it, into the node `kept`, which a
  blueprint keeps for this, with a skin and a light of its own, and leaves out
  with `v-if="false"` until it holds something. Pieces that stood on a canvas
  go there on one canvas, as they stood to each other. A page of the new
  blueprint without that node takes them at its end.
- **Drawings** come with the pieces that wear them. If the new blueprint has
  another drawing under the same name, the old one gets a name of its own.
- **What needs a name the new script does not have** stays behind. The user is
  told how many such things there are before taking the shape.
- Her figure is not carried: the new room has its own place for it. Scores and
  type bindings stay.

The user's records are untouched, and the room's `useState` goes through the
upgrade load (engine §5.4), so a value kept under the same name stays.

**Which blueprint a room goes back to** is found from the head: a change leads
to its parent, an undo, redo or restore to the version it copied, until a
`create` or a `renew`. A `renew` keeps its whole blueprint, so the next shape is
worked out from that one.

**Back.** While the new shape is on, the settings offer the way back: an undo
while it is the latest step, and otherwise a restore of the version before it,
after a warning that later changes go with it.

**A room that runs her code** is told that there is a new shape and does not get
it: the app's script would replace hers. A script is hers when it is none of
`officialScripts`.

## 6. Invariants

1. A room's timeline is linear and append-only; no version or object is
   updated or deleted.
2. The head's document is complete in storage; opening a room never needs
   to replay patches.
3. Every change, undo, redo or restore is one transaction that adds exactly
   one version and updates the head and both stacks.
4. A version number is never reused, and the head never moves to an older
   number.
5. Redo is available only until the next change or restore.
6. No change, undo or redo by her is committed if its outcome touches a
   pinned node.
7. A change is accepted only against the current head; the history never
   merges.
8. A retried request has the effect of one request; refusals are never
   remembered.
9. An app update never changes an existing room. The app's new shape is put on
   by the user only, and can be taken off again.
10. The user's records are never part of a version.
11. Pins exist only in pinnable rooms; her room has none.
12. A room package's hash covers the whole package, art table included.
13. Every stored snapshot records its format and is never rewritten by a
    newer app.
14. Her stale change is resubmitted only if nothing it touches changed
    since her base.

## 7. Failure Modes and Validation

| Failure | Result |
|---|---|
| Patch does not apply | `apply` with the failing operation; nothing committed |
| `base` or `expect` is not current | `stale` with the head; nothing committed |
| Her change, undo or redo touches a pin | `pinned` with the nodes; nothing committed |
| Her major step without consent | `needs-consent`; nothing committed; retried with consent |
| Pin in a room that is not pinnable | `not-allowed` |
| Nothing to undo or redo | `nothing` |
| Unknown version or layout | `unknown-target` |
| Same patch id, different patch | `duplicate` |
| Disk full or I/O error during a commit | `data_unavailable`; nothing committed; the room stays as it was |
| Reload of an open room fails | Room suspended with Retry; the head is the new version; a `problem` is reported |
| App killed during a commit | SQLite rolls back; the next launch shows the previous head |
| Snapshot format has no adapter | `problem`; the room keeps its current head; the snapshot is unchanged |
| Her stale change overlaps a change made since | Sent back to her with the user's new state; never resubmitted as is |

**Automated tests** (Node, SQLite in memory or a temporary file, with the
block world `applyOverlay`):
- each change, undo, redo and restore adds one version and moves the head;
  numbers are never reused;
- undo then redo returns the identical document; a change after an undo
  makes redo return `nothing`;
- undo with an `expect` that is not the top is `stale`;
- the same request twice adds one version; a `needs-consent` retried with
  `consent: true` commits, and returns `stale` if the head moved meanwhile;
- one art piece used across 100 versions is stored once; a change to one
  page stores one new page object;
- killing the transaction at each step leaves the previous head;
- after reopening, the head document equals the one committed;
- an undo whose `base` is not the head is `stale`, even when its `expect` is
  the top of the stack;
- a version that only redraws an art piece under the same name yields a
  different package hash;
- a format-1 snapshot opened through a newer adapter is unchanged in
  storage;
- two overlapping canvas items that swap front and back without moving:
  history records one, `changedSince` returns both, and a pin on either
  refuses her change;
- adding or removing an item at the top of a list moves nothing else; her
  add above a pinned item is accepted; her swap of a pinned item with a
  neighbour is refused;
- a sticker moved onto or off a pinned clock records only the sticker and
  touches the clock; a new sticker over the clock does not;
- `owners` equals a recomputation from `versions`; `affectsHers` makes the
  same number of queries for 10 and 300 changed ids;
- migration 2 to 3 keeps existing records and room state;
- `pin` in her room returns `not-allowed`.

**Acceptance scenarios:**
1. **Bring back what she undid.** The user moves the lamp. She undoes it,
   and her notice offers redo. The user taps it: the lamp is back where the
   user put it.
2. **Redo ends with a new change.** As in 1, but the user adds a sticky note
   before tapping. The notice now says the undo can no longer be redone and
   offers to restore the version before her undo, warning that the note
   goes with it. Restoring does so; undoing that restore brings the note
   back.
3. **Saved layout.** The user saves Today as "calm", she and the user
   rearrange it over a week, and the user restores "calm" with one tap. One
   undo returns to the week's last state.
4. **Pinned clock.** She adds a shelf, then puts a clock on it; the user
   pins the clock. Her undo of the clock step is refused with `pinned`; the
   user's undo succeeds.
5. **Her room.** In her room the user moves her lamp; she moves it back,
   and the user's undo and restore work there too. Pinning in her room is
   `not-allowed`.
6. **App update.** A new app version ships a different official Today. An
   existing Today is unchanged and keeps its history; a fresh install
   starts from the new one. The user takes the new shape in the settings: a
   sheet of buttons and a page she had added are there and work, tasks are
   unchanged, and it opens with her scripts off. Going back gives the very
   document of before.
7. **Change while typing.** On Today's add-task page the user types a
   title; a skin-only change of hers is committed and the room reloads; the
   user then submits. The user is still on the add-task page, the typed text
   is kept, and the task is inserted once.
8. **Disk full.** A change fails to commit: the room is unchanged and the
   caller is told. With space freed, the same change commits once.
9. **Restart.** After any of the above, closing and reopening the app shows
   the same room, history, stacks and saved layouts.
10. **Redrawn jar.** She redraws Today's jar under the same art name; the
    page tree is unchanged. The new jar shows at once and after a restart;
    the user's undo shows the old jar again.
11. **Her stale move.** She prepares a move of the lamp to the left against
    version 2; the user moves the lamp to the right, making version 3. Her
    move would pass every check on version 3, but it is sent back to her
    with the user's change, and the lamp stays on the right.
12. **Old room, new app.** A room saved in an older document format opens in
    a newer app through its adapter. An old version of it can be restored,
    and its stored snapshots are unchanged.

## 8. Deferred Scope

- Revert: applying the inverse of one older change as a new change.
- Restore and saved layouts used by her.
- Offering official updates to her, or blueprints other than the app's own rooms.
- Sync, encrypted backup and a server copy (ADR-0003, ADR-0006).
- Pending proposals awaiting consent, and their UI.
- Exporting or sharing layouts; blueprints cover sharing.

## 9. Changelog

Full history: [Room History Changelog](changelog/design_patch_log.md).
