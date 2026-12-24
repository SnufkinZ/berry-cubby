# Renderer Changelog

Source: [design_renderer.md](../ui/design_renderer.md)

## 0.3.13

- §5.1: in the shell a block room's page is drawn by the world engine; the live page tells when its first picture is there. Every canvas of a room is a `TextureView`.
- §4.6: the engine's own rooms are its tests' (`app/src/world/__tests__/rooms/`).

## 0.3.12

- §4.6: `compile-rooms.mjs` also compiles `app/src/world/rooms/`.

## 0.3.11

- §5.1: a block page in the shell waits on the lit colour of its wall. Measured text sizes are remembered between visits.

## 0.3.10

- §4.3: block nodes may carry `light`, folded by expansion from a piece's `light` props and validated by shape and numeric fields.

## 0.3.9

- §4.3: on block pages `pages` carries each instance's `chrome`; block
  nodes may carry `cell.from` and a page `clear: 'chrome'`, validated as
  navigation §5.10 sets. §4.5: block pages are mounted edge to edge with
  `$chrome` insets and a status band, and restore their scroll on return.

## 0.3.8

- Block-room nodes carry `follow` (block world §4.9).

## 0.3.7

- A `tap` event carries a `TapValue` object (block world §5.5); the engine
  host validates every event value and drops anything else with
  `invalid_event`. `PageView` draws block rooms with `render/blocks/`.

## 0.3.6

- Block rooms (block world §4.9, §4.11): the protocol carries `blocks`,
  block-room node fields and an `art` message, resent in full with the
  first snapshot and every resync; `<template blocks>` compiles to an
  installable blueprint with its art.

## 0.3.5

- Compiled room packages carry an empty art table, and their hash uses canonical JSON.

## 0.3.4

- Clarify publication after a durable commit and immediate display of native input drafts. Storage protocol types are owned by the data layer.

## 0.3.3

- Document the scroll offset exchange between a base page and the shell, including restoration after layout.

## 0.3.2

- The shell mounts page instances on shared room sessions. Page views accept shell insets, headers, scroll activity and a scroll-to-top request when the selected dock entry is tapped again. Official and sample rooms use the same compiler.

## 0.3.1

- Share pure tree transitions with the engine host while keeping input drafts and subscriptions in the renderer. Room sessions forward Retry and the guest runs compiled room packages.

## 0.3.0

- Render all open instances from one room connection. Document instance-prefixed ids, per-instance roots, full page lists and shell-owned navigation requests.

## 0.2.0

- Implemented in `app/src/protocol/`, `app/src/template/`, `app/src/logic/` and `app/src/render/`, with sample rooms in `app/src/dev/rooms/`; status Current.
- Snapshots carry `acks` (latest handled input sequence per field), so a resync cannot leave a stale draft.
- The interim logic layer treats each message as all or nothing: a failing handler or watcher rolls back `useState` values and sends no changed nodes.
- `RoomView` reopens a room only when its id changes, and gains `scroll`.
- Settled details: canvas cells span the canvas's own width; `v-if` beside `v-for` is checked per item; template calls name only script functions and helpers; ids default to `n1`, `n2`, …; `@babel/parser` 7 at build time.

## 0.1.0

- First draft for review: protocol v0 (render description, ordered messages, value segments, `resync` recovery), component vocabulary with prop kinds, layout containers, content column and 48-column square-cell canvas (changes building system §5), canvas text that wraps and grows per the visual system, control boxes of at least 44×44, failure containment, input kept until acknowledged, and an interim logic layer for bundled rooms with its own scheduling over `@vue/reactivity`.
