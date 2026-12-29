# Her View, the Checker and the Size Classifier

> **Scope:** The on-device machinery between her and a room. It covers: the trial render that lays a room out without showing it; her view of a room, as text; the checker that every structural patch (hers, and the user's from arrange mode) passes before it is committed, in three layers (structure, vocabulary and art, rendered layout); the findings she reads back; and the size classifier that decides whether her change is small or major.
> **Version:** 0.3.2
> **Status:** Built, but the optional visual review (§4.7)
> **Prerequisite:** [ADR-0007](decisions/ADR-0007-showcase-general-agent.md); [design_building_system.md](design_building_system.md) §11–§15; [design_block_world.md](ui/design_block_world.md) §4.10, §7.1, §7.2; [design_renderer.md](ui/design_renderer.md) §4.1, §4.4, §5.3; [design_patch_log.md](design_patch_log.md) §4.4, §4.6, §5.2; [design_data_layer.md](design_data_layer.md) §4.1, §4.4; [design_isolated_engine.md](design_isolated_engine.md) §4.3, §5.3; [design_agent.md](design_agent.md) §4.5, §4.6; [PRINCIPLES.md](PRINCIPLES.md) §2, §2.5
> **Location:** `docs/design_her_view.md`
> **Code:** `app/src/view/**`, `app/src/checker/**`

---

## 0. Design Intent

She cannot see the screen, and nothing she builds may break a page. Three
things stand between her and a room:

1. **Her view.** It tells her, in text, exactly what is there. Her world has
   one resolution, so the view can be exact (PRINCIPLES §2.5).
2. **The checker.** It refuses what would break the room's promises to the
   user, warns about what is merely questionable, and explains every finding
   well enough for her to fix it. Its messages are how she learns (building
   system §15).
3. **The size classifier.** It decides whether she may simply do something,
   or must ask first (building system §14).

All three rest on **one trial render**: the room laid out offscreen by the
same functions the renderer uses. A second layout implementation would drift
from what the user actually sees, so there is none.

The showcase runs everything on the phone (ADR-0007; building system §12).

## 1. Overview

```
 RoomDocument (head, or head + patch)
   │ applyOverlay              (blocks/overlay.ts; layer 1)
   ▼
 page trees + arts
   │ trial expand, inside the room's isolated engine:
   │   the candidate document + the page instance (params)
   │   → serializable render nodes (§4.2)
   ▼
 render nodes
   │ measure texts             (offscreen measure host, §4.2)
   │ layoutPage                (render/blocks/pageLayout.ts)
   │ resolveArt per piece      (blocks/stageA.ts)
   │ composite                 (blocks/stageB.ts)
   ▼
 Render { boxes, pieces, texts, cells }   ← one per variant (§4.2)
   │                         │
   ▼                         ▼
 her view (§4.3)          checker layers 2–3 (§4.4) → findings → size (§4.6)
```

## 2. Goals and Non-Goals

**Goals**

- She can read any room's layout, items, art, data summary and history as
  text. That includes exactly which block lies in every cell of her art.
- No structural patch is committed until the checker has passed it on the
  current head. That covers hers and the user's arrange-mode drops.
- The rendered-layout checks of block world §7.1 run in the showcase, offscreen,
  in the current language at two sizes (§4.2).
- Every finding names the node or cell, what is wrong and a fix.
- Her change is classified small or major by a rule (§4.6), never by her.

**Non-goals**

- Type checks, tests she writes and a second model's review of her code
  (building system §12).
- The full release matrix: three locales, every pack, the lighting layer at
  every keyframe. That matrix belongs to the release gate for official
  content (block world §7.1).
- A server-side checker.

## 3. Boundary and Ownership

**This doc owns:**

- the trial render and its offscreen measure host;
- the view's parts and text formats;
- the checker's layers 2 and 3, its findings and their format;
- the size classifier;
- the render cache.

**It reuses, without changing their contracts:**

- `applyOverlay` (block world §4.10);
- the engine's own page expansion, through a new trial turn (§3, open
  request);
- `layoutPage` (renderer §5.3);
- stages A and B, and the hit and text boxes (block world);
- the vocabulary (renderer §4.4);
- the pack gate's pairing functions;
- `RoomHistory` reads (patch_log §4.6).

**It needs from other docs. These are open requests:**

- **Isolated engine: a trial expansion turn.** Only JSON crosses the
  engine boundary (engine §4.3), and template expressions may call the
  room's named script functions and read the page instance's params. So the
  host cannot expand a page from a bindings snapshot. Instead:
  - the engine takes a turn that expands a **candidate document** for a
    given page instance (page and params) against the room's current state;
  - it returns the render nodes as JSON, the same shape the renderer
    receives;
  - it changes no state, commits nothing and runs no handlers;
  - it also returns the room's **state revision**, a counter of committed
    state and data turns, for the render cache.

  If the room is closed, its runtime is opened for the turn, as for
  navigation (engine §5.3).
- **Room history: a committed-result lookup.** A read that answers whether a
  request id is already committed, and with which patch and version. That
  lets a re-run after a resume return the committed result before any check
  (§5.1). Today this answer exists only inside `change` (patch_log §5.2).
- **Agent:** `room.view` and `room.change` call this doc's interfaces
  (design_agent §4.5).

## 4. Interfaces and Data Shapes

### 4.1 Variants

```ts
interface Variant {
  column: number          // content column width in points (renderer §5.3)
  textScale: number       // system text size multiplier
  language: string        // BCP 47
  pack: string            // style pack id
}
```

**A check covers two variants:**

- **`current`:** this device's column, its text scale, the app language and
  the current pack;
- **`narrow`:** column 320 at `fontScaleMax` (2.0), in the same language and
  pack.

The view uses `current` only.

### 4.2 Trial render

```ts
interface TrialRender {
  render(r: { room: string; instance: { page: string; params: Params }
              document: RoomDocument; variant: Variant }): Promise<Render>
}

interface Render {
  variant: Variant
  boxes: PageBox[]            // pageLayout.ts: every node's box, in blocks
  pieces: HitPiece[]          // hit.ts: art, controls, tap areas and her figure, in draw order
  texts: TextBox[]            // hit.ts: every text frame
  top: (x: number, y: number) => { block: BlockRef; node: string; depth: number } | null  // stage B
  problems: string[]          // renderer problems raised while laying out
}
```

- **The measure host.** It is a hidden view mounted once at the app root. It
  measures labels with the renderer's own text component and fonts: the
  `MeasureLabel` approach, offscreen. Every label of a page is measured in
  one batch per variant. Results are cached by text, role, width, scale and
  language.
- **Render nodes** come from the engine's trial expansion (§3). Pages laid
  out by the trial render and by the screen therefore see the same functions,
  params and state.
- **The render cache** is keyed by room, version, page instance (page and
  params), state revision and variant. A committed state or data turn in the
  room, such as the user ticking a task, raises the state revision. So does a
  change to a record the room's manifest reads. Either one invalidates the
  room's cached renders. The view reuses the checker's latest render of the
  head only while its key still matches.

### 4.3 Her view

```ts
type ViewPart = 'units' | 'map' | 'relations' | 'data' | 'blocks' | 'history' | 'script'

interface HerView {
  view(r: { room: string; page?: string; parts: ViewPart[]
            node?: string            // for 'blocks': one node's art
            region?: Box             // for 'blocks': a region in page blocks
            draft?: RoomDocument     // her draft instead of the head; never cached
          }): Promise<string>        // plain text, ≤ 4 KB (design_agent §4.5)
}
```

Every view starts with a header: the room, the page, the version, and her
body's place. Parts follow, in the order asked. If the text would pass the
cap, later parts are cut, and the view says which parts were cut. A furnished
room passes the cap when she asks for all of it; each of `units`, `map` and
`relations` by itself is whole for the bundled rooms.

**`units`**: the page tree as an outline, one node per line. Each line has
the id, type, key props, text (cut at 40 characters), the cell on a canvas,
and marks. List items generated from data show once, with their count.

```
page:main  page
  t1  text  role=title  "Today"
  n1  note  paper=paper:lemon  cell=4,2 14×10  "Report due Friday"  [hers]
  L1  list  of=tasks  (3 items)
  b1  button  "Add"  [pinned] [user]
```

The marks are `[pinned]`, `[prefer-not-to-move]`, `[hidden]`, `[hers]`
(she created or last changed it) and `[user]` (the user did).

**`map`**: the page on a coarse grid, one character per 9×9 blocks
(building system §15). Each cell shows the topmost node's short id, `.`
when empty, and `me` for her figure.

**`relations`**: facts computed from the boxes:

- alignments (shared edges);
- the free space below and beside each top-level node, in blocks;
- overlaps, and which node draws on top;
- lists whose height follows their data;
- the page's lights (block world §5.9.5): one line per piece that gives
  light, with where it is, its shape and values as the shader resolves them
  (pack limits applied), whether they are the blocks' own or set on the
  piece, and whether it lights the page or only glows because the page
  computes only its nearest lights;
- the warnings from the head's last check.

**`data`**: for each record type in the room's manifest (data layer §4.4),
the count and up to 5 records, each as title plus one key field.

**`blocks`**: for `node`, that node's art as sheets, legend plus rows,
exactly as stored, every layer included, even layers covered by later art.
`node` and `region` default to the page's whole canvas as a region. For `region`, the composited topmost block of every cell
in the same legend-and-rows form, with the depth where more than one block is
stacked. A region is at most 48×48 blocks.

**`history`**: the last 10 history entries (actor, kind, reason, changed ids)
and, for `node`, its provenance. A user's undo or removal of something hers
is marked `← undid yours` (patch_log §4.6). A version that changed the script
is marked `(code)`.

**`script`**: the room's script as it was written, so that she knows what a
name holds before she uses it. The app's own first and last line are left out.

#### 4.3.1 Her picture

```ts
interface LookRequest {
  room: string; page?: string
  node?: string                 // only this node, every copy of it
  region?: Box                  // only these page blocks
  hour?: number                 // 0-24; the light at that hour; default: now
  acts?: { node: string; value?: string }[]   // at most 8, in order
  shots?: number                // 1-9 moments in one picture; default 1
  seconds?: number              // the time the shots cover; default 2, at most 10
  draft?: RoomDocument          // her draft instead of the head (design_agent §4.5)
}
interface Picture { url: string; w: number; h: number }   // a JPEG data URL
```

She chooses whether and when to look, and what to look at. Nothing is shown to
her unasked. The picture is the page of the head version, drawn offscreen from
the trial render: the same pieces, light and text places as the screen. The
user's screen does not change.

- **Light.** The page's own light at `hour`. Bindings to the sky read the same
  hour. With the light layer off, the flat page is drawn.
- **Text** is drawn at its measured place, in its fonts. Single glyphs may
  differ a little from the screen.
- **Photos** are grey boxes. A picture never sends the user's photos to a
  model provider.
- **Her figure at a screen edge, the app's chrome, pages an act opens, transitions and particle
  effects** are not in the picture. A list that scrolls is at its top.
- **`acts`** are taps, changes or inputs in a scratch copy (engine §4.3). One
  moment is drawn before them and one after each. Nothing is written. Queries
  in the copy see what the acts wrote.
- **`shots`** adds moments of the moving art after that, spread over `seconds`.
  Two runs of the same request show the same moments. At most 9 moments in all.
- **Several moments** are one picture, in rows from left to right. The text of
  the result gives the meaning of every cell.
- **Size.** At most 2 pixels per point for a whole page and 4 for a part, at
  most 2048 pixels on a side and 2.4 million in all. Blocks stay whole pixels
  when the scale allows. The text gives the pixels per block, and says so when
  the page was shrunk below one pixel per point, so that she can ask for a part.

### 4.4 Checker

```ts
interface Checker {
  check(r: { room: string; base: number; patch: StructuralPatch; actor: Actor
             herRoom: boolean }): Promise<CheckResult>
}

interface CheckResult {
  ok: boolean                 // no errors in any layer
  errors: Finding[]
  warnings: Finding[]
  advice: Finding[]           // never blocks; read after the warnings (§4.5)
  size: Size                  // §4.6; 'small' when actor is 'user'
  sizeReasons: string[]
  checked: Variant[]          // the variants layer 3 ran in
  document?: RoomDocument     // the patched document, when layer 1 passed
}

interface Finding {
  layer: 1 | 2 | 3
  code: FindingCode
  page?: string; node?: string; art?: string
  at?: { x: number; y: number }       // a block cell, page or sheet coordinates
  variant?: 'current' | 'narrow'
  message: string                     // what is wrong
  fix?: string                        // how to fix it, with candidates
}
```

**Layer 1: structure.** This layer is built.

- `applyOverlay` on the head: `missing-target`, `duplicate-id`, `bad-place`,
  `not-allowed`.
- The base must be the head (`stale`).
- Pins are honoured **for her**: when the actor is `'her'`, no op touches a
  pinned node, its place, size or props. That is building system §14 and
  patch_log §5.2, which `RoomHistory` already enforces for her only. The
  user may move and change their own pinned items.

If layer 1 fails, layers 2 and 3 do not run.

**Layer 2: vocabulary and art.** No layout is needed.

| Code | Rule | Severity |
|---|---|---|
| `unknown-block` | Every `BlockRef` names an official type and colour. The fix lists the three nearest by name and hue | error |
| `unknown-type` / `unknown-prop` / `bad-value` | Types and props exist in the vocabulary; values have the right kind and range (`checkValue`) | error |
| `unknown-name` | Every name an expression or handler uses exists: in the script, a `v-for` around it, or the platform's | error |
| `unknown-event` | The component has the event | error |
| `bad-order` | `else` and `elseIf` follow a sibling with `if` or `elseIf` | error |
| `bad-sheet` | Rows are rectangular and match `w`×`h`; every row character is in the legend or `.`; sizes are within the art limits (block world §7.3) | error |
| `grain` | Her art is block grain | error |
| `variant-missing` | Every state the node can enter, and every step its value can reach, resolves to sheets | error |
| `depth` | At most the depth cap per cell (block world §7.3) | error |
| `data-steps` | Neighbouring steps differ by at least 12 blocks | warning |
| `pairing` | The text colour is recommended on the block beneath it (`allowedText`) | warning |
| `light-range` | A light's values set on a piece are within the pack's ranges and limits (block world §5.9.5); the finding names the value used instead | warning |
| `one-me` | At most one `me` per page | error |
| `icon-colours` | The room's icon, when the change sets it or changes its art, uses one block type and colour, as the official dock icons are one ink (navigation §4.2). The finding names the blocks it uses | warning |

**Code trial.** It runs after layer 2, only when the script changed or a page
was added, removed or renamed, and only where the app gives the checker a
trial. It opens every page with the new code, from the room's saved state,
then sends each control one event (a tap, a change or an input with a short
text), each in a fresh scratch copy (engine §4.3). Controls that are disabled
are left out. Different controls come before further copies of one in a
`v-for`; at most 40 are tried. Nothing is written or published.

It follows the room's own navigation. The first page opens first, with the
params of the page the user has open if it is that one. A control whose event
asks to `push` or `sheet` a page of the room makes that page next in line,
opened with the params the request carried; the first request for a page
wins. A page no tried control opens is opened last, with no params. Requests
to go to other rooms are not followed.

| Code | Rule | Severity |
|---|---|---|
| `code-failed` | The page opens with the new code | error |
| `control-failed` | The control's event ends without an exception, a limit or a refused write; a warning when the same control already fails with the old code | error |
| `unknown-page` | A control asks to open a page the room has | warning |
| `unreached` | A page other than the first is opened by some tried control | warning |
| `untried` | Names how many controls were not tried | warning |

A message from the code ends with the line it came from, when the engine knows
it, counted as `room.view` shows the script. The trial proves that the code does not crash, not that it does what was asked.

**Layer 3: rendered layout.** This runs on the trial render, in both
variants, for every page the patch touches.

| Code | Rule (block world §7.1) | Severity |
|---|---|---|
| `skin-fit` | A skin covers its node's content box | error |
| `text-overflow` | Text stays inside its frame | error |
| `tap-size` | Every control's hit box is at least 44 pt | error |
| `control-covered` | Later art doesn't cover a control's label or focus cells; no `tap-area` overlaps a control's hit box | error |
| `me-covered` | No `tap-area` overlaps `me` | error |
| `under-chrome` | No control or text frame, with the page at rest at its top, meets the top band, or the bottom band on a page that does not scroll. The bands are the tallest a phone has, not this device's (navigation §5.10). The fix names `clear: "chrome"` on the page, or `y-from: "chrome"` on a canvas child | warning |
| `containment` | A child's art stays inside its container unless the container allows overflow | error |
| `text-covered` | Later art covers a glyph of a text frame | warning |
| `contrast` | Text against the worst composited colour beneath it (stage B, daylight): at least 4.5:1, or 3:1 for large text | warning |
| `contrast` (lit) | The same minimum under the room's light (block world §7.1), with her lights counted: at the brightest light a warning, unless the daylight check already named that text; at the darkest light advice, whose fix names light first (a light near it, a longer reach or larger core, an area light across its row), then an outline, `lit`, or another text colour. Current variant only; where the shader layer cannot run, it is skipped | warning / advice |
| `canvas-width` | Canvas content stays within the narrowest column from its anchor | warning |

Errors block the commit; warnings and advice do not, as block world §7.1
sets out for her pages. She may keep a warning on purpose (building system §13).

### 4.5 How findings read

Findings come back to her as lines in the tool output: errors first, then
warnings, at most 20 lines, with the rest counted. Advice follows, marked
`·`, at most 5 lines of its own, so it never takes the place of a warning.

```
✗ [2] n1 art "jar" sheet 1 row 3: wool has no colour "teal". Nearest: wool:cyan, wool:sky, wool:aqua.
✗ [3] b2 (narrow): the label "Add a new task" overflows its frame by 2 blocks. Widen b2 to 18 or shorten the label.
✗ [3] art "ribbon" covers the label of button b1 at 12,8. Move "ribbon" right by 3, or behind b1.
⚠ [3] t1 (current): ink on paint:plum is 3.1:1, below 4.5. Readable here: paper, honey.
· [3] t4 (current): at night (22:00) its ink text is 2.2:1, below 4.5. Light it: a light near it, a longer light-reach or larger light-core, or an area light across its row. Or give it an outline, set its lit, or use another text colour.
```

Each line has the layer, the node or art, the variant when it matters, the
cell, what is wrong, and a concrete fix. A fix names official values or
numbers, never "fix it".

### 4.6 Size classifier

```ts
function classify(r: { before: RoomDocument; after: RoomDocument; herRoom: boolean
                       provenance: (node: string) => Provenance }): { size: Size; reasons: string[] }
```

These are the author's rules of 2026-11-28, for structural patches:

1. **In her room, every change is `small`** (building system §14).
2. **Otherwise, a change is `major` if either is true:**
   - it removes or hides a node the user created or last changed
     (`provenance` says the actor is `'user'`);
   - on any page, the nodes it adds, removes, changes or moves come to more
     than half of the nodes stored on that page before the change, and to at
     least 3 nodes. A page the change adds is not counted: nothing of the
     user's was on it (the author's decision, 2026-12-04). Removing a page
     counts as removing everything on it.
3. **Everything else is `small`.**

Code counts for nothing here: a change is sized by its picture alone
(ADR-0008).

`reasons` says which rule fired, naming the nodes. The agent copies the
reasons into the consent question (design_agent §4.6). Undo and redo by her
are classified on their outcome, as patch_log §4.4 requires.

**Importance.** A `major` change is at least `high` importance (building
system §12). The agent uses this as its work level (design_agent §4.12).

### 4.7 Visual review (optional)

When enabled in settings (default off), she may ask for a visual review
after a change passes the checker:

1. The `current` variant is drawn to an offscreen image.
2. The image is sent, with the change's reason, to the profile's `aux`
   model, if that model takes images.
3. The model's remarks come back to her as warnings (block world §7.2).

They never block a commit.

## 5. Runtime / Lifecycle Semantics

### 5.1 Her change

1. **Committed already?** `room.change` (design_agent §4.5) first looks up
   the request id (§3).
   - If that id is committed with the same patch, its version is returned as
     success, and nothing is checked.
   - If it is committed with a different patch, the result is `duplicate`.
2. **First execution.** `check` runs with her patch and base.
3. If `ok` and the size is `small`, the agent commits through
   `RoomHistory.change` with the same base. Committing at a base that moved
   returns `stale`, so a check never authorises a write on another head.
4. If `ok` and the size is `major`, the change becomes a consent request.
   On Allow, the platform runs `check` again against the current head before
   committing (design_agent §4.6).
5. A draft (design_agent §4.5) runs `check` in the same way and commits nothing.
6. If not `ok`, the findings go back to her. The agent's per-room failure
   limit applies (design_agent §4.5).

### 5.2 The user's arrange-mode drop

Arrange mode's commit path (`arrangeRoom.ts`, which today calls
`history.change` directly) goes through the checker. The drop is checked with
`actor: 'user'`:

- errors refuse the drop, with the finding shown in arrange mode, and the
  head does not move;
- a passing drop is committed once.

Size and her pin rule do not apply to the user.

### 5.3 Her view

`view` renders the head in the `current` variant, or reuses the cached
render. It never changes anything.

### 5.4 Budget

**Provisional targets**, to be measured on a mid-range Android phone before
they are fixed:

- a check (both variants, one page) under 800 ms;
- a cached view under 50 ms.

The agent shows her "checking…" state while a check runs.

## 6. Invariants

1. **One layout.** The trial render uses the renderer's own functions. The
   view, the checker and the screen never disagree because of a second
   implementation.
2. **No write without a finished check on that head.** A check that is
   stale, failed or unfinished never authorises a commit (block world §7.1).
3. **Layer order.** Layer 2 runs only after layer 1 passes. Layer 3 runs
   only after layers 1 and 2 pass.
4. **Pins hold against her.** No patch of hers that touches a pinned node
   passes. The user's own patches may touch what they pinned.
5. **Warnings never block. Errors always do.**
6. **Exactness.** The view's `blocks` part shows every block she placed. The
   view lists every stored node, cut only by the size cap, and says when it
   cut.
7. **Size is the platform's.** She cannot set `size`; she can only raise
   `importance`.
8. **The view shows only the room's own content**, and only data within the
   room's manifest.

## 7. Failure Modes and Validation

| Failure | Behaviour |
|---|---|
| The measure host is unavailable (app in background) | The check waits until the app is active. If the turn ends first, the result is `unverified` and nothing is committed. She is told she can retry |
| The room's bindings can't be read | Its runtime is opened for the check. If that fails, the check fails with `render-failed`; nothing is committed |
| The renderer raises a problem during the trial render | It is reported as a layer-3 error, `render-problem`, with the renderer's message |
| The patch touches a page that is not open | The page is rendered offscreen like any other |
| The check exceeds 5 s, or 15 s when the script changed (then every page is laid out); on a phone, which lays pages out several times slower, 60 s | It fails with `timeout`; nothing is committed |

**Validation**

- **Fixtures:** rooms and patches with known findings, one per code, in both
  variants, each with the exact line §4.5 must produce.
- **Measure parity:** offscreen measurements equal on-screen ones for a set
  of labels. This is an acceptance script on Android and web.
- **Classifier table:**
  - her room;
  - removing the user's node, hiding the user's node;
  - half the page or more, with fewer than 3 nodes and with 3 or more;
  - undo outcomes.
- **Nearest-colour suggestions** come from the catalog, deterministically.
- **Trial expansion parity:** a page with params and with expressions that
  call script functions lays out the same offscreen as on screen.
- **Cache freshness:** update a task in a room on the same head, then read
  the view at once. The list and its coordinates are current.
- **Pins:** the same pinned item moves for the user and is refused to her.
- **Arrange mode:** an illegal drag from the real gesture shows its finding
  and leaves the head unchanged. A legal drag commits exactly one version.
- **Resume after commit:** a re-run whose request id is already committed
  returns that version without checking.
- **View parameters:** `room.view` reads a named sub-page, and a node's raw
  layers, through the real tool.
- **View snapshots** of the bundled rooms: units, map, relations and blocks,
  so that formatting changes are reviewed.

## 8. Deferred Scope

- The `source` view part (template text from the tree). It is needed for
  source patches.
- Script checks and trial runs of her tests (building system §12).
- The release matrix: three locales, every pack, and lit and night contrast.
- Incremental re-checking of only what a change can reach (block world
  §7.1). The showcase re-checks whole pages.
- Letting "small" grow as the relationship deepens (building system §14).
- Visual review on by default, and its choice of model.

## 9. Changelog

Full history: [Her View and Checker Changelog](changelog/design_her_view.md).
