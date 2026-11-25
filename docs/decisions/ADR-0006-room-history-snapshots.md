# ADR-0006: Rooms keep a linear history of content-addressed snapshots

**Status:** Accepted
**Date:** 2026-11-25
**Deciders:** project author (human), with Claude
**Related:** `docs/design_patch_log.md`; `docs/in_process/plan_patch_log.md`; `docs/ui/design_block_world.md` §4.10; `docs/design_building_system.md` §11, §14; `docs/decisions/ADR-0003-storage-follows-ownership.md`

## Context

She and the user change rooms: she places, changes and removes components
built from blocks; later she also writes code. The user arranges rooms. The
author's needs (plan_patch_log Part I):
1. save a layout and switch back to it at any time;
2. go back even without having saved, after later changes by either side;
3. undo, then restore if the undo was a mistake;
4. once something new is changed after an undo, that undo can no longer be
   reversed.

Official rooms are starting points, like more authoritative blueprints.
Once a room is changed, it belongs to the user, and official updates are
never forced on it. Sync, an encrypted backup and server copies come later
(ADR-0003). The user's records must never roll back with a room (building
system §11).

## Options considered

### A — Operation log with replay
The room is the official tree plus the active patches, replayed in order.
- Pros: every step is recorded; any single change can be undone.
- Cons: undoing from the middle makes later patches fail, which needs void
  states, dependents, reinstating and conflict rules. Three review rounds
  kept finding edge cases in them. Need 4 shows that the selective undo
  that causes this is not wanted.

### B — Full snapshots
Every version stores the whole room.
- Pros: simplest; every version stands alone.
- Cons: art repeats in every version, so storage grows quickly.

### C — Content-addressed snapshots (Git-like), linear
Every version is a complete snapshot whose parts are stored once by hash.
Each version also keeps the patch that produced it.
- Pros: restoring any state is exact; storage grows only by what changed;
  comparing versions is cheap. The patch supports merging changes made
  against an older version, so stale changes and later sync have one rule.
  Code can share the same timeline later.
- Cons: more machinery than B. Undoing one old change while keeping later
  ones is not available; a revert can be added later.

### D — Undo/redo stack
- Pros: minimal.
- Cons: usually in memory only; no saved layouts or points in time.

### E — CRDT
- Pros: automatic merging across devices.
- Cons: heavy. Trees with moves are hard to merge. Her changes are checked
  before they take effect, which conflicts with automatic merging.
  Concurrent offline editing of one room on two devices is rare.

## Decision

Option C.
- A room is created by copying its blueprint (an official room, later any
  blueprint) into its first version. App updates never change an existing
  room.
- Every change makes a new version on the room's linear, append-only
  timeline. Undo, redo and restore also make new versions; history is never
  rewritten.
- A version is a manifest of hashed parts: page trees, art and, later,
  script. It records the patch that produced it, when there is one.
- The user's records are never part of a version.

Compatible with PRINCIPLES.md §2: keeping history, undo and pins are
promises her code cannot be trusted to keep, so the platform provides them.

## Consequences

- Undo is linear: undo reverses the latest change; redo is available until
  the next change. Any earlier state stays reachable by restoring it, at the
  cost of the changes made since.
- Official updates and bug fixes do not reach rooms already created. They
  may be offered later as blueprints.
- The block world's `applyOverlay` applies a change once, to the current
  version's tree. Rooms no longer replay patches when they open.
- Sync exchanges missing hashes. An encrypted backup must name objects by
  keyed hashes, so that the server cannot see shared content.
- Storage is kept for the life of the install (plan_patch_log); growth is
  measured with real art changes.

## Why the rejected options were rejected

- **A:** its complexity serves selective undo, which the author does not
  need.
- **B:** wastes storage on unchanged art.
- **D:** cannot meet needs 1 and 2.
- **E:** costs far more than the rare case it solves, and fits badly with
  checked changes.
