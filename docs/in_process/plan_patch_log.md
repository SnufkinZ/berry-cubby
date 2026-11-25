# Patch Log: Storing and Undoing Changes to the Home

**Type:** New Feat
**Status:** Discussion note
**Priority:** High
**Date:** 2026-11-24
**Owner:** fullstack
**Related work:** `docs/ui/design_block_world.md` §4.10, `docs/design_building_system.md` §11, §14, §15, Appendix C, `docs/design_data_layer.md`, `docs/decisions/ADR-0003-storage-follows-ownership.md`, `docs/PRINCIPLES.md` §2.2, §2.5, `docs/in_process/plan_block_world.md`
---
## Part I — Requester Intent and Use Cases

Source: the author, in conversation on 2026-11-24, after the block world work
was split (plan_block_world, Track "Design approved; work split").

**The split.** The block world agent owns a pure function: a bundled room tree
plus an ordered list of structural patches gives the room the user sees. It
computes and stores nothing. This plan owns everything else about those
patches: where they are stored, their order, the record of who changed what,
and how undo finds what to remove. The shared contract is the structural patch
format (building system §11, Appendix C) and block world §4.10. The block world
agent asked that the patch format change only after checking with them, and
that this work take into account PRINCIPLES §2.5 and three questions: how long
history is kept, whether she can see what the user deleted, and where her
memory is stored.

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
rejected the name: she does not write it; it is a mechanical log. In theory
the user should not touch this layer either. The author accepted the name
**patch log**, and that the user learns about her changes in three ways
instead of browsing the log:
1. a short system notice when she changes something, with an undo button;
2. long-pressing an item shows that she placed it, with her reason, and
   offers undo;
3. asking her in chat; she answers in her own words.

**Decisions (2026-11-24).**
- **Undoing a change that later changes depend on:** undo only that change.
  Later changes that depend on it become void and are marked so in the log.
  No confirmation step.
- **Who may undo what:** both may undo each other's changes. She cannot undo
  anything that touches an item the user pinned. Her undo of the user's
  change counts as an ordinary change of hers: it is checked, a major one
  needs the user's consent, and it is logged. "The user's change wins" still
  governs simultaneous edits (building system §11).
- **She knows when the user removes or undoes what she placed.** This covers
  the home's layout only, not the user's records or chat.
- **App updates:** when a new bundled room no longer accepts one of her
  earlier changes (for example its target was removed), that change is
  skipped, marked as void in the log, and she is told. Her other changes
  still apply.

**Why structural patches at all** (confirmed in conversation): they are
needed even without the App Store question. The user's own arrange-mode edits
are structural patches; small edits do not justify code changes; conflicts
can be merged per component; undo can remove one change; and her changes
survive official updates to bundled rooms.

**Retention (decided 2026-11-24).** The patch log is kept for the life of
the install.

**Review decisions (2026-11-24).** The author accepted all five points of a
GPT review of this plan (Track, "Review fixes"): a room revision that never
goes back, undo permissions judged by outcome, no half-applied patch, an undo
path for changes whose notice is gone, and node identities that are never
reused across app versions.
---
## Part II — Plan Author Analysis and Proposed Design

This part is the plan author's (Claude's) analysis and proposal. Anything that
does not cite Part I has not been approved by the author.

### 1. Current state

- The data layer has `records`, `room_state` and `change_log`. `change_log`
  records the user's writes to records; its actor is always `user`, and it is
  trimmed above 4 MiB. It is not the patch log and keeps its name.
- Block world §4.10 says accepted patches are stored per room as an ordered
  overlay and applied before the first snapshot, and that undo removes or
  reverts the entries the diary names. Nothing of this exists in code.
- **Gap at the seam:** Appendix C shows only a source patch. The operations of
  a structural patch (add art, set a skin, move a node and so on) are listed
  in §11 and §4.10 but have no concrete shape. They must be agreed with the
  block world agent before either side builds on them.

### 2. Concepts

- **Patch log.** Per device, append-only. Every structural patch ever
  accepted, plus every undo, void and failure, as entries. It is the history.
- **Overlay.** For one bundled room: the ordered list of log entries that are
  currently in effect. It is derived from the log; it is the current state.
- **Patch entry.** `id`, `room`, `base` (the room revision it was made
  against), `actor` (`user` or `her`), `time`, `reason`, `size`,
  `importance` (building system §11), the operations, and a status:
  `active`, `undone`, `void`.
- **Room revision.** Per room, a counter that only increases. Accepting a
  patch, an undo, and voids from an app update each advance it. It is the
  "base version" that §11's conflict rule compares. The overlay's length or
  position is never used for this: after an undo and a new patch the overlay
  can have the same length while the room differs. The data layer's
  `room_state.revision` already works this way.
- **Stable identity.** Every addressable node and art piece in an official
  room keeps its id across app versions, and an id is never reused for a
  different object. Otherwise a patch could apply to the wrong object after
  an update without failing. The room compiler checks this against the
  previous bundled version.

### 3. Proposed behaviour

**Accepting a patch.**
1. A patch arrives: from arrange mode (actor `user`), or from her through the
   server (actor `her`, later).
2. The device checks what only it knows: the targets exist, no pinned item is
   touched by her, and the base revision is current or can be merged (§11).
3. Inside one SQLite transaction the device checks the expected revision,
   appends the patch, and advances the revision. A stale revision fails the
   transaction and goes back through §11's conflict rule.
4. An open room is rebuilt with the new tree, keeping its persisted state.

**Undo is replay.** Undo marks the entry `undone` and adds an undo entry
(actor, time). The overlay is then replayed on the bundled tree. Any later
entry that no longer applies (its target was created by the undone change)
becomes `void`. App updates use the same path: replay on the new bundled tree
and mark failures `void`, then tell her. One mechanism covers both decisions
in Part I.

**A patch applies whole or not at all.** If any operation in a patch fails,
none of its operations take effect: a patch that adds art and then binds it
to a node the new version removed leaves no stray art behind. The next patch
continues from the tree after the last patch that succeeded. This is building
system §11's "all or nothing", applied per patch during replay.

**One undo, one commit.** The undo entry, every `void` it causes, and the new
revision are committed in one transaction. Each undo request carries its own
id; retrying the same request does not undo twice. After the app is closed
and reopened, the log and the screen agree.

**Undo permissions are judged by outcome.** Before committing her undo, the
device replays it as a preview and compares the room before and after. The
undo is refused if the difference touches anything the user pinned, and it
needs the user's consent if the difference is a major change (building
system §14). Example: she created a shelf, then put a clock on it, then the
user pinned the clock; undoing the shelf would void the clock's patch and
remove a pinned item, so it is refused, although the shelf patch never
names the clock. The same check covers a sticky note she added and the user
then edited. The user's own undos follow Part I: voids are applied without
confirmation.

This needs two things from the pure function, to be agreed with the block
world agent:
- it reports success or failure **per patch**, deterministically, instead of
  failing the whole list;
- a failed patch leaves no partial operations.

**Her knowledge of the user's changes.** Her view (building system §15) gains
a short "recent changes" section derived from the log: who changed what, and
when. It includes the user removing or undoing what she placed (Part I).
Per node, her view can show which entry created or last changed it, so she
can see what her work is made of and where it came from (PRINCIPLES §2.5).

**What the user sees.** Notices with undo, and long-press provenance (Part I).
Both read the log; neither displays it.

**Undoing a change whose notice is gone.** A notice disappears, and a removed
shelf cannot be long-pressed. When the user asks about it in chat, she tells
the story in her words and the platform attaches an undo action that names
the specific patch id. Pressing it is recorded as the user's undo. This keeps
the decision that the user never browses the log. It is a contract now; the
chat interface implements it later. Acceptance: undo the change that removed
a shelf last week while keeping yesterday's move of a lamp.

**Undo scope.** Building system §14 currently allows undoing only the most
recent change. Part I needs undo of any single change, so §14 is revised.

### 4. Where it lives

On the device, in the same SQLite store as the data layer, in new tables.
Reasons: the room layout is the user's home and must work offline and with
her scripts off; pins are the user's and are enforced at the moment of
acceptance. ADR-0003 gains a row for the patch log.

A server copy that feeds her memory ("what I did at home and how the user
reacted") belongs to layer 4 and the chat design, and is not built now. The
log keeps enough fields that it can be sent later without changing its shape.

### 5. Retention (decided, Part I)

The patch log is kept for the life of the install; undo of any change and
provenance depend on it. Opening a room may use a cached current tree, which
can be rebuilt from the log at any time.

About 1 MiB per year is a metric to watch, not a limit. Measure it with real
art patches: one 4 KiB art edit a day is already about 1.43 MiB a year
before SQLite indexes. The size of the full history is measured separately
from the cache.

### 6. Sandbox test (PRINCIPLES §2.2)

Platform work: storage outside her sandbox, and promises her code cannot be
trusted to keep (pins, undo, the record of who changed what). What she does
with the history (noticing, explaining, remembering) is hers.

### 7. Not in scope

- Source patches and her own rooms (scripts on): their versions live in room
  packages, later.
- Data-schema patches (building system §11).
- Server storage, sync, and how her memory uses the log (layer 4).
- Redo.
- Arrange mode UI and her action pipeline; this plan provides the store they
  will use.

### 8. Doc changes when this lands

Written once, at the end (document_maintenance):
- rename "decorating diary" to "patch log" in SPEC, building system, block
  world, the roadmap, the visual system and the navigation doc, and remove
  the user-facing diary wording;
- building system §14: undo any single change; "viewable afterwards" becomes
  notices, long-press and asking her; §15 her view gains recent changes and
  provenance;
- block world §4.10: undo by replay, per-patch results;
- data layer: the new tables;
- ADR-0003: a patch log row.

### 9. Sequence

1. The author approves this plan.
2. Agree with the block world agent:
   - the structural patch operations;
   - per-patch results, with no partial operations from a failed patch;
   - stable, never-reused ids in official rooms, checked by the compiler.
3. Write the design (likely a section of `design_data_layer.md` or its own
   doc), then implement: tables, accept, undo by replay, void on update, the
   her-view summary.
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
