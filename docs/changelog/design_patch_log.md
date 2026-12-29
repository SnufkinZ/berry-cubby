# Room History Changelog

Source: [design_patch_log.md](../design_patch_log.md)

## 0.4.0

- §5.9: the app's new shape of an official room, which the user puts on and takes off. What was added comes along; the rest is the new blueprint's. §4.4: `renew`, `origin`, `officialScripts`; kind `renew`. The database is unchanged.
- §6: invariant 9 says who may do it.

## 0.3.2

- §4.6: a canvas cell's place includes its `from`; overlap between a node
  counted from the page and one counted from the band is a range of band
  heights.

## 0.3.1

- Block rooms: the document and manifest keep `blocks`; the first install
  reads blueprint art from `artObjects` by hash and checks it; the package
  source reads art by hash for the engine host (`readArt`).

## 0.3.0

- Implemented storage, opening rooms from their history, reloading open rooms and a development page. Adding or removing other items no longer moves a node: place is compared only against siblings present in both versions. History records the fewest moved nodes, while a pin is touched by any change in its order or front/back relation with an existing item; a new item may cover a pinned one. Ambiguous swaps keep the other node for `changedSince`. A derived `owners` table keeps the cost of `affectsHers` independent of the history's length. Canonical JSON and the package source are specified; several heads behind one turn reload once.

## 0.2.3

- Approved for implementation. On a canvas, a node's place includes its drawing order among overlapping siblings, so a move that only brings an item to the front counts as a change. `pin` returns `not-allowed` in rooms that are not pinnable.

## 0.2.2

- Aligned with the block world agent and the author's decisions of 2026-11-25. Page trees are `TreeNode`; an art piece's object hash is its `ArtRef`, shared by storage, the package hash and the renderer. The user may change every room, her room included; pins are allowed everywhere except her room. Provenance and undo of an item move from long-press to selecting the item in arrange mode; long-press reveals text in use mode and picks an item up in arrange mode.

## 0.2.1

- Revised after review. The room package carries an art table of names and content hashes, so a version that only redraws art is shown. Her pipeline resubmits a stale change only if nothing it touches changed since her base; otherwise the change goes back to her, because the user's change wins. Undo and redo name both the previewed head and the expected version. Notices offer the restore fallback on `stale` and `nothing`. Manifests record their document format; newer apps read old snapshots through adapters without rewriting them. Three acceptance scenarios added.

## 0.2.0

- Rewritten after the author chose linear, content-addressed snapshots over the operation log (ADR-0006). A room is the user's from creation: its blueprint is copied into version 1, and app updates never change it. Every change, undo, redo and restore adds a version whose parts are stored once by hash and which keeps the patch that made it. Undo and redo are linear, and a new change ends redo. Any earlier version or saved layout can be restored. Replay, void patches, reinstating and rebase on app updates are removed. Carried over from review: the size classification is passed with the request, and stale notices name the version they expect. A failed commit and a failed reload are separate outcomes. The user changes only rooms they may edit.

## 0.1.2

- Added restore and saved layouts, at the author's request, so that whatever she undoes the user can bring back. A restore sets which patches are active (reinstating one undone patch, an earlier revision, or a saved layout) and replays them; patches keep their ids, and history stays append-only. Restore and saved layouts are the user's only in this version; sharing layouts is left to blueprints.

## 0.1.1

- Revised after review. `needs-consent` is no longer a final result: only completed work is deduplicated, and her undo commits only the outcome she previewed (`changed` otherwise). The log no longer merges stale patches; a patch must match the current revision, and the caller merges and runs the checks again, so two merged edits cannot produce an unchecked page. The patched package's hash covers the whole package, so a script-only update is an upgrade load. A rebase that cannot commit is shown from memory with the layout read only. App-update voids are recorded with actor `system`. Reloading an open room uses the engine's atomic recovery with the patched package, keeping the page list and queued input. Three acceptance scenarios added.

## 0.1.0

- First draft for review. Structural patches to bundled rooms are stored on the device in a patch log: patches, append-only events, a per-room revision that never goes back, and pins. The overlay is the active patches in order, and replaying it always succeeds. Undo and app updates replay the overlay and mark patches that no longer apply as void. Her patches and undos are judged by their outcome against pins and the consent rule. Retried requests take effect once. A room opens with its patched tree through an upgrade load. History and provenance feed her view, notices, long-press and chat undo. The log is kept for the life of the install.
