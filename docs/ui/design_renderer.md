# Renderer (Render Layer, Layout Containers and the Interim Logic Layer)

> **Scope:** How the phone draws a room: the message protocol between the logic layer and the render layer (version 0), the render description, the component vocabulary and its validation, the layout containers and the canvas grid, the content column, failure containment, and an interim logic layer that runs bundled official blueprints until the isolated engine exists.
> **Version:** 0.3.0
> **Status:** Current
> **Prerequisite:** [design_building_system.md](../design_building_system.md) §4, §5, §6, §9, §14, §15, §16, Appendix B; [design_visual_system.md](design_visual_system.md); [design_i18n.md](design_i18n.md)
> **Location:** `docs/ui/design_renderer.md`
> **Code:** `app/src/protocol/**`, `app/src/render/**`, `app/src/logic/**`, `app/src/template/**`, `app/scripts/compile-rooms.mjs`, `app/src/dev/rooms/**`, `app/src/dev/RoomsDemo.tsx`, `app/src/dev/brokenRoom.ts`

## 0. Design Intent

She describes rooms; she never ships code that touches the screen. The render
layer is an **interpreter**: it reads a description that the logic layer has
already computed and maps every node to a component we wrote and reviewed. It
evaluates none of her code, so no description, however strange, can make the
app do anything our components cannot do.

The isolated engine that will run her scripts is not built or validated yet.
This doc therefore fixes a **version 0** protocol, builds the renderer against
it, and supplies an interim logic layer for our own bundled blueprints. The
protocol is expected to change with the engine's validation; the renderer
reaches it through one adapter so that such changes stay in one place. Nothing
here promises the renderer will need no change.

## 1. Overview

```
 bundled room source (.room)                          phone
 ───────────────────────────                          ─────
 template + script                 ┌──────────── logic layer ────────────┐
   │ app/scripts/compile-rooms.mjs │ interim: runs bundled rooms only    │
   ▼ (build time)                  │ later:   isolated engine (§8)       │
 component tree (JSON)  ─────────▶ │ evaluates expressions, v-if, v-for, │
 + parsed expressions              │ v-model, blueprint instances         │
 + setup module                    └──────┬───────────────────▲──────────┘
                                          │ snapshot / patch  │ event / input
                                          ▼  (protocol v0)    │
                                   ┌──────────── render layer ────────────┐
                                   │ adapter → node store → components    │
                                   │ vocabulary check, layout, formatting │
                                   └──────────────────────────────────────┘
```

- **Component tree:** the stored form of a room (building system §4,
  Appendix B), with expressions still unevaluated.
- **Render description:** what the logic layer sends: a flat set of nodes
  whose values are already computed. Conditions and loops are resolved;
  blueprint instances are expanded into base components.
- **Render layer:** keeps the nodes by id, draws each with its registered
  component, formats values in the current language and region, and reports
  taps and typed text back.

## 2. Goals and Non-Goals

**Goals**
- Any valid render description draws correctly in every supported language,
  direction and text size.
- One changed value re-renders only the nodes that show it.
- Typing stays immediate however slowly the logic layer answers.
- List items keep their identity (focus, typed text, motion) when the list
  reorders.
- A canvas's grid keeps the same proportions and cell count on every screen
  width, so her coordinates mean the same everywhere.
- Text is never clipped by the layout; the visual system's text rules hold on
  every container, including the canvas.
- A bad node degrades locally to a placeholder and is reported; the room keeps
  working.
- Our official rooms run before the isolated engine exists, through the same
  protocol.

**Non-Goals (this version)**
- The isolated engine, resource limits and running her scripts (technical
  prototype, plan_roadmap).
- The server checker. This doc defines what the renderer itself validates;
  the checker's rules stay in the building system and visual system docs.
- Sockets (`db`, `time`, `notify`, `me`, …), persisted state, durable events.
- Navigation: `page`, `tabs`, `sheet`, the dock, cross-room jumps.
- Arrange mode (dragging, pinning), her view (overview map, rendered numbers).
- Components not yet built: `image`, `shape`, `sticker`, `icon`, `picker`,
  `chart`.
- Wide-screen layouts that change structure (§8).

## 3. Boundary and Ownership

| Item | Owner |
|---|---|
| Protocol v0: render description, messages, value segments | `app/src/protocol/` (types only; both layers depend on it, neither on the other) |
| Adapter from protocol messages to the node store | `app/src/render/adapter.ts` (the one place protocol changes land) |
| Node store, per-node subscription, ordered patch application, input acknowledgement | `app/src/render/store.ts` |
| Room context and per-node hooks | `app/src/render/context.ts` |
| Formatting value segments in the current language and region | `app/src/render/segments.ts` |
| Component vocabulary: types, prop specs, event names (plain TypeScript, importable at build time) | `app/src/render/vocabulary.ts` |
| Vocabulary → component mapping, placeholder, error containment | `app/src/render/registry.tsx` |
| `RoomView`: mounts a room, connects it to a logic layer | `app/src/render/RoomView.tsx` |
| Flow containers | `app/src/render/registry.tsx` |
| The content column and room background; canvas geometry | `app/src/render/layout/RoomFrame.tsx`; `app/src/render/layout/Canvas.tsx` |
| Template parsing: `.room` source → component tree; expression parsing to a restricted AST | `app/src/template/` (build time now; reused by the checker later) |
| Interim logic layer: reactivity, expression evaluation, tree expansion, patch production | `app/src/logic/` |
| Compiling bundled rooms | `app/scripts/compile-rooms.mjs` (`npm run rooms`; `--check` for tests) |
| Development sample rooms and the gallery's Rooms tab | `app/src/dev/rooms/*.room` (generated modules in `generated/`, never edited by hand); `app/src/dev/RoomsDemo.tsx`; `app/src/dev/brokenRoom.ts` (a hand-written broken description) |
| Base components, tokens, text roles, motion | Visual system ([design_visual_system.md](design_visual_system.md)); this module only uses them |
| Current language, direction, formatting functions | i18n ([design_i18n.md](design_i18n.md)); this module only uses them |

## 4. Interfaces and Data Shapes

### 4.1 Stored component tree

The stored form follows building system Appendix B. This version settles the
node fields:

```ts
interface TreeNode {
  type: string                    // a vocabulary type (§4.4)
  id: string                      // stable, unique in the room
  props?: Record<string, Json>    // static values
  bind?: Record<string, Expr>     // :prop="expr"
  on?: Record<string, Handler>    // @event="fn(args)"
  model?: Expr                    // v-model target (a state name or property path); <input> only
  text?: (string | { e: Expr })[] // literal text and {{ expr }} interpolations
  if?: Expr; elseIf?: Expr; else?: true
  for?: { each: string; index?: string; in: Expr; key: Expr }
  cell?: { x: number; y: number; w: number; h: number }   // child of a canvas
  children?: TreeNode[]
}
```

- **Expressions** are the building system §4 subset, stored as a parsed
  syntax tree (`Expr`, `app/src/template/ast.ts`): literals, names, property
  access, arithmetic, comparison, logical operators, the conditional
  operator, array and object literals, template strings, and calls. A call
  names a script function or a provided helper (`t`, `fmt.date`); methods of
  values are not callable (`name.trim()` is written as a script function). No
  assignment, no statements, no function literals, no spread. The names
  `__proto__`, `constructor` and `prototype` can never be read.
- **Ids:** an `id` attribute in the source, otherwise `n1`, `n2`, … in document
  order.
- **Handlers** are a call to a script function, or the name of one. A bare
  name is called with the event's value; inside a call, `$event` is that
  value. Arguments are expressions.
- `v-for` requires `:key`; the key becomes part of each repeated node's id. A
  `v-if` on the same element is checked per item, after the list is expanded,
  so it may use the loop variable.
- Text inside official blueprints comes from `t('blueprint.…')`
  ([design_i18n.md](design_i18n.md) invariant 1).

### 4.2 Render description (protocol v0)

```ts
type NodeId = string

interface RenderNode {
  id: NodeId
  type: string
  props: Record<string, PropValue>        // computed values, by prop name
  text?: Segment[]                        // label or text content
  events?: string[]                       // event names that have a handler
  cell?: { x: number; y: number; w: number; h: number }
  children?: NodeId[]                     // in order; later siblings draw on top
}

type PropValue = string | number | boolean | null | Segment[]

/** Values are formatted by the render layer, in the current language and region. */
type Segment =
  | string
  | { kind: 'number'; value: number }
  | { kind: 'date'; value: string; style: 'day' | 'weekday-day' | 'time' }   // ISO 8601
  | { kind: 't'; key: string; vars?: Record<string, Segment> }               // translation
  | { kind: 'list'; items: Segment[][] }
```

**Node ids** are stable for the same logical node across patches:
- a tree node's id as stored;
- a repeated node: `<id>#<key>` (with nested loops, keys are chained);
- a node inside a blueprint instance: `<instance id>/<id>`.

Money joins `Segment` when the platform `Money` type exists (§8).

### 4.3 Messages

```ts
/** logic → render */
type LogicMessage =
  | { type: 'snapshot'; protocol: 0; rev: number; roots: Record<string, NodeId>; nodes: RenderNode[];
      acks?: Record<NodeId, number> }    // latest handled input seq per field
  | { type: 'patch'; rev: number; upsert: RenderNode[]; remove: NodeId[];
      roots?: Record<string, NodeId>; acks?: Record<NodeId, number> }
  | { type: 'problem'; problem: Problem }
  | NavigateRequest                     // shell decides whether to act (navigation §4.4)

/** render → logic: only node ids, event names and data the user entered */
type RenderMessage =
  | { type: 'pages'; open: PageInstance[] }
  | { type: 'event'; node: NodeId; event: string; value?: string | number | boolean }
  | { type: 'input'; node: NodeId; value: string; seq: number }
  | { type: 'resync' }                    // asks for a fresh snapshot; carries no data

interface LogicConnection {
  send(msg: RenderMessage): void
  subscribe(listener: (msg: LogicMessage) => void): () => void
  close(): void
}

interface LogicLayer {
  open(room: RoomRef, props?: Record<string, Json>): LogicConnection
}

interface Problem { node?: NodeId; code: string; detail: string }
```

- The shell supplies the full list of open page instances and params with
  `pages`. The first list determines the first snapshot, including a direct
  entry to a non-root page. Later lists update the tree in one patch. Each
  node id includes its page instance prefix. The shell owns navigation
  decisions and sends a new list when the stack changes (navigation §4.4).
- Delivery is **asynchronous** in both directions, including in the interim
  layer, so no code may rely on an answer arriving in the same tick.
- Delivery is **ordered** in both directions: the logic layer handles render
  messages in the order they were sent, and the renderer applies logic
  messages in the order they were sent.
- A snapshot sets the current `rev`; each patch carries the next `rev`. A
  patch with any other `rev` is a protocol error (§7).
- **Recovery:** on a protocol error the renderer discards the patch, keeps the
  last good screen, and sends `resync`. The logic layer answers with a
  snapshot of its current state; patches sent before that snapshot are
  ignored by the renderer. The snapshot's `acks` carry the latest input
  sequence the logic layer has handled for each field, so input acknowledged
  by a discarded patch is not left pending; input still unacknowledged
  (§5.2) survives a resync.

### 4.4 Vocabulary

`vocabulary.ts` declares each component type: its props, each prop's kind,
its default, and its events. Prop kinds:

| Kind | Values | Example props |
|---|---|---|
| `token` | One name from a token group of the visual system | `color` (tint), `padding`, `gap`, `radius` |
| `enum` | One of a fixed list that is not a token group | `tone`, `kind`, `role`, `align` |
| `text` | `Segment[]` or a string | `label`, `placeholder`, `error` |
| `number` | A finite number, optionally within a range | `value`, `max` on `progress` |
| `boolean` | `true` / `false` | `checked`, `on`, `disabled` |

Placement on a canvas uses `cell`, not props. The vocabulary of this version:

| Type | Events | Notes |
|---|---|---|
| `card`, `text`, `button`, `input`, `checkbox`, `switch`, `progress`, `bubble`, `me` | `button`: `click`; `card`: `click`; `checkbox`, `switch`: `change`; `input`: `input`, `submit` | Props as in visual system §4.3, with callbacks replaced by events; `input` takes `value` (or `v-model`); `bubble` holds text or child nodes; a `card` with `click` is a button and counts as a control (§5.3) |
| `stack` | — | Vertical flow; `gap`, `padding`, `align` (`start`, `center`, `end`, `stretch`) |
| `row` | — | Horizontal flow along the reading direction; wraps when its children do not fit; `gap`, `align` |
| `list` | — | Vertical flow announced as a list; children usually come from `v-for` |
| `scroll` | — | Horizontal scrolling row (the page itself scrolls vertically) |
| `canvas` | — | Grid placement (§5.3); optional `rows` |

### 4.5 Mounting a room

```ts
function RoomView(props: {
  room: RoomRef
  kind: 'her' | 'service' | 'app'
  logic: LogicLayer
  onProblem?: (p: Problem) => void
  scroll?: boolean   // the page scrolls vertically (default); off when embedded in a scrolling screen
}): JSX.Element
```

### 4.6 Bundled room source

Official blueprints and development rooms are single files (`*.room`) with a
`<template>` and a `<script setup>`, as in building system §4.
`compile-rooms.mjs` turns each into a generated TypeScript module holding the
component tree, the parsed expressions, and the script wrapped as a `setup`
function that receives the provided APIs and returns the script's top-level
names. Generated modules live in a `generated/` folder beside their sources,
are committed, and are written by `npm run rooms`; a `--check` mode and a test
keep them equal to their sources. Scripts cannot import or export.

Build-time libraries: `@vue/compiler-sfc` splits the file and parses the
template; `@babel/parser` (version 7, which loads as CommonJS in tests)
parses expressions and the script, and an expression
is accepted only if every syntax node in it belongs to the subset (§4.1).
Unknown tags, unknown props or events, invalid static values, missing
required props, unknown names, a `v-for` without `:key`, a misplaced
`v-else`, text beside child components, and canvas children without a cell
box that fits in 48 columns fail the build. The app itself contains no template or expression
parser.

## 5. Runtime / Lifecycle Semantics

### 5.1 Rendering and updates

- A shell-owned room session can serve several page views. A standalone
  `RoomView` opens a connection on mount and closes it on unmount; it reopens
  only when the room's id changes, so re-rendering a parent never resets a
  room. Until the snapshot arrives it shows the room's background only.
- The adapter turns messages into store operations. A patch is applied as one
  unit: no frame shows half of a patch.
- Each node component subscribes to its own id. A patch re-renders exactly the
  nodes it upserts, plus parents whose child lists changed.
- React keys are node ids, so a repeated node keeps its component instance,
  focus and typed text when its list reorders.
- Segments are formatted at render time with the i18n module. A language or
  region change re-renders text immediately, without a round trip to the
  logic layer.

### 5.2 Input

- Each change to an `input` is shown at once from local text and sent as
  `input` with an increasing `seq`.
- The logic layer acknowledges with `acks[node] = seq` in the patch that
  reflects it.
- While any sent `seq` for a field is unacknowledged, the field shows its
  local text, focused or not. A value from the logic layer never overwrites
  unacknowledged text.
- Once the latest sent `seq` is acknowledged, the field shows the logic
  layer's value, which may differ (for example, trimmed, or cleared by a
  handler). Because delivery is ordered, typing "milk" and then tapping "Add"
  is handled as input then tap, and the field adopts the cleared value.

### 5.3 Layout

**Content column.** A room is laid out in a column of width
`min(window width, 480)`, centered. Outside the column, the room's background
fills the window (her room: `herRoom.bg`; other rooms: `surface-page`).
The narrowest supported column is 320; rules that depend on width are checked
at 320.

**The page** scrolls vertically. The root node is laid out inside it.

**Flow containers** size to their content. Spacing uses `space` tokens only.
`row` and alignment follow the reading direction (start/end).

**Canvas.**
- 48 columns span the canvas's own width; a canvas at the root spans the
  content column. Cells are square: `cell = width / 48` (≈ 6.7 at 320, ≈ 8.1
  at 390, 10 at 480).
- A child occupies `x, y, w, h` cells. `x` counts from the start edge, so a
  canvas mirrors in right-to-left languages, like every other layout.
- `w` is fixed; `h` is a **minimum** (visual system §4.2). Text does not scale
  with the canvas: it follows the text roles and the system text size, wraps
  within `w`, and the child grows downward when it needs more height. Text is
  cut only where it declares `maxLines`, under the visual system's rules
  (amounts never). A grown child does not move other children; overlap it
  causes is the checker's to catch (it renders every room at `fontScaleMax`
  and in the pseudo-locale, visual system §7).
- The canvas is tall enough for `rows` cells (if given) and for the rendered
  bottom of its lowest child, whichever is larger.
- Children draw in tree order; later ones are on top.
- **Controls get their room from the layout.** The checker requires every
  control's cell box to be at least 44×44 at the narrowest column (320, so at
  least 7 cells in each direction). If a control's box is still smaller at
  run time, the renderer enlarges the box itself to 44×44, growing toward the
  end and bottom, and reports a `problem`. Touch areas are never extended
  beyond the box.

**Change to the building system.** Square cells replace "rows of a fixed 8pt"
in [design_building_system.md](../design_building_system.md) §5, by the
author's decision: a canvas keeps the same proportions and cell count on
every width, so her coordinates mean the same thing everywhere. Cell heights
in points vary with the column (≈ 6.7–10), which the growing `h` absorbs.
Whether 48 columns and square cells are right is validated with the canvas
sample (§7) and settles the open question in plan_roadmap.

### 5.4 Room kind

`kind` selects room-kind behavior the renderer can enforce while drawing:
`decorative` text is honored only in her room, and her palette and night
colors resolve only there. All other room-kind rules (snap, rotation,
overlap, quotas) are the checker's.

### 5.5 Interim logic layer

- Runs only rooms compiled into the app. It has no API that accepts source
  text, a tree from the network, or a module path at runtime.
- It reuses the primitives of `@vue/reactivity` (`ref`, `computed`, `effect`)
  but not the Vue runtime, so scheduling is defined here, not inherited from
  Vue. The script API it provides: `useState` (in memory, per room instance
  and name), `computed`, `watch`. `defineProps` is a compiler macro, handled
  by `compile-rooms.mjs`, which passes props to `setup`. Provided helpers: `t`
  (returns a translation segment) and `fmt.date` (returns a date segment).
  Numbers interpolated into text become number segments.
- **Scheduling.** Render messages are handled one at a time, in order. For
  each: run the handler (or write the model); then run the `watch` callbacks
  whose sources changed, each once, repeating while callbacks cause further
  changes (up to 20 rounds); then recompute the render description, compare
  it with the last one per node, and send one patch carrying the acks for
  that message. Script code never observes a half-applied batch.
- **All or nothing.** Before each message, the values of every `useState` are
  copied. If the handler throws, a watcher's source or callback throws, or the
  watcher chain exceeds its rounds, the failure is reported as a `problem`,
  every `useState` value returns to its copy, watchers are re-baselined
  without being called, and no changed node is sent (only the message's
  acks). Plain variables a script keeps outside `useState` are not restored.
- An `event` calls the node's handler with the given value; an `input` writes
  the model. Messages for a node that no longer exists are dropped. `resync`
  is answered with a snapshot.
- An exception while computing the render description is reported as a
  `problem`, and the last good description stays on screen.
- No resource limits: it only runs our code.

## 6. Invariants

1. The render layer evaluates no expression and runs no room code; it only
   interprets render descriptions.
2. Render-to-logic messages carry only node ids, event names and values the
   user entered.
3. Node ids are unique within a room and stable for the same logical node
   across patches.
4. Only vocabulary types render, and every prop value is checked against its
   kind before use.
5. Patches apply in `rev` order and as a unit.
6. Formatting and translation of values happen in the render layer, in the
   current language and formatting context.
7. A canvas has 48 columns of square cells across its width (the content
   column, at the root);
   its cell grid has the same proportions at every width. Rendered heights may
   exceed `h` where text needs it.
8. Text on a canvas wraps and grows; it is cut only by its own `maxLines`.
9. Every tappable node's box is at least 44×44 at every supported width; the
   touch area equals the box.
10. The interim logic layer runs only rooms bundled with the app, and a
    failed message leaves its `useState` values as they were.
11. The renderer depends on the logic layer only through `protocol/`; the
    logic layer never imports from `render/`.
12. Re-rendering a parent with an equal room ref does not reopen the room.

## 7. Failure Modes and Validation

**Containment** (best effort: the smallest enclosing node, never the whole
room)

| Failure | Result |
|---|---|
| Unknown type | A placeholder of the node's size or cell box; children are not drawn; `problem` reported |
| Invalid prop value | The prop's default is used; `problem` reported |
| A component throws while rendering | Its error boundary replaces that node (and therefore its children) with a placeholder |
| A container fails | Everything inside it is replaced; siblings are unaffected |
| Cell box outside 0–48 columns | Clamped into the canvas; `problem` reported |
| Control box smaller than 44×44 | The box is enlarged (§5.3); `problem` reported |
| Missing child id, duplicate id, unexpected `rev` | The patch is discarded, the last good screen stays, and the renderer sends `resync` (§4.3) |

Layout effects can still reach siblings (a wrapping row grows and moves what
follows); the guarantee is that the room keeps drawing and stays usable.

Placeholders are quiet in production and labeled in development builds.

**Automated tests** (`app/src/render/__tests__/`, `app/src/logic/__tests__/`,
`app/src/template/__tests__/`), driven by a scripted fake logic layer where
interaction matters, or by the interim layer end to end:
- a tap and a checkbox change send the right `event` messages;
- a patch that changes one value re-renders only that node (render counts);
- reordering a list keeps each item's input text and focus;
- with a delayed logic layer, fast typing loses no characters and the cursor
  does not jump; leaving the field before the acknowledgement keeps the typed
  text; typing then tapping a button that clears the field ends with the
  cleared value; an acknowledged normalized value is adopted;
- a patch with an unexpected `rev` leads to `resync` and a correct screen,
  without losing unacknowledged input; with the real interim layer, an
  acknowledgement lost with a discarded patch is restored by the snapshot, so
  a field cleared afterwards shows empty;
- a parent re-render with an equal room ref does not reopen the room;
- a handler that changes state and then throws sends no patch and leaves
  state unchanged; a watcher whose source throws is reported and the room
  keeps answering; snapshots carry handled input sequences;
- the interim layer's scheduling: several state changes in one handler give
  one patch; `watch` callbacks run once per change before the patch; a
  runaway `watch` chain stops at the depth limit with a `problem`;
- unknown types, invalid props and a throwing component degrade as in the
  table, and siblings still respond to taps (a failing container is covered
  by the same per-node boundary, without a test of its own);
- canvas geometry at widths 320, 390, 480 and 1024: square cells, centered
  column, mirrored in right-to-left; an undersized control's box is enlarged
  to 44×44;
- canvas children get `h` as a minimum height, never a fixed one, so text can
  grow them (growth at text size ×2 and in the pseudo-locale is checked in
  the gallery);
- a language switch re-renders formatted segments without a logic message;
- the interim layer: the expression subset rejects assignment, function
  literals, method calls and prototype names; unknown names fail; `v-if`
  chains, `v-for` with keys and `v-model` expand correctly; patches are
  minimal and asynchronous; only bundled rooms open;
- generated room modules match their sources.

**Interactive acceptance** in the component gallery, each room running on the
interim logic layer:
- a flashcard review room (flip, answer, progress);
- a daily reminder list (add with an input, tick, toggle);
- a game scoreboard (add players, add points, reorder by score);
- a canvas scene in her room (her, a bubble, a tappable card, one
  deliberately undersized button). It is a geometry sample, not her room's
  design;
- a deliberately broken room showing contained failures;
- controls for window width (320, 390, 480, wide), text size, language,
  pseudo-locale and right-to-left.

## 8. Deferred Scope

- The isolated engine replaces the interim logic layer; protocol v0 is revised
  by its validation (plan_roadmap, technical prototype).
- Persisted state, sockets, durable events, blueprint props/events/slots
  across rooms.
- `page`, `tabs`, `sheet` and room navigation (navigation shell design).
- Arrange mode and reporting rendered positions for her view.
- `image`, `shape`, `sticker`, `icon`, `picker`, `chart`; `animate` presets
  beyond the components' own motion.
- Money segments (with the platform `Money` type).
- Wide-screen layouts that change structure: dock as a side rail, room and
  conversation side by side, list and detail side by side.
- Phone landscape (the app is portrait-only on phones).

## 9. Changelog

Full history: [Renderer Changelog](../changelog/design_renderer.md).
