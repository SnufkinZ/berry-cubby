# Isolated Engine Changelog

Source: [design_isolated_engine.md](../design_isolated_engine.md)

## 0.1.12

- §5.4: where her scripts are off, the script of a new shape the app gave a room runs like the first one.

## 0.1.11

- §4.3: a trial expansion says which types of records it read (`reads`). A preparation is stopped only by changes its room may read. `idle` and `concerns` tell when open rooms are through with a change and whether one concerns them.

## 0.1.10

- §4.3: `prepare`, a trial expansion that runs turn by turn and can be stopped. §5.1: it uses a lower lane of the queue.

## 0.1.9

- §3: what expansion adds to a node, such as a block piece's `light`, reaches the renderer from the guest bundle, which is rebuilt when evaluation or expansion changes.

## 0.1.8

- §5.2: `pages` is always answered with a patch; each block page instance's
  `chrome` is its `$chrome`, and a change re-evaluates only what reads it.

## 0.1.7

- Turns carry `sky` for block rooms whose open pages bind `$sky`; a `sky`
  turn delivers a new minute.

## 0.1.6

- Block rooms: packages carry `blocks` (part of the hash) and art hashes
  only; a `RoomBlueprint` adds `artObjects` for the first install. The
  host reads art from the room history (`readArt`), checks it before
  commit, and publishes an `art` message before the render message, with
  all named art on first snapshots, resyncs and recovery.

## 0.1.5

- Room packages carry an art table and hash canonical JSON. A package source resolves bundled packages to the room's head. Atomic recovery can load a replacement package: a committed head reloads an open room at the next turn boundary, keeping its pages, input acknowledgements and queued edits.

## 0.1.4

- The host commits durable room state and buffered writes before publishing effects. Query results enter through data turns. Close and restart restore the durable checkpoint with fresh input acknowledgements. Package upgrades preserve state names.

## 0.1.3

- Record Android emulator and Chrome acceptance. The iOS adapter still needs a build and acceptance run. Final budgets await physical-device measurements.

## 0.1.2

- Specify shared protocol tree validation, same-connection Retry and the test-only parity reference. Document UTC calendar getters and the local-date requirement for the future time socket.

## 0.1.1

- Define failed-input settlement, atomic recovery through the first valid snapshot, and Retry on a suspended connection. Explicit close releases its volatile checkpoint.
- Give render/navigation output and checkpoint JSON independent UTF-8 budgets. Separate logical replay from checkpoint restoration and recoverable core loss from host process termination.
- Add acceptance cases for these contracts and the physical-device measurements needed to finalize provisional limits.

## 0.1.0

- First draft for review: every room runs in the engine (official rooms included, the interim layer retires); room packages from a bundled source and an external source behind the ADR-0001 switch; one QuickJS runtime per open room on one engine thread (a Worker on the web); turns that are all or nothing, including `navigate` requests; checkpoints after each successful turn, generations, rebuild with `pages` replay, suspension after repeated failure; provisional limits; one engine version, guest bundle and limits shared by phone, web and server; deterministic `now` and random seed.
