# On-Device Data Layer Changelog

Source: [design_data_layer.md](../design_data_layer.md)

## 0.2.4

- §5.12: the record of the app's runs does not travel in the archive.

## 0.2.3

- §5.12: the archive carries the user's own stickers.

## 0.2.2

- §5.12: the archive carries the chat's pictures and her stickers. Many pictures make it large.

## 0.2.1

- §5.12: debug mode's switch and reworded prompts do not travel in the archive. A file made by 0.2.0 that carries the switch still restores, without it.

## 0.2.0

- §5.12: the archive. The user saves everything the app keeps, without API keys, to one file and restores it, on this device or another; a restore can be taken back.

## 0.1.4

- The web store isolates with `require-corp`, since Safari does not isolate with `credentialless`. On opening, it keeps 16 MB of free pages in the file before any synchronous call, because a synchronous write that grows the file stalls in Safari. Web backups copy the database without that room.

## 0.1.3

- Migration 3 adds the room history's tables on the store's connection, with `read` and `write` helpers. History limits join the shared limits.

## 0.1.2

- The author approved 0.1.1 and two amendments: only a room's own query changes count toward the eight-turn limit, and `db.update` clears optional fields with `null`. Implemented the SQLite store, persisted checkpoints, shared data contracts, declared subscriptions and buffered writes. The web worker patch checks the reviewed dependency version on install.

## 0.1.1

- Revised after review: only turns handling user input may write, so recovery, replay and refresh never write twice; a turn's writes are validated and applied in script order in one transaction, so later writes can refer to earlier ones; new or changed subscriptions are run without waiting for a write, and stale results are dropped; query results carry `total` with a stable order, and more matches than `limit` are not an error; a limit on data turns in a row; the change log stores only changed fields and is capped; "never lost" split into the on-device and restore promises; acceptance adds 501 tasks, a forced rebuild and an Android backup restore.

## 0.1.0

- First draft for review: one SQLite store on the device for the user's data (ADR-0003); built-in types only (task, note, goal, event); persisted `useState` with its own size cap; declarative subscriptions and buffered writes, so rooms never touch storage; one transaction per turn for room state, writes and change log, committed before anything is shown; manifests checked on every subscription and write; soft removal; additive migrations; OS backup; the sandbox test applied to every capability.
