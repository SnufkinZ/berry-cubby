# Room History: Versions, Undo and Saved Layouts

**Type:** New Feat
**Status:** In progress
**Priority:** High
**Date:** 2026-11-24
**Owner:** fullstack
**Related work:** `docs/decisions/ADR-0006-room-history-snapshots.md`, `docs/design_patch_log.md`, `docs/ui/design_block_world.md` §4.10, `docs/design_building_system.md` §11, §14, §15, Appendix C, `docs/design_data_layer.md`, `docs/design_isolated_engine.md` §4.1, §5.4, `docs/decisions/ADR-0003-storage-follows-ownership.md`, `docs/PRINCIPLES.md` §2.2, §2.5, `docs/in_process/plan_block_world.md`

The file keeps its original name, `plan_patch_log.md`, because other docs
link to it. Since 2026-11-25 it plans the room history (Part I, "Revised
direction").
---
## Part I — Requester Intent and Use Cases

Source: the author, in conversation on 2026-11-24 and 2026-11-25, after the
block world work was split (plan_block_world, Track "Design approved; work
split").

**The split.** The block world agent owns a pure function: a room tree plus
structural patches gives the room the user sees. It computes and stores
nothing. This plan owns everything else about changes to a room: where they
are stored, their order, the record of who changed what, and undo. The shared
contract is the structural patch format (building system §11, Appendix C) and
block world §4.10. The block world agent asked that the patch format change
only after checking with them, and that this work take into account
PRINCIPLES §2.5 and three questions: how long history is kept, whether she can
see what the user deleted, and where her memory is stored.

**Scope: one layer of data only.** The author has not yet decided how she and
her memory system are designed, and does not want to decide it now. Of the
four layers of data:
1. the user's records (done, data layer);
2. the history of changes to the home (this plan);
3. the chat log (with the chat design);
4. her mind: character, diary, private notes, memory (later);

only layer 2 is decided here. The dependency is one way: her memory may later
read this history, but this history does not depend on how her memory works.
Whether she remembers the content of the user's deleted records or chat
belongs to layer 4 and is out of scope.

**Not a diary.** The docs call this record the "decorating diary". The author
rejected the name: she does not write it; it is a mechanical record. In
theory the user should not touch this layer either. The user learns about her
changes in three ways instead of browsing it:
1. a short system notice when she changes something, with an undo button;
2. long-pressing an item shows that she placed it, with her reason, and
   offers undo;
3. asking her in chat; she answers in her own words.

The author first accepted the name **patch log**. With the revised direction
below, the record holds versions of a room rather than only patches, and the
plan calls it the **room history**.

**Decisions (2026-11-24).**
- *Superseded by "Revised direction" (2026-11-25):* undoing a change that
  later changes depend on undoes only that change, and the dependents become
  void.
- **Who may undo what:** both may undo each other's changes. She cannot undo
  anything that touches an item the user pinned. Her undo of the user's
  change counts as an ordinary change of hers: it is checked, a major one
  needs the user's consent, and it is recorded. "The user's change wins"
  still governs simultaneous edits (building system §11).
- **She knows when the user removes or undoes what she placed.** This covers
  the home's layout only, not the user's records or chat.
- *Superseded by "Revised direction":* when an app update no longer accepts
  one of her changes, that change is skipped and she is told.

**Why structural patches at all** (confirmed in conversation): they are
needed even without the App Store question. The user's own arrange-mode edits
are structural patches; small edits do not justify code changes; conflicts
can be merged per component; and she and the user can change the layout
without code.

**Retention (decided 2026-11-24).** The history is kept for the life of the
install.

**Review decisions (2026-11-24).** The author accepted five points of a GPT
review: a room revision that never goes back; undo permissions judged by
outcome; no half-applied patch; an undo path for changes whose notice is
gone; and node identities that are never reused across app versions. The
last point is superseded by "Revised direction": official updates no longer
reach existing rooms.

**Restore and saved layouts (2026-11-25).** Undo alone is not enough. The
author is concerned that after she undoes the user's change, the user cannot
bring it back. The author asked for a simple form of version management, not
a full one. Exporting and sharing patches is not wanted; blueprints will
cover sharing later. The author kept three rules of design 0.1.1 without
objection:
- a pin in a list also stops insertions above the pinned item;
- the user's undo is not page-checked;
- a failed reload suspends the room with Retry.

**Revised direction (2026-11-25).** The author stated what version management
must do:
1. If the user likes a layout, they can save it and switch back at any time.
2. If they forgot to save, and she or the user changed things afterwards,
   they can still go back.
3. If they undo and then regret it, they can restore.
4. If after an undo something else is changed, the undone change can no
   longer be restored.

The author does not want to separate official rooms from her rooms:
- **An official room is a more authoritative blueprint.** It is only a
  starting point. Once changed, the page belongs to the user, and official
  updates are never forced on it.
- **She may change official rooms with code too**, once her scripts are on.

She changes a room in two ways:
- she builds a component from blocks or uses an existing one, and places,
  changes or deletes components on a page;
- she writes JavaScript so that components, the UI and data change
  dynamically.

**Layout and appearance never need code.** New computation or behaviour
does. The author found the earlier framing confusing, in which patches were
temporary and code would make them permanent, because the UI itself needs
no code.

The plan author listed five approaches:
- **A.** An operation log (the design up to 0.1.2).
- **B.** Snapshots.
- **C.** Git-like content-addressed snapshots.
- **D.** An undo/redo stack.
- **E.** CRDTs.

The author asked whether C suits sync, and chose **C**: linear,
content-addressed snapshots, with each version keeping the patch that
produced it, for merging and sync later.
---
## Part II — Plan Author Analysis and Proposed Design

This part is the plan author's (Claude's) analysis and proposal. Anything that
does not cite Part I has not been approved by the author. The design contract
is `docs/design_patch_log.md`; the choice and its alternatives are recorded
in ADR-0006.

### 1. The model

- **A room is the user's from the moment it is created.** Creating a room
  from an official room (or, later, any blueprint) copies the blueprint into
  the room's first version. App updates never change an existing room
  (Part I). An official update may later be offered as a blueprint; adopting
  it is an ordinary change.
- **A room's document** is its UI (page trees and art) and, later, its code
  (script) and data manifest. The user's records are never part of it, so
  they never roll back (building system §11, undo boundaries).
- **Every change makes a new version.** A version is a complete,
  content-addressed snapshot of the document: unchanged parts (art above
  all) are shared, not copied. The timeline of a room is linear and
  append-only.
- **Patches are how a change is expressed**, checked and transmitted. The
  version keeps the patch that produced it, which serves merging, provenance
  and later sync. Code changes are a second kind of change on the same
  timeline, when her scripts are on.

### 2. The author's four needs (Part I)

| Need | Mechanism |
|---|---|
| Save a layout, switch back any time | A saved layout names a version; restoring copies it into a new version |
| Go back after later changes | Every past state is a version; restoring any of them makes a new version |
| Undo, then regret | Redo, while nothing has changed since the undo |
| A new change after an undo ends redo | Redo is cleared by any new change |

Because history is never rewritten, every state ever shown still exists as a
version. Restoring an older version can therefore also bring back a state
that redo can no longer reach, at the cost of what changed since. That is
need 2, and need 4 limits only redo.

### 3. What this removes from design 0.1.x

Replay of an overlay, void patches, dependent voids, reinstating one patch,
rebase on app updates, retired official ids for the history's sake, and
read-only layouts while a rebase waits. Undo of an arbitrary older change is
not offered. A "revert" that applies the inverse of one change as a new
change can be added later.

### 4. Kept from earlier decisions

- Both may undo; her undo is checked like any change of hers. It is refused
  if the outcome touches a pin, and it needs consent if the checker calls it
  major (Part I).
- Revision numbers never go back. A change must name the version it was made
  against; a stale change goes back to its caller, who merges and checks
  again (design 0.1.1).
- A change is all or nothing; retries take effect once.
- She learns of the user's changes through her view; the user meets the
  history through notices, long-press and chat.
- The user changes only rooms they may arrange; her room is hers (building
  system §14).
- Lifetime retention.

### 5. Sync later

Content-addressed objects are exchanged by asking which hashes the other side
lacks. A new device receives every version exactly. Changes made on the
server against an older version are merged by applying their patch to the
newer version. Concurrent offline edits on two devices are merged the same
way, or resolved by rule or by asking. Names used in an encrypted backup
must be keyed hashes, so that the server cannot see that two users store
the same content. Version ids are global (hashes) from the start, so that
sync needs no renumbering.

### 6. Impact on other docs

- **Block world §4.10.** Patches are applied once, when a change is made, to
  the current version's tree. They are not replayed at every open. Official
  rooms are copied, not updated. The id rules stay useful; the
  retired-id list is no longer needed for history. To be agreed with the
  block world agent; the patch format is unchanged.
- **Building system.**
  - §11: undo boundaries; layout undo becomes the room history.
  - §14: undo, redo, restore and saved layouts.
  - §15: her view.
  - The "decorating diary" becomes the room history.
- **Engine §5.4.** Reloading an open room with a new package.
- **ADR-0003.** A row for the room history.
- **Data layer.** The new tables.

### 7. Not in scope

- Code changes and her own rooms with scripts: the timeline admits them,
  later.
- Data-schema patches (building system §11).
- Revert of an older single change.
- Sync, backup and the server copy (§5 keeps the format ready).
- Offering official updates as blueprints.
- Arrange mode UI, her action pipeline and the chat UI.

### 8. Sequence

1. The author approves this plan, ADR-0006 and design 0.2.0.
2. Tell the block world agent what changes in §4.10.
3. Implement the room history.
---
## Track

### Plan created
**Date:** 2026-11-24
**Author:** Claude
**Change:** The author scoped the data-and-history work to layer 2, the
history of changes to the home, renamed the decorating diary to the patch
log, and decided undo dependents, undo rights, her knowledge of removals and
app-update failures.
**Result:** This plan, for approval.
**Next:** The author decides retention and approves; then align the patch
operations with the block world agent.
---
### Review fixes
**Date:** 2026-11-24
**Author:** Claude
**Change:** A GPT review agreed with the direction and found five gaps. The
author accepted all five and decided retention:
- a per-room revision that only increases replaces "overlay position",
  checked inside the commit transaction;
- her undo is previewed and judged by its outcome against pins and the
  consent rule, so voided dependents count;
- a failed patch leaves no partial operations; an undo, its voids and the
  revision commit together, and a retried request does not undo twice;
- the user can undo a change whose notice is gone through an action
  attached in chat;
- official rooms keep stable, never-reused ids across app versions.

The patch log is kept for the life of the install; 1 MiB per year is a
metric to watch.
**Result:** Part I records the decisions; Part II §2, §3, §5 and §9 are
revised.
**Next:** The author approves the plan; then align the patch operations,
per-patch results and stable ids with the block world agent.
---
### Patch contract agreed
**Date:** 2026-11-24
**Author:** Claude
**Change:** The block world agent wrote the contract into
`design_block_world.md` 0.1.6 §4.10 (commit `b9e6521`, fast-forwarded onto
`main`):
- nine operations;
- relative places in flow containers (a missing anchor goes last);
- created ids of the form `u.<patch id>.<n>`;
- `applyOverlay` returns per-patch results, and a failed patch leaves no
  partial operations;
- official ids are never reused, and retired names fail with
  `missing-target`;
- pins live in the patch log.

Two points came from this plan's review:
- Patch ids are globally unique, made by whoever writes the patch, in a
  format the patch log defines; the log checks uniqueness on acceptance.
- Renaming "decorating diary" in the other docs belongs to this work.
**Result:** §2's "stable identity" and §9 step 2 are settled by §4.10.
**Next:** Write the patch log design.
---
### Design draft
**Date:** 2026-11-25
**Author:** Claude
**Change:** The design is its own doc rather than a data layer section: it
shares the database and the transaction helper but has its own concerns.
`docs/design_patch_log.md` 0.1.0 adds what this plan left open:
- table shapes;
- the patch id format;
- touched ids derived by comparing trees;
- a tree-level definition of touching a pin;
- merging stale requests by touched ids;
- retries;
- the patched package hash and reloading an open room through an upgrade
  load;
- provisional patch limits.

A void patch is never revived, so the overlay always replays cleanly.
**Result:** Design 0.1.0, In Review.
**Next:** Review, then the author's approval.
---
### Design review fixes, 0.1.1
**Date:** 2026-11-25
**Author:** Claude
**Change:** A GPT review of 0.1.0 found six issues, and the author accepted
the fixes:
- a consent retry was blocked by deduplication;
- merged patches were not page-checked;
- the layout key was used as the package hash;
- a failed rebase left two trees;
- update voids had no `system` actor;
- an open room's reload had no acceptance.

One fix differs from the review's proposal, by the author's choice: the
device does not merge stale patches at all. Her pipeline on the server
merges and checks again (building system §11), and arrange mode rebuilds the
user's gesture. The reload of an open room reuses the engine's atomic
recovery with a replacement package. That extends engine §5.4, which is
revised when the patch log is implemented.
**Result:** `docs/design_patch_log.md` 0.1.1, In Review.
**Next:** The author approves the design.
---
### Restore and saved layouts, 0.1.2
**Date:** 2026-11-25
**Author:** Claude
**Change:** The author asked for a simple form of version management (Part
I). A first idea was to compute the difference between two trees as a new
patch. It was dropped because restored nodes would get new ids, breaking
pins and provenance. Instead, a restore sets which patches are active and
replays them; status may return to `active` only through a restore. Restore
and saved layouts are the user's only, by the plan author's proposal.
**Result:** Design 0.1.2, In Review.
**Next:** The author approves the design.
---
### Rewrite: rooms as owned documents with linear snapshot history
**Date:** 2026-11-25
**Author:** Claude
**Change:** A GPT review of 0.1.2 found that reinstating one patch could
void the user's later changes, and that notices did not name which undo they
reversed. Discussing it, the author stated the four needs, decided that
official rooms are starting points never updated in place, and chose
content-addressed linear snapshots (C) over the operation log, after
checking that C suits sync (Part I, "Revised direction"). The plan is
retitled and Part II rewritten. The design is rewritten as 0.2.0, and the
choice is recorded in ADR-0006. The review's other points carry over:
- the size classification is passed in with the request;
- stale notices are refused by naming the expected version;
- disk failure during reload has two outcomes;
- the user edits only rooms they may arrange.
**Result:** Plan, ADR-0006 and design 0.2.0, for approval.
**Next:** The author approves; then the block world agent is told what
changes in §4.10.
---
### ADR-0006 accepted; design 0.2.1
**Date:** 2026-11-25
**Author:** Claude
**Change:** A GPT review supported C and found four gaps. The author
accepted ADR-0006 and the fixes:
- the room package carries an art table, so a redrawn art piece is shown;
- her pipeline sends a stale change back to her when the user changed the
  same thing meanwhile, even if every check passes;
- undo and redo name the previewed head as well as the expected version;
- snapshots record their document format and are read through adapters.

The handoff to the block world agent adds the art table.
**Result:** ADR-0006 Accepted; `docs/design_patch_log.md` 0.2.1, In Review.
**Next:** The block world agent agrees the §4.10 changes; then the author
approves the design.
---
### Block world agreement; design 0.2.2
**Date:** 2026-11-25
**Author:** Claude
**Change:** The block world agent accepted the §4.10 changes:
- it drops the retired-id list and allows any existing id as a target;
- patches are applied once;
- `applyOverlay` takes `pages` and `arts` and passes other fields through;
- an art piece's object hash is its `ArtRef`.

It pointed out two decisions the author made in its session the same day,
which the author confirmed here:
- the user may change her room but not pin in it;
- long-press reveals text in use mode and picks an item up in arrange mode,
  so provenance moves to selecting an item in arrange mode.

Building system §14 is revised when the room history is implemented.
**Result:** `docs/design_patch_log.md` 0.2.2, In Review.
**Next:** The author approves the design.
---
### Design approved, 0.2.3
**Date:** 2026-11-25
**Author:** Claude
**Change:** A GPT re-review recommended approval and two local fixes:
- drawing order on a canvas counts as a change;
- `pin` returns `not-allowed`.

The author approved the design. Implementation follows the usual split: GPT
implements and Claude reviews. Art storage, `ArtRef` and the art table in
the package are built now; only the visual check of a redrawn art piece
waits for the block renderer.
**Result:** `docs/design_patch_log.md` 0.2.3, Approved for implementation.
**Next:** GPT implements the storage core, opening rooms from history,
reloading open rooms and a development page; Claude reviews.
---
### Implementation reviewed; place among siblings relaxed
**Date:** 2026-11-25
**Author:** Claude
**Change:** GPT implemented design 0.2.3 on `codex/room-history` and Claude
reviewed it. The core follows the design, and all checks pass. Two fixes
were requested:
- `affectsHers` scanned the whole history twice per changed id;
- the release build silently emptied any import from `src/dev/`.

The review raised one design question. Under 0.2.3, a node's place in a
flow container is the ids of all siblings before it. Adding an item at the
top of a list therefore marks every later sibling as moved. As a result,
she cannot add anything above a pinned item, and the transition animation
would move the whole list. The author decided that adding or removing other
items does not move a node. A node moves only when its parent changes or
its order relative to siblings present in both versions changes. The same
rule applies to drawing order on a canvas.
**Result:** The decision is recorded here. GPT implements it with the two
fixes, and design §4.5 and §5.2 are updated at doc sync.
**Next:** Claude re-reviews, then the branch is committed and the docs are
synced.
---
### Storage built; docs synced, 0.3.0
**Date:** 2026-11-25
**Author:** Claude
**Change:** Two review rounds on `codex/room-history`:
- Round 1 implemented the relaxed place rule, a single-pass `affectsHers`
  and the release graph check.
- Round 2 fixed canvas history, which marked stationary items as moved. It
  also replaced the history scan with a derived `owners` table. A
  single-node edit at 3,000 versions in Chrome went from 21–31 ms to
  1.4–2.3 ms.

Checks run:
- Jest 294/294, docs tests 40/40;
- all 12 Chrome scenarios;
- the Android emulator for scenarios 7 and 9;
- Web and Android release exports.

The docs were synced in one pass:
- the room history design;
- engine §4.1 and the head reload;
- data layer migration 3;
- navigation (package source, release exclusion of `/dev`);
- the renderer's package hash;
- building system §11, §14 and §15, where "decorating diary" became the
  room history;
- ADR-0003.
**Result:** `docs/design_patch_log.md` 0.3.0, Partially built.
**Next:** Arrange mode, notices and her action pipeline call the history.
They arrive with the block world rebuild and the her-pipeline work. The
transition animation reads `changes`.
