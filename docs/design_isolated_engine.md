# Isolated Engine (the Logic Layer That Runs Room Scripts)

> **Scope:** The logic layer that runs every room's script and template evaluation outside the app's JavaScript engine: room packages and where they may come from, one QuickJS runtime per open room on a shared engine thread, the guest runtime inside it, turns and their all-or-nothing outcome, checkpoints and rebuild after a failure, resource limits, the platform builds (Android, iOS, web, server) and what they must share.
> **Version:** 0.1.12
> **Status:** Partially built
> **Prerequisite:** [design_building_system.md](design_building_system.md) §7, §9, §12, §18; [ADR-0001](decisions/ADR-0001-store-compliance.md); [ADR-0002](decisions/ADR-0002-isolated-engine-quickjs.md); [design_renderer.md](ui/design_renderer.md) §4, §5.5; [design_navigation.md](ui/design_navigation.md) §4.3, §4.4, §5.2, §5.3; validation trial records in `experiments/quickjs-room/`
> **Location:** `docs/design_isolated_engine.md`
> **Code:** `app/src/engine/**`, `app/modules/quickjs-engine/**`, `app/public/engine/**`, `app/scripts/build-guest.mjs`, `app/scripts/build-engine-web.py`, `app/scripts/verify-engine-vendor.py`, `app/scripts/engine-test-worker.mjs`, `app/scripts/accept-engine-*`, `app/scripts/with-windows-cmake.js`, `app/scripts/windows-object-paths.cmake`

Verified on the Android emulator and in Chrome. The iOS adapter awaits a
native build and acceptance run. Resource limits remain provisional pending
physical-device measurements.

## 0. Design Intent

Her code will have bugs: loops that never end, lists that grow forever,
handlers that throw halfway. The app's promises (it does not crash, does not
freeze, does not lose or half-write what you see) are platform mechanism
(PRINCIPLES.md §2), so they must hold **whatever her code does**. The engine
is the box that makes that true: her code runs only inside it, sees only what
we put there, and is stopped and rolled back by limits she cannot change.

Every room runs through this one path, our official rooms included, so the
path is exercised daily before her own scripts are ever enabled. To the
render layer and the shell the engine is just another `LogicLayer`; nothing
above protocol v0 learns that a box exists.

## 1. Overview

```
 app JS thread (Hermes)                engine thread (one per app process)
 ──────────────────────                ─────────────────────────────────────
 shell ─┐                              ┌─ runtime: room "today"   (gen 3) ─┐
 RoomView ── LogicConnection ──┐       │   guest runtime + room script     │
                               ▼       ├─ runtime: room "flashcards" (gen 1)┤
                    host adapter ──── turns (JSON) ───▶ one turn at a time │
                    (app/src/engine)◀── results (JSON) ─ …                 │
                    · room sources                     └───────────────────┘
                    · generations, checkpoints, latest `pages`
                    · limits config, problem reporting
```

- **Host adapter:** TypeScript on the app's JS thread. Implements
  `LogicLayer`, owns everything that must survive a runtime being thrown away,
  and talks to the engine only by sending turns and receiving results.
- **Engine core:** native (Android, iOS) or WebAssembly in a Worker (web).
  Creates, runs and destroys QuickJS runtimes; enforces memory, stack and time
  limits; knows nothing about rooms, pages or protocol.
- **Guest runtime:** our JavaScript, loaded into every runtime before the
  room's script: reactivity, expression evaluation, tree expansion, patch
  production and scheduling, i.e. today's interim logic layer moved inside.
- **Room package:** a compiled room (component trees and script text). The
  room's script runs on top of the guest runtime and sees only the script API.

## 2. Goals and Non-Goals

**Goals**
- The platform contains script exceptions and resource failures in their
  room. Scripts have no access to other rooms, the app's JavaScript engine,
  the network or the device. Host process loss has the boundary in §5.4.
- A failed turn leaves the room showing its last successful state, or a
  suspended placeholder; never a half-applied change.
- One failing room never stops or resets another room.
- Successful full-session replays produce the same logical outputs across
  supported platforms under the conditions in §5.8.
- All existing rooms (the sample rooms, Today and other official rooms) run in
  the engine, and the interim logic layer is retired.
- The renderer uses protocol v0 with navigation §4.4. The platform
  placeholder exposes a host-owned Retry action (§5.4).

**Non-Goals (this version)**
- Sockets beyond state, navigation and records: `time`, `notify`, `me`,
  `ai`, `random`, `signal`, `events`, device capabilities (§8).
- Durable events and waking closed rooms.
- The server checker itself. This doc fixes only what the server must share
  with the phone (§5.7).
- Final limit values: they are provisional until measured on physical devices
  (plan_roadmap gate).
- Running more than one engine thread, or preempting a turn to let another
  room run.

## 3. Boundary and Ownership

| Item | Owner |
|---|---|
| `EngineLogicLayer` (implements `LogicLayer`), room sources, generations, checkpoints, input settlement, latest `pages`, suspension and the platform Retry action | `app/src/engine/host/` |
| Limits configuration | `app/src/engine/limits.ts` (platform-owned; not readable or writable from a room) |
| Guest runtime source: script API, scheduling, all-or-nothing turns, checkpoint export and import | `app/src/engine/guest/`, reusing `app/src/logic/` (evaluation, expansion) and `@vue/reactivity` |
| Guest bundle: one self-contained JavaScript file built from the guest source; committed, with its SHA-256 | `app/scripts/build-guest.mjs` → `app/src/engine/generated/` |
| Engine core on Android and iOS: runtimes, limits, the engine thread; vendored quickjs-ng | `app/modules/quickjs-engine/` (Expo Module; Kotlin + JNI, Swift, C) |
| Engine core on the web: one module Worker, the patched WebAssembly build of the same quickjs-ng | `app/public/engine/`; platform adapter in `app/src/engine/platform.web.ts` and reproducible patch under `app/modules/quickjs-engine/vendor/patches/` |
| Room package format | This doc (§4.1). Bundled packages are produced by `compile-rooms.mjs`; external packages by the checker (deferred) |
| Whether external packages may load on a platform | The platform switch of ADR-0001, read by the host's room source |
| Protocol v0 and its navigation extension | Renderer §4 and navigation §4.4. The engine adds problem codes (§4.5) and the optional host connection method described below |
| When a room opens and closes, which pages are open | The shell (navigation §5.3); the engine follows `open`, `pages` and `close` |

The host and renderer both validate snapshot and patch transitions through
`protocol/tree.ts`. Each holds its own tree and publishes a transition only
after validation succeeds. Draft text and subscriptions belong to the renderer.
The engine runs `evaluate.ts` and `expand.ts` in the guest, so what
expansion adds to a node, such as a block piece's `light` (renderer §4.3),
reaches the renderer from the guest bundle; a change to either means a
rebuilt bundle. The former interim
connection lives only in `app/src/logic/__tests__/fixtures/` as a reference for
parity tests. The suspended-room control calls `LogicConnection.retry?()` on
the existing host connection. Duplicate calls during recovery coalesce. This
method is local to the connection and generates no new protocol v0 message.

## 4. Interfaces and Data Shapes

### 4.1 Room package

```ts
interface RoomPackage {
  format: 1
  id: string
  pages: { name: string; tree: TreeNode }[]   // navigation §4.4; a room without <page> has one page, "main"
  script: string        // the body of setup(api, props): plain JavaScript, no import, no export
  data?: DataManifest   // read and write grants for built-in record types
  arts?: Record<string, string>  // art name -> content hash (block world §4.9)
  blocks?: true         // a block room (block world §4.9); absent for other rooms
  hash: string          // SHA-256 of the canonical JSON of the fields above
}

type RoomBlueprint = RoomPackage & { artObjects?: Record<string, Art> }  // hash -> art, for the first install only
```

- A package carries art by hash only. The art itself stays with the host:
  a bundled blueprint brings `artObjects` for the room's first install
  (design_patch_log §5.1), and afterwards the host reads art from the room
  history.

- Canonical JSON sorts object keys and keeps array order
  (`protocol/canonical.ts`). The room compiler and the device compute the
  hash the same way. The art table is part of the hash, so a package that
  only redraws an art piece under the same name has a new hash.

- `TreeNode` and the expression subset are renderer §4.1. Templates are
  compiled and checked before they reach the engine, which never parses
  templates. The app parses the expressions she writes (design_agent §4.5) with
  the compiler's own parser, outside the engine, loaded when first needed.
- `script` is compiled by the engine inside the room's own runtime, never by
  the host.
- A package is data. Loading one never runs code outside its runtime.

### 4.2 Room sources

```ts
interface RoomSource {
  resolve(room: RoomRef): RoomPackage | undefined
}
```

The host combines two sources, in order:
1. **Bundled:** packages compiled into the app. Always available. When the
   host is given a package source (`RoomPackageSource`), a bundled package is
   only the room's blueprint: each open resolves it to the room's current
   head in the room history (design_patch_log §5.6).
2. **External:** packages from her (delivered after the checker passes them).
   Consulted only when the ADR-0001 switch for the current platform is on.
   Off by default on every platform; development builds may turn it on.

An unknown room, or an external room while the switch is off, opens as a
placeholder with problem `room_unavailable`.

The package source also reads art: `readArt(hash)` returns the art stored
under that hash in the room history, checked against its hash.

### 4.3 Engine core interface

The host reaches the engine core only through this interface. Every value
crossing it is a JSON string; no object, function or handle of a runtime
ever leaves the engine core.

```ts
interface EngineCore {
  create(limits: RuntimeLimits): Promise<RuntimeId>
  run(rt: RuntimeId, turn: string /* Turn as JSON */): Promise<string /* TurnResult as JSON */>
  destroy(rt: RuntimeId): void
}

interface RuntimeLimits { memoryBytes: number; stackBytes: number }

type Turn = { idBase?: string; data?: Results; sky?: SkyReading } & (
  | { kind: 'load'; guest: string; pkg: RoomPackage; props: Record<string, Json>;
      checkpoint?: Checkpoint; now: string; seed: number; budgetMs: number }
  | { kind: 'message'; msg: RenderMessage | PagesMessage; now: string; budgetMs: number; reconstructing?: boolean }
  | { kind: 'data'; data: Results; now: string; budgetMs: number }
  | { kind: 'sky'; now: string; budgetMs: number })   // sky carries the new minute

interface SkyReading { hour: number; daylight: number }   // block world §5.9

type TurnResult =
  | { ok: true; out: LogicMessage[]; navigate: NavigateMessage[]; checkpoint: Checkpoint; subscriptions?: Subscription[]; writes?: Write[] }
  | { ok: false; reason: 'timeout' | 'memory' | 'stack' | 'error' | 'output' | 'data_limit'; detail: string }
```

`PagesMessage` and `NavigateMessage` are navigation §4.4's `pages` and
`navigate`. `now` is the host's wall clock as ISO 8601; `seed` seeds the
runtime's random numbers (§5.8).

`sky` is the value of `$sky` in a block room's bindings (block world §5.9).
The host sends it only while an open page's bindings read `$sky`: with the
`pages` message that opens such a page, with the replayed message when a
room is reconstructed, and as a `sky` turn when the local minute changes.
A `sky` turn runs no script, writes no data and re-evaluates only the
expressions that read `$sky`. When no open page reads it, the host stops
listening to the clock.

**Trial expansion** (for [her view](design_her_view.md) §4.2). The host
expands a candidate document for one page instance without touching the
room's live runtime. It adds no turn kind:

```ts
interface TrialExpansion {
  expand(r: { pkg: RoomPackage; instance: Omit<PageInstance, 'instance'>;
              sky?: SkyReading; acts?: (RoomEvent | InputMessage)[] }): Promise<
    | { ok: true; root: NodeId; nodes: ReadonlyMap<NodeId, RenderNode>; revision: string
        reads: ReadonlySet<TypeId>          // the types of the records its queries read at the end
        after: { root: NodeId; nodes: ReadonlyMap<NodeId, RenderNode> }[] }
    | { ok: false; reason: Failure | 'data_unavailable'; detail: string }>
}
```

1. The host creates a scratch runtime with the configured limits.
2. It runs an ordinary `load` turn with the candidate package and the room's
   last committed checkpoint (none for a room never opened), as §5.3 does.
3. It runs an ordinary `pages` message turn opening only the requested
   instance, with the subscriptions' current results, as the replay of §5.4
   does.
4. With `acts`, it then sends those events or inputs in order, as the user would.
   The writes asked for so far are run in a transaction that is always rolled
   back, so a write the store would refuse fails the expansion, and so does
   state above its size limit. The copy's queries are read inside that
   transaction. `nodes` is the page before the acts; `after` holds the page
   after each of them.
5. It destroys the runtime. Nothing the turns return is committed or
   published: no checkpoint, writes, navigation, art or problems.

The candidate's script is the one compiled, so a candidate that changes the
script is expanded with it. The live runtime of an open room is not
involved. A failed turn fails the expansion and nothing else.

`revision` is an opaque key that changes whenever the room's committed state
or any stored record changes. It is read before the `load` turn. Two
expansions with the same package, instance and revision return the same
nodes.

**Preparation** (for the [world engine](ui/design_world_engine.md) §5.1) is a
trial expansion of a page nobody has asked for yet, without `acts`:

```ts
interface Preparation {
  prepare(r: { pkg: RoomPackage; instance: Omit<PageInstance, 'instance'>;
               sky?: SkyReading; stopped?: () => boolean; turn?: (ms: number) => void }): Promise<TrialResult>
  idle(): Promise<void>                                        // the open rooms have done all they were asked before
  concerns(room: string, types: ReadonlySet<TypeId>): boolean  // whether an open room shows records of these types
}
```

- Each of its turns is a job of its own in the lower lane, so a turn of an open
  room goes before the next one. A turn may take 50 ms, loading included.
- It ends before its next turn, with the reason `stopped`, when `stopped()` is
  true, or when the room's state or a record of a type its manifest names has
  changed since it began. A result that a change has overtaken is `stopped` too.
- A result names the types of the records it was read from (`reads`), as every trial
  expansion does, so that whoever keeps it knows which later changes concern it.
- `turn` is told how long each turn took.

### 4.4 What a room's script sees

The script runs as `setup(api, props)` and sees exactly:
- the script API of renderer §5.5: `useState`, `computed`, `watch`, `t`,
  `fmt`;
- the data API of [the data layer](design_data_layer.md) §4.2: `useQuery`, `useRecord` and `db`;
- the navigation calls of navigation §4.3 (`room.push`, `room.sheet`,
  `room.back`, `room.go`);
- the language built-ins of building system §7 (objects, arrays, `Math`,
  `JSON`, `Date`, `Map`, classes, closures, …).

It does not see: `eval`, the `Function` constructor or any constructor that
compiles source (including those reachable as `.constructor` of a function),
module loading, timers, `fetch`, workers, or any host object. These are
removed from the runtime after the guest bundle and the package's script are
compiled and before the script runs.

### 4.5 Problems added by the engine

Reported through the existing `problem` message and `RoomView`'s `onProblem`:

| Code | When |
|---|---|
| `engine_timeout` | A turn exceeded its time budget |
| `engine_memory` | A runtime exceeded its memory cap |
| `engine_stack` | A turn exceeded the stack limit |
| `engine_error` | A turn threw (handler, watcher, `setup`, or the render description) |
| `engine_output` | A turn's result exceeded the output limit |
| `engine_crash` | The host survived loss of the shared engine core and invalidates the affected runtimes (§5.4) |
| `data_denied`, `data_rejected`, `data_limit`, `data_unavailable` | Data layer §4.6 defines grant, validation, budget and storage failures |
| `room_unavailable` | No source has the room, or its source is switched off |
| `room_suspended` | The room failed too often, or could not be rebuilt from its checkpoint (§5.4) |

`engine_error` keeps the detail the guest gave (the interim layer's
`handler_failed` and friends become its detail). The problem log for her
(building system §12) records the room, package hash, turn kind and reason.

## 5. Runtime / Lifecycle Semantics

### 5.1 Threads and order

- Android and iOS run one engine thread per app process; the web runs one
  module Worker. Her code never runs on the app's JavaScript thread.
- Turns from all rooms enter one queue in arrival order and run one at a
  time, each to completion or to its budget. A second, lower lane holds the
  turns of preparations (§4.3); one of them starts only when nothing else waits. Turns of one room keep the order
  in which their messages were sent (renderer §4.3).
- A queued turn waits for earlier turns to finish or be interrupted. The
  deadline is checked cooperatively. Time to the next interrupt check and
  engine cleanup can extend that wait beyond the nominal budgets (§5.5).

### 5.2 Turns

A **turn** is one unit of work in one runtime: loading a room, or handling
a changed query result or one message (`event`, `input`, `resync`, or `pages`). Inside a turn the guest
uses the following scheduling order: run the
handler or write the model, run changed watchers (at most 20 rounds),
recompute the render description, diff it, produce one patch with the
message's acks. A `pages` message adds and removes page instances' nodes
(navigation §4.4) and is always answered with a patch, empty when nothing
changed; `resync` produces a snapshot. On block pages each instance's
`chrome` is the value of `$chrome` in that page's bindings (navigation
§5.10): an instance that stays open with the same page and params keeps
its expansion, and a changed `chrome` re-evaluates only the expressions
that read `$chrome`.

Navigation calls made during the turn are collected, not sent; any
microtasks the turn queues run before the turn ends, within its budget.

**All or nothing.** When the turn succeeds, its result carries everything it
produced, including subscription changes and buffered writes. The host validates the
render and subscriptions, then commits the durable checkpoint, ordered writes and
audit entries in one SQLite transaction. After commit it publishes render and
navigation messages and schedules relevant subscriptions.

**Art in block rooms.** The engine still returns one snapshot or patch;
the host delivers the art (block world §4.9). Before it commits a turn of
a block room, the host checks that every art hash the new tree names is in
the opened package's art table and reads it with `readArt`; an art outside
that version, or one that does not resolve, fails the turn. After commit
it publishes one `art` message, with every art this connection has not
been sent yet, then the render message. The first snapshot and the
snapshot that answers `resync` (and a recovery snapshot) carry all the art
they name. The room's mode must match its package's `blocks`. Only live user events
and inputs can write records. See the data layer §5.4 for refresh scheduling. When the turn fails for any reason, **nothing it
produced is sent**, including `navigate` requests made before the failure,
and the runtime is discarded (§5.4). The guest still rolls `useState` back
itself for errors it catches (renderer §5.5), but correctness never relies
on that: a discarded runtime cannot leak a half-done turn.

### 5.3 Opening and closing

1. The shell calls `open(room, props)`. The host resolves the package (§4.2),
   creates a runtime with the configured limits, and runs a `load` turn: the
   guest bundle is evaluated, the package's script is compiled, the runtime's
   dangerous built-ins are removed (§4.4), and `setup` runs.
2. The host buffers the shell's first `pages` if it arrives during load. It
   stages load and that first page expansion until it has a valid snapshot
   covering the actual instances, including a detail-only entry. Only then
   does it publish the initial state. Failure shows the platform placeholder.
3. Every later `pages` replaces the remembered list before its turn runs.
4. An actual `close()` ends the connection in every state, including
   suspension or recovery. Invalidate outstanding work and release the
   in-memory checkpoint, subscriptions, pages, input records and failure history.
   A later `open()` restores the last durable checkpoint by room id. Switching dock rooms keeps the existing connection alive.

### 5.4 Checkpoints, generations and rebuild

**What the host retains.** A committed checkpoint contains the named
`useState` values, the random generator's state for the next draw and the
latest successfully handled input sequence per field. It belongs to one
connection. SQLite retains named state, encoded dates, RNG position and
the package hash across connections. Input acknowledgements start empty on
reopen. On a hash change, setup can add state names while retaining old ones.
The host saves the new hash and state after successful page reconstruction.
A failed upgrade leaves the previous checkpoint available. The host also owns the shell's latest full
`pages` list and the terminal input sequences described below. Ordinary
local variables and closures are created again by `setup`.

State uses JSON values plus `Date`. For the JSON checkpoint, encode dates
as UTC epoch milliseconds (null for an invalid date) and record their paths
separately as arrays of object keys or array indices. Decode only the
recorded paths before handing state to the guest. A number, an ISO-looking
string and an ordinary object retain their original types.

**Input settlement.** The host keeps a per-field high-water mark for input
sequences whose handling has ended, including rejected inputs. On a failed
`input`, report the failure and mark exactly its sequence as handled. Carry
the maximum of this mark and the checkpoint's ack for that field in the
recovery snapshot, alongside the restored field value. The existing store
then clears the failed edit's pending flag. A newer, still-queued edit
keeps its local text and pending flag until its own turn ends. The host
never replays the failed input. Marks belong to the connection and page
instance and are released when the field is retired.

**Atomic recovery.** Invalidate the failed generation before disposing of
it. Only results for the live connection and current generation may commit.
Keep the last committed checkpoint throughout these steps:

1. Create a candidate runtime and load the package and props using the
   checkpoint. The package is the same one, or the room's new head when the
   recovery is a head reload (below). Stage all candidate results privately.
2. Replay the latest full page list. Validate the resulting snapshot against
   the requested instance roots, node store rules and byte budgets. If the
   shell changes the list meanwhile, reconcile the newest list before
   publication. Keep surviving user messages in order.
3. Publish one recovery snapshot with settled input acks. Resume queued
   turns only after this succeeds. Recovery setup and rendering must retain
   the restored state and RNG position and must produce no navigation effects.

A candidate whose script differs from the one that wrote the stored state may
be tried with other states first (data layer §5.3). Otherwise, a
failure in creation, load, page replay or snapshot validation discards
the candidate and suspends the room immediately. The prior checkpoint
remains available. The host also suspends on the provisional rolling
failure threshold or queue limit (§5.5).

**Head reload.** When the room history commits a new head for an open room,
the host runs atomic recovery with the new package at the next turn
boundary. The turn in flight finishes first, and queued turns wait for the
candidate. Heads committed meanwhile coalesce into one reload of the
latest. The candidate is an upgrade load (data layer §5.3), keeps the
connection's input acknowledgements and still-queued edits, and replays the
page list. If another connection's upgrade wins the checkpoint revision
race, the candidate reads the disk again and rebuilds. A failure suspends
the room with a `problem` naming the head reload, and Retry resolves the
newest head.

**Suspension and Retry.** The platform placeholder owns Retry, available
even for an already-open dock room. Suspension preserves the checkpoint
and current pages in host memory, invalidates in-flight work and discards
queued interactions. Settle discarded input sequences so their drafts
cannot reappear on Retry. Continue tracking shell page changes. One explicit
Retry starts one recovery attempt on the same connection (a fresh load if
initial opening never committed). Concurrent taps share that attempt.
Success resumes the room and resets the failure window. Failure leaves it
suspended with the same checkpoint. A dock switch alone does not retry.
An explicit shell close still follows §5.3.

**The way out of her code** (ADR-0008). When a suspended room's head holds her
script, meaning it differs from the script of the room's first version, the
placeholder also offers **Undo her change**. It goes back to the script from
before the version that first had the head's script, and keeps the picture, if
every name the pages use exists in that script. If not, it restores that whole
version, and says before the tap that later changes to the picture go too. Both
are the user's restore (patch_log §5.5), followed by Retry. A chain of broken
scripts leads back to the blueprint's.

**She hears of it.** A fault of a room whose head holds her script reaches her
as the passive perception `room-fault`, with the line, once per version.

**Where her scripts are off** (ADR-0001), a room whose head holds one does not
run. The scripts the app itself gave a room, at first and with every new shape
(patch_log §5.9), are not hers and run. A room with hers opens as
the placeholder with `room_unavailable`, and trial expansion refuses it.

**Loss of the shared core.** If the host adapter and its memory survive a
Worker exit or a recoverable native core failure, invalidate outstanding
results, discard the lost turns, settle their inputs and recreate the core.
Rebuild previously active rooms in opening order from their own checkpoints
and page lists. Previously suspended rooms stay suspended. A failed room
rebuild leaves that room suspended and recovery continues for its neighbors.
If the core cannot restart, expose Retry for the affected rooms. After process or tab loss, the next open restores the last SQLite commit with a fresh page list and input session.

### 5.5 Limits

Engine budgets come from `engine/limits.ts`. The guest, host and store share data budgets through `protocol/persistence.ts`. Nothing in a
package, a script or a turn can raise them. The values below are
**provisional**. The flashcard trial exercised an 8 MiB heap, a 512 KiB stack
setting and a 25 ms interrupt deadline on an emulator and in Chrome. The
50 ms message and 250 ms load deadlines below are candidates for the next
measurements. Final budgets require physical-device results.

| Limit | Provisional value | Enforced by | On breach |
|---|---|---|---|
| Memory per runtime | 8 MiB | The engine's own allocation accounting (cumulative, per runtime) | Turn fails, `engine_memory` |
| Stack per runtime | 512 KiB | The engine's stack check | Turn fails, `engine_stack` |
| Time per message turn | 50 ms | Interrupt handler checking a monotonic deadline | Turn fails, `engine_timeout` |
| Time per load turn | 250 ms | Same | Rebuild fails → suspended; first open → placeholder |
| Watcher rounds per turn | 20 | Guest runtime | Turn fails, `engine_error` |
| Render and navigation output per turn | 512 KiB | Engine core during encoding | Turn fails, `engine_output` |
| Encoded checkpoint per turn | 1 MiB | Engine core during encoding | Turn fails, `engine_output` |
| `navigate` requests per turn | 8 | Guest runtime | Turn fails, `engine_error` |
| Queued messages per room | 256 | Host | Room suspended |
| Failures before suspension | 3 within 60 s | Host | Room suspended |

**Wire size.** Charge two independent sections of a successful result. Count
the UTF-8 bytes of compact JSON for the effects (including any subscriptions and writes) and, separately, the
complete encoded `checkpoint` value including date metadata. Include keys,
punctuation and escaped characters as transmitted. Exactly the cap is
allowed. The fixed outer framing adds a constant overhead to the sum of the
two bounds. Serialize each section once, stopping on the first excess byte
before transfer or host decoding. Either breach discards both sections and
all effects and returns a bounded `engine_output` diagnostic. Failure details
also fit within the output budget.

**Time.** Measure wall-clock time on the engine thread from the turn's start.
Record when the deadline expires, when control returns and how long the
neighboring room waits. The deadline requests interruption. Observed return
latency includes interrupt-check granularity and cleanup.

Memory is the runtime's own accounting, which differs slightly between
platforms because each platform's allocator sizes blocks differently
(ADR-0002). The checker therefore warns her when a trial run uses more than
half of any cap, and never passes a room that only just fits.

### 5.6 Platforms

| Platform | Engine core | Notes |
|---|---|---|
| Android | Native quickjs-ng, vendored and pinned, built with the app | Development build required (`expo-dev-client`); Expo Go cannot load it |
| iOS | The same, built with the app | An interpreter, no JIT. External packages stay off until Apple answers (ADR-0001) |
| Web | The same quickjs-ng version as WebAssembly, built by us with the block-size accounting patch, in one module Worker | The stock npm build is not used: its cumulative memory cap does not hold (ADR-0002) |
| Server and tests | The web build's WebAssembly, run in Node | Engine semantics are tested in Node in CI (§7) |

The web adapter resolves the Worker under the Expo export's configured base
path. Its module and WebAssembly imports resolve relative to the Worker. For
a subpath release, use the same mount path for the export and HTTP server.

### 5.7 What every platform shares

Phone, web and server run, for one app version:
- the same quickjs-ng version (one pin, upgraded everywhere at once);
- the same guest bundle (identified by its SHA-256);
- the same `limits.ts` values;
- the same `Turn` and `TurnResult` shapes.

A replay fixture records the engine version, guest bundle hash, limits
version and package hash together with the ordered inputs in §5.8.

### 5.8 Determinism

**Full replay** starts from the same initial state, package, props, guest
bundle and initial random seed. Feed the same ordered messages including
`pages`, query results, per-turn `idBase` and `now`, and any recorded lifecycle or injected failure
events. Guest Date operations use UTC, including getDate() and other
calendar getters. At 01:00 in UTC+8 these return the previous UTC date.
User-facing dates are formatted in the host time zone. The future time
socket must expose local calendar dates to room authors and document them in
the script guide. A replay using that socket must record its civil-time input. For turns that complete on both targets, compare logical render
messages, navigation requests, writes and committed state. Compare timings, memory
use and resource-limit outcomes separately on each target.

**Recovery** starts at the last commit. `Date.now()` and zero-argument
`new Date()` use the supplied turn time. Normal execution starts the
versioned guest generator at the initial seed and commits its position with
state. Failed turns and reconstruction may use a scratch copy. The first
ordinary turn after recovery starts at the committed next draw. Recreate
watchers, functions and plain variables through setup. State that must
survive a fault belongs in `useState`. Rebuilding from a checkpoint
guarantees the state and platform metadata listed in §5.4.

### 5.9 Future sockets

The record socket already collects effects for the host to commit after a
successful user-input turn. Future sockets (§8) must distinguish user,
scheduled-room and companion actions to enforce the acting principal's
permissions (building system §10).

## 6. Invariants

1. Room scripts and template expressions run only inside an engine runtime,
   never on the app's JavaScript thread or in its JavaScript engine.
2. Each open room has its own runtime. Nothing crosses between runtimes or
   between a runtime and the host except JSON strings.
3. A runtime contains only the guest bundle, the room's package and the APIs
   in §4.4. Its code cannot compile new code.
4. A turn is all or nothing: its render messages, `navigate` requests and
   checkpoint, record writes and audit entries take effect together, or none of them do.
5. Recovery publishes the last committed room state with settled input
   sequences, or shows the suspended placeholder. A later pending local edit
   may still overlay its committed field value.
6. No result from an older generation reaches the render layer or the shell.
7. Limits come only from the shared platform configurations (§5.5); no package, script or message can
   change them.
8. One room's failure, rebuild or suspension never changes another room's
   state or rebuilds it (except a whole-engine crash, which rebuilds each room
   from its own checkpoint).
9. External packages load only while the platform's ADR-0001 switch is on;
   bundled packages always load.
10. Closing a connection or losing the host process preserves its last durable
    checkpoint. Pages, input acknowledgements and failure history are session-local.
11. Phone, web and server share the engine version, guest bundle, limits and
    turn shapes of one app version.
12. The engine implements `LogicLayer`; the render layer and the shell depend
    on it only through `protocol/`.

## 7. Failure Modes and Validation

| Failure | Result |
|---|---|
| Infinite loop in a handler, watcher, `setup` or template expression | `engine_timeout`; recover from the last commit, or show the placeholder if initial opening failed |
| Runaway allocation, at once or accumulated | `engine_memory`; rebuild |
| Deep recursion | `engine_stack`; rebuild |
| Exception anywhere in a turn | `engine_error`; rebuild |
| Huge render description or checkpoint | `engine_output`; rebuild |
| Navigation call followed by any of the above in the same turn | The `navigate` request is dropped with the rest of the turn |
| Candidate creation, checkpoint load, page replay or snapshot validation fails | Candidate discarded, room suspended, previous checkpoint retained for Retry |
| A room keeps failing | Room suspended after 3 failures in 60 s |
| Late result from a discarded runtime | Dropped by generation |
| Shared core is lost while host survives | `engine_crash`; restart the core and recover previously active rooms independently |
| Host process or tab terminates | Reopen restores the last durable checkpoint with fresh session metadata |
| Unknown room or external room while switched off | Placeholder, `room_unavailable` |

**Automated tests** (Node, against the WebAssembly build, in CI):
- every sample room gives the same snapshots and patches in the engine as in
  the test-only reference layer for scripted sessions;
- timeout, single and cumulative over-allocation, deep recursion, throw and
  oversized output each fail the turn, send nothing from it, and rebuild to
  the last checkpoint, with the room answering afterwards;
- a handler that calls `room.push` and then loops sends no `navigate`;
- after a rebuild the remembered `pages` is replayed before the first
  snapshot, and page instances and their params are restored;
- a result tagged with an old generation is dropped;
- exercise the configured failure threshold and same-connection Retry as
  specified in the acceptance cases below;
- one room failing leaves a second room's state and responses unchanged;
- `eval`, `Function`, `(function(){}).constructor` and the async and
  generator function constructors cannot compile code; changing
  `Object.prototype` in one room is not visible in another;
- compare logical results of full replays and restored state separately (§5.8);
- bundled packages always load; external packages load only with the switch
  on.

### Contract acceptance cases

| Case | Exercise and pass condition |
|---|---|
| Failed input and a newer edit | Commit field value `12`. Time out input seq 7 (`123`). The recovery snapshot contains `12` and ack 7. With no later input, the field displays `12` with pending cleared. Repeat with seq 8 (`1234`) already queued. The same snapshot leaves `1234` visible and pending until seq 8 succeeds. Seq 7 runs once. |
| Atomic rebuild and suspension | Start with a committed detail page and params. Inject failure separately at create, load, page replay and snapshot validation. Each leaves the same checkpoint and a placeholder, with zero candidate patches or navigation requests. A successful Retry publishes exactly one snapshot of the current pages before processing a queued event. A late result from the discarded generation has no effect. |
| Retry and close | Using a test clock, reach the provisional threshold of three failed turns within 60 s. Switching away from the suspended dock room and back preserves the placeholder. Retry twice while recovery is in flight and observe one attempt. A failed Retry retains state. A successful Retry restores it. Repeat with a real close while suspended or recovering; the next open restores committed named state, starts a new input session and ignores late results. |
| Independent output budgets | At the engine-core boundary a 600 KiB checkpoint with a small patch fits the wire budget. The host separately enforces 64 KiB on the persisted subset before commit. For each section, keep its peer valid and exercise exactly its byte cap and one UTF-8 byte over, including multibyte text and JSON escapes. Both sections exactly at their caps commit together. Any excess yields only the failure diagnostic, keeps the prior checkpoint, and delivers zero candidate render or navigation messages. |
| Replay and recovery | Replay the same complete fixture twice with fixed inputs, time and seed. Compare logical outputs. Include a nested Date, its ISO text as a string, a plain local counter and a seeded draw. After a successful commit, draw again in a turn that fails. On recovery, assert the Date type and instant, unchanged string, reset local counter, and next draw identical to the successful control path that skipped the failed turn. |
| Core loss and cold start | Terminate the Worker with A in flight and B committed. A drops the stale result; both recover their own commits. Repeat with A's recovery forced to fail; B can still flip its card. Exercise the surviving-host path with a recoverable native core failure. Separately terminate the native app process and reopen it; the initial room restores its last durable state with fresh pages and input acknowledgements. |
| Provisional deadlines on hardware | On a physical Android phone, exercise ordinary input, opening a room and a turn that exceeds the candidate deadline while B receives a click. Record submission, enqueue, engine start and return, host receipt and visible frame. Report deadline overrun and B's observed wait alongside frame time and process memory before choosing production limits. |

**On Android (development build, emulator in CI where available):** the
gallery's rooms run through the native engine core; a timeout and a memory
breach are contained, and taps in another room keep working.

**Interactive acceptance:** Today runs in the navigation shell. The four sample rooms run in the development gallery on Android and web; a deliberately misbehaving
development room (buttons for an infinite loop, a memory hog, deep recursion,
a throw after a navigation call) shows each failure contained, the room
restored, and its neighbor unaffected.

## 8. Deferred Scope

- Sockets: `time` (timers, recurring tasks), `notify`, `me`, `ai`,
  `random` as a socket, `signal`, `events`, device capabilities; host API
  call-rate limits that come with them.
- Durable events and waking closed rooms (plan_roadmap).
- The server checker and trial runner, beyond the shared contract of §5.7.
- Final limit values, measured on physical devices (plan_roadmap gate);
  iOS measurement once a device is available.
- Bytecode caching of the guest bundle to shorten room opening.
- More than one engine thread, or preempting long turns.
- Web browsers other than Chrome (Safari, Firefox) as validated targets.
- Offering the block-size accounting patch upstream to quickjs-ng
  (ADR-0002).

## 9. Changelog

Full history: [Isolated Engine Changelog](changelog/design_isolated_engine.md).
