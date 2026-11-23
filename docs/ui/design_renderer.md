# Renderer (Render Layer, Layout Containers and the Interim Logic Layer)

> **Scope:** How the phone draws a room: the message protocol between the logic layer and the render layer (version 0), the render description, the component vocabulary and its validation, the layout containers and the canvas grid, the content column, failure containment, and an interim logic layer that runs bundled official blueprints until the isolated engine exists.
> **Version:** 0.1.0
> **Status:** In Review
> **Prerequisite:** [design_building_system.md](../design_building_system.md) §4, §5, §6, §9, §14, §15, §16, Appendix B; [design_visual_system.md](design_visual_system.md); [design_i18n.md](design_i18n.md)
> **Location:** `docs/ui/design_renderer.md`

Once implemented, this doc owns `app/src/protocol/**`, `app/src/render/**`,
`app/src/logic/**`, `app/src/template/**` and
`app/scripts/compile-rooms.mjs`; add them to a `> **Code:**` line when they
exist.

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
- A canvas looks the same, in proportion, on every screen width.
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
| Node store, per-node subscription, ordered patch application | `app/src/render/store.ts` |
| Component vocabulary: types, prop specs, event names (plain TypeScript, importable at build time) | `app/src/render/vocabulary.ts` |
| Vocabulary → component mapping, placeholder, error containment | `app/src/render/registry.tsx` |
| `RoomView`: mounts a room, connects it to a logic layer | `app/src/render/RoomView.tsx` |
| Layout containers, the content column, canvas geometry | `app/src/render/layout/` |
| Template parsing: `.room` source → component tree; expression parsing to a restricted AST | `app/src/template/` (build time now; reused by the checker later) |
| Interim logic layer: reactivity, expression evaluation, tree expansion, patch production | `app/src/logic/` |
| Compiling bundled rooms | `app/scripts/compile-rooms.mjs` |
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
  model?: Expr                    // v-model target (a state name or property path)
  text?: string                   // literal text with {{ expr }} interpolations
  if?: Expr; elseIf?: Expr; else?: true
  for?: { each: string; index?: string; in: Expr; key: Expr }
  cell?: { x: number; y: number; w: number; h: number }   // child of a canvas
  children?: TreeNode[]
}
```

- **Expressions** are the building system §4 subset: literals, names, property
  access, arithmetic, comparison, logical operators, the conditional
  operator, and calls to script functions or provided helpers. No assignment,
  no statements, no function literals.
- **Handlers** are a call to a script function, or the name of one. Arguments
  are expressions.
- `v-for` requires `:key`; the key becomes part of each repeated node's id.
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
  | { type: 'snapshot'; protocol: 0; rev: number; root: NodeId; nodes: RenderNode[] }
  | { type: 'patch'; rev: number; upsert: RenderNode[]; remove: NodeId[];
      root?: NodeId; acks?: Record<NodeId, number> }
  | { type: 'problem'; problem: Problem }

/** render → logic: only node ids, event names and data the user entered */
type RenderMessage =
  | { type: 'event'; node: NodeId; event: string; value?: string | number | boolean }
  | { type: 'input'; node: NodeId; value: string; seq: number }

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

- Delivery is **asynchronous** in both directions, including in the interim
  layer, so no code may rely on an answer arriving in the same tick.
- `rev` increases by one per patch. A patch with an unexpected `rev` is a
  protocol error (§7).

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
| `card`, `text`, `button`, `input`, `checkbox`, `switch`, `progress`, `bubble`, `me` | `button`: `click`; `card`: `click`; `checkbox`, `switch`: `change`; `input`: `input`, `submit` | Props as in visual system §4.3, with callbacks replaced by events |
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
}): JSX.Element
```

### 4.6 Bundled room source

Official blueprints and development rooms are single files (`*.room`) with a
`<template>` and a `<script setup>`, as in building system §4.
`compile-rooms.mjs` turns each into a generated TypeScript module holding the
component tree, the parsed expressions, and the script wrapped as a `setup`
function that receives the provided APIs. Generated modules are committed; a
`--check` mode and a test keep them equal to their sources.

Build-time libraries: `@vue/compiler-sfc` splits the file and parses the
template; `@babel/parser` parses expressions and the script, and an expression
is accepted only if every syntax node in it belongs to the subset (§4.1).
Unknown tags, unknown props, invalid static values and a `v-for` without
`:key` fail the build. The app itself contains no template or expression
parser.

## 5. Runtime / Lifecycle Semantics

### 5.1 Rendering and updates

- `RoomView` opens a connection on mount and closes it on unmount. Until the
  snapshot arrives it shows the room's background only.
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

- While an `input` is focused, it shows the user's local text. Each change is
  sent as `input` with an increasing `seq`.
- The logic layer acknowledges with `acks[node] = seq`. When the latest sent
  `seq` is acknowledged, the field adopts the logic layer's value, which may
  differ (for example, trimmed). Unacknowledged values never overwrite local
  text.
- When the field is not focused, it shows the logic layer's value.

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
- 48 columns span the content column. Cells are square: `cell = column / 48`
  (≈ 6.7 at 320, ≈ 8.1 at 390, 10 at 480).
- The canvas is `rows` cells tall, or, without `rows`, tall enough for its
  lowest child.
- A child occupies `x, y, w, h` cells. `x` counts from the start edge, so a
  canvas mirrors in right-to-left languages, like every other layout.
- Children draw in tree order; later ones are on top.
- Text does not scale with the canvas: it follows the text roles and the
  system text size. Text that does not fit its cell box is cut at the last
  whole line with an ellipsis; tapping it shows the full text in an overlay.
  Text inside an `input` is never cut.
- A control whose cell box is smaller than 44×44 at the current width keeps
  its box but gets a touch area extended to 44×44.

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
- Reactivity is `@vue/reactivity`: `useState` (in memory, per room instance
  and name), `computed`, `watch`, `defineProps`. Provided helpers: `t` (returns
  a translation segment) and `fmt.date` (returns a date segment). Numbers
  interpolated into text become number segments.
- After each reaction it recomputes the render description, compares it with
  the last one per node, and sends one patch per microtask batch.
- An `event` calls the node's handler with the given value; an `input` writes
  the model and is acknowledged in the next patch. Messages for a node that no
  longer exists are dropped.
- An exception in a handler or expression is reported as a `problem`; the
  last good description stays on screen.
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
7. A canvas has 48 columns of square cells derived from the content column;
   its proportions are the same at every width.
8. Every tappable node has a touch area of at least 44×44 at every supported
   width.
9. The interim logic layer runs only rooms bundled with the app.
10. The renderer depends on the logic layer only through `protocol/`; the
    logic layer never imports from `render/`.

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
| Missing child id, duplicate id, `rev` gap | The patch is rejected and the room asks for a fresh snapshot |

Layout effects can still reach siblings (a wrapping row grows and moves what
follows); the guarantee is that the room keeps drawing and stays usable.

Placeholders are quiet in production and labeled in development builds.

**Automated tests** (`app/src/render/__tests__/`, `app/src/logic/__tests__/`,
`app/src/template/__tests__/`), driven by a scripted fake logic layer where
interaction matters:
- a tap and a checkbox change send the right `event` messages;
- a patch that changes one value re-renders only that node (render counts);
- reordering a list keeps each item's input text and focus;
- with a delayed logic layer, fast typing loses no characters and the cursor
  does not jump; an acknowledged normalized value is adopted;
- unknown types, invalid props, a throwing component and a failing container
  degrade as in the table, and siblings still respond to taps;
- canvas geometry at widths 320, 390, 480 and 1024: square cells, centered
  column, mirrored in right-to-left, touch areas at least 44;
- canvas text at text size ×2 is cut and expands on tap;
- a language switch re-renders formatted segments without a logic message;
- the interim layer: the expression subset rejects assignment and unknown
  names; `v-if`, `v-for` with keys and `v-model` expand correctly; patches are
  minimal and asynchronous;
- generated room modules match their sources.

**Interactive acceptance** in the component gallery, each room running on the
interim logic layer:
- a flashcard review room (flip, answer, progress);
- a daily reminder list (add with an input, tick, toggle);
- a game scoreboard (add players, add points, reorder by score);
- a canvas scene with her, a bubble and cards;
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
