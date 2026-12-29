# Block World Changelog

Source: [design_block_world.md](../ui/design_block_world.md)

## 0.8.0

- §5.7: Today and her room are drawn anew: her desk with the planner, goals as notes on the wall, fireflies for what is done, and lights that make the text readable at night. Today reads `goal`.
- §4.6: a skin with a sign in its middle is drawn higher than any line gets; the default checkbox and switch stand beside the first line of their words.

## 0.7.5

- §5.8: the navigation bar is one glass for the whole app; the pack's `chrome.navBar` is the look of the buttons beside it.
- §5.9, §5.10.1: pages of the shell are still pictures of the world engine; her build plays on the live page.

## 0.7.4

- §4.3: `boards` takes `tones`, whole boards a stop lighter or darker. Existing packs draw as before.

## 0.7.3

- §5.9.1: the shadow march reads every row or column it crosses once. Its widening steps used to skip thin edges, which drew stripes.

## 0.7.2

- §5.5: the top band takes only the taps on its buttons.

## 0.7.1

- §5.9.5 built. She writes a light as flat props on the piece (`light`, `light-reach`, …), each bindable; the node carries one `light`. The 4 lights are picked by their box's distance to the visible area, the same in the shader, her view and the checker. In the fallback, a piece with `light` is one source from its whole art in its average colour; a piece without lights per cell as before.

## 0.7.0

- §5.9.5 Light sources (designed, not built): a placed piece's `light`
  sets its shape (`point`, `spot`, `area`), reach, bright core, falloff
  and strength, and a spot's aim, cone and edge. The defaults reproduce
  0.6.1. §4.5: the light belongs to the placement, like `depth`. §5.9.1:
  lights take their shape from it; an area or spot light is one of the 4.
  §5.9.3: `ShaderPack.lightLimits` (Warm Cabin: reach 96, strength 1.5).
  §7.3: the light count is provisional for the new shapes.

## 0.6.1

- §5.10.1: a page's pending build is dropped when her change removes the
  page or leaves no link in the room that opens it.

## 0.6.0

- §5.10.1 Her build: after her change is committed, its net visible
  changes are built on the page step by step, in her patch's order, with
  art laid block by block (music walls in play order), a move before a
  redraw, and her body gliding beside each step. Builds queue; folded
  reloads play as one. One tap finishes the build and the page's queue.
  Pending builds are kept by page and play when the page is next shown;
  the dock marks the room. Reduced motion keeps the cross-fade.
- §5.10 and §6: a build holds at most one tap on its page. §7.3: the
  build's pace is provisional.

## 0.5.5

- The shell's bands are built (navigation §5.10). §4.3: the pack's
  `chrome` is optional and `icons` holds the five half-grain shell icons
  as art; §7.1: the pack gate's shell-chrome row; implementation status.

## 0.5.4

- §4.3: the pack's `chrome` gains text colours and the `pixel` bar's
  skins; §4.11: bindings may read `$chrome`, and `y-from` and `clear`
  place clear of the shell's bands; §4.10: `cell.from` (navigation §5.10,
  in review).

## 0.5.3

- §5.7: the first starter Today (desk scene, progress jar, checkbox tasks,
  add sheet) and her room (plant that grows when watered); the art is not
  final. Implementation status updated.

## 0.5.2

- §5.10 moving together as built: canvas followers move with the pivot in
  one patch, flow followers keep their place and never block the drop,
  the offset when the pivot lands in a flow container, and the limit when
  a label wraps at an unmeasured width. Pages with `follow`, glass or mist
  use the shared canvas.
- §4.9 `follow` on render nodes; §4.11 the `follow` attribute, `$sky` in
  bindings and the compiler check.
- §5.9 time in bindings: one minute clock for light and bindings,
  `daylight` from the pack's exterior curve, only pages that read `$sky`
  receive it.
- §5.9 as built for window light: `shafts` removed from `ShaderPack`; the
  sun's direction, colour and daylight come from the sun's path and
  `exterior`, with no direct light after sunset.
- Implementation status updated.

## 0.5.1

- §5.9 window light, from the window-light spike: the sun's path (right is
  east), a bright sky in empty glass with a glow around the window, beams
  in the air and soft pools where they land, a halo toward the viewer on
  top of bloom, and sunlight on the page from behind the reader as a pack
  option, off in Warm Cabin. New `ShaderPack` fields `windowLight`,
  `exterior`, `viewerHalo`, `pageWindow`.

## 0.5.0

- Arrange mode (§5.5) points to the building system's rules: generated
  items lift their stored ancestor, skinned text frames lift from anywhere.
- Increased contrast: reveal looks are measured after drawing and cached.
- §5.9: glass with only the backdrop behind it shows the sky of the moment
  and is an opening; lamps' cast light fades by day; bindings read
  `$sky.hour` and `$sky.daylight`.
- §5.10 Moving together: nested nodes follow their container; `follow="id"`
  links any node to another; followers move with it in arrange mode.
- §7.1: where the checker runs (device before commit, release matrix
  before release).

## 0.4.4

- Night text: glyphs keep their colour by default (`lit` defaults to 0 and
  weights only the glyphs; the cells beneath a frame are always lit).
  `outline` is drawn in eight directions. The shader pack gains
  `skyFloor`, so midnight stays dim and blue rather than black. With the
  shader layer, contrast at the darkest light is advice, not an error;
  the reveal and the increased-contrast setting are the floor.
- Layout: a page's canvas is at least the visible page's height, so the
  backdrop fills the screen.

## 0.4.3

- Status note: block rooms are wired through the compiler, protocol, host
  and history (acceptance 18); drawing them on the canvas is next. The
  owning docs (renderer, isolated engine, room history, navigation) now
  record their parts of §4.9 and §4.11. No contract changed.

## 0.4.2

- **The shader layer is implemented** in the block canvas, with depth planes
  and the Warm Cabin shader pack; the status note says so. §7.3 carries the
  production measurements: frame rates on par with the spike, the light
  following the finger on the UI thread (7–46 ms to a changed pixel), and
  tiled buffer rebuilds of a few milliseconds. No contract changed.

## 0.4.1

After GPT's review of 0.4.0 against the room history and the engine host:
- **The generated module is an installable blueprint** (§4.11): `arts`
  (name → hash), `artObjects` (hash → `Art`) and `blocks: true`.
- **The block mode is part of the room** (§4.9): kept in the room document,
  the history's snapshots, the room package and its hash, and every render
  snapshot. A document without it is an old room.
- **The host publishes art** (§4.9), after a turn is validated and
  committed: one `art` message, then the snapshot or patch. A failed turn
  publishes nothing. First connection and resync resend all the art the
  snapshot names.
- **`artValue`** replaces the node's `value` for art steps (`:art-value` in
  the source), so an `input` keeps `value` for its text.
- Canvas width: bundled rooms are official, so the compiler rejects what
  the checker warns about on her pages (§4.11, §7.1); a boundary case is
  fixed. A `nine` centre must be at least one block in each direction; the
  sign example uses `nine 1 1 1 1`.
- **The host reads art from history** (§4.9): by hash, from the version
  the room was opened at, before it commits a turn; an unresolved art fails
  the turn. The blueprint's `artObjects` serve only the first install.
- **Script art delivery is deferred** (§4.9, §8); block rooms deliver
  literal art first.
- **`Place.cell` gains `anchor`** (§4.10); a move or resize without one
  keeps the node's anchor.
- Acceptance 18: a block room from source to restart and resync, with the
  sign redrawn after install, so the history's art is shown, not the
  blueprint's.

## 0.4.0

- **Default control skins** (§4.6). Each pack ships official skins for
  `button`, `checkbox`, `switch`, `input` and `portal`, with every state
  and a `nine` stretch. A control without a skin takes the pack's; she may
  replace it on any node. Text frames, containers and the rest have no
  default skin. The checker's "skin present" error becomes a pack gate
  check (§7.1). The pack gains `skins` and `page` (backdrop and default
  text colour).
- **A `nine` skin's border is its node's padding**, so a frame never covers
  its text.
- **Layout on the block grid** (§5.2): every box is whole blocks at a
  whole-block position; text is measured with the real font, then rounded
  up; skins follow their node; a canvas places children in blocks; a page
  shows only after its first layout settles, and later reflows move whole
  blocks with the move transition.
- **Block rooms** (§4.9, §4.11): `<template blocks>` switches a room to the
  block vocabulary and block coordinates; other rooms keep the old
  components until rebuilt. Art must arrive before a node names it. The
  room compiler turns `<art>` into `Art`, hashes it and writes the art
  table.
- Acceptance 16 (default skins) and 17 (text grows on the grid) are new.

## 0.3.1

- **Openings** (§5.9.1): sunlight enters through glass or mist, not
  reflecting, whose block beneath is on the `far` plane or which has
  nothing beneath it. A window is glass over far scenery, with no flag.
  Raised by the shader layer implementation: the spike found windows by a
  piece's name.

## 0.3.0

- **Quiet materials** (§4.3). New pattern kinds `boards`, `facets`,
  `pockets` and `hem`. Most of a face is one colour and detail gathers at
  joins and edges; the pack gate checks it (quiet faces, §7.1).
- **Lips replace bevels.** `EdgeRule.bevel` becomes `lip`: the outline
  facing the light is one stop lighter, and the far side gets no dark
  outline. Lips are a painted light mark, left out under the shader layer.
- **Contact shadows replace drop shadows** (§5.1). A piece darkens only
  what it rests on, one block deep, by the pack's `contact` stops.
  `ShadowTable` is removed. Art gains `support` (§4.4): by default its
  bottom edge; hung or pinned art may declare its own runs. Contact reaches
  one block, so recompositing shrinks. Invariant 4 names supports.
- **Light sources stand out.** `LightTable.emit` draws emitting blocks
  lighter in the fallback layer.
- The Warm Cabin colours stay as they are. The author compared them with a
  darker, hue-shifted rule palette and three pixel-art palettes and chose
  the existing ones; the darker palette also broke most text pairings.
- Acceptance 14 (light first) and 15 (contact) are new.

## 0.2.0

- **The block canvas is implemented** (`app/src/render/blocks/`, ADR-0005),
  with playback, effects, transitions, hit testing and reveal in the block
  core. The `Code` line gains the canvas and its development demo.
- **Text frames are native text, covered block by block** (§4.8). Art drawn
  later is drawn again above the text and above any reveal, on a cover
  layer. A long press reveals every frame at the point or of the pressed
  node; covered cells stay on top, so a sticker hides exactly the digit it
  covers (acceptance 7). "Uncovered text" in the reveal rules, invariant 15
  and §7.1 becomes "the uncovered part of a frame".
- **Shade stops** (§4.2): `type:colour:stop` picks one of the colour's 5
  official shades, for material detail drawn by her. Light is computed on
  top. Every pack ramp has 5 shades.
- **Depth planes** (§4.5, §4.9): `depth="far | mid | near"`, default `mid`,
  on art pieces and skinned nodes, for haze and light.
- **The shader layer is the normal look, on by default** (§5.9). It lights
  unlit buffers per pixel every frame, like a Minecraft shader pack; the
  quantized stage B rules become the fallback when it is off. Invariant 2
  now says only its light varies within a block. From the shader spike:
  - four buffers (`albedo`, `geometry`, `optics`, `backing`), lights and
    sky as uniforms, and nine passes (§5.9.1, §5.9.2);
  - painted light marks (bevels, glass glare, liquid glints and foam
    offsets) are left out of `albedo` and kept by the fallback;
  - `ShaderPack` (§5.9.3), with `continuous` sampling by default and
    `block` sampling as an option; day and night come from its sky
    keyframes;
  - smooth light adds no drawing resolution, because light is computed
    from the blocks she places (PRINCIPLES §2.5).
- **Text frames gain `lit`** (§4.8), 0–1, default 1: how much the shader
  light reaches a frame. The reveal stays unlit, above the light. The
  contrast check runs on the lit result across the sky keyframes (§7.1).
- §7.3 gains the shader layer's measurements and limits (4 lights per
  page, tiled buffer rebuilds); acceptance 13 is new.
- Taps on a `tap-area` reach its whole box and report the sheet index
  (§5.5). Stage A keeps each cell's sheet index (§5.1).
- Recompositing works by tiles, near what changed (§5.1, §7.3); playback
  runs one 4-second loop of precomputed tiles (§5.4).
- `EffectType` gains `direction` (§5.10). Acceptance 12 is new.

## 0.1.8

- **Movement is smooth; content changes in steps** (§5.4). Positions
  (transitions, particles, pressed offsets) move smoothly, aligned to
  physical pixels. Frames and palette cycling still change in steps. At
  rest every block sits on the grid (invariant 16).
- **Effects and transitions** (§5.10):
  - Official effect types, made of 3pt blocks, which she plays through an
    `effect` node, with her scripts off too.
  - Platform transitions for every tree change (add, remove, move, redraw;
    undo, redo and restore alike), found by comparing trees. The pack
    chooses them (`StylePack.transitions`).
  - They never block input or take taps, cross-fade under reduced motion,
    and a page holds at most 300 live particles (provisional).
- Acceptance 10 matches the puddle rule of 0.1.7; acceptance 11 is new.

## 0.1.7

- **Room history (ADR-0006, design_patch_log 0.2.1).**
  - A room is the user's own copy of its blueprint, and app updates never
    change it, so the retired-id list and the room compiler's check are
    dropped. Generated ids may now be targeted too.
  - A patch is applied once, when the change is committed. Rooms open from
    a stored version and never replay patches.
  - `applyOverlay` takes any document with `pages` and `arts` (`RoomUi`)
    and carries its other fields over unchanged.
  - `ArtRef` is the room history's object hash. The logic layer turns art
    names into hashes through the room package's art table, so a redrawn
    art piece under the same name shows at once (acceptance 9).
  - "Patch log" is renamed "room history".

- **Text is free; reading is guaranteed.**
  - Text pairings (`textOn`) are recommendations. On her pages, a colour
    outside them, low contrast and art covering text are warnings, never
    rejections. Official content still follows them.
  - A long press reveals any uncovered text frame above her world at 4.5:1
    or better (§4.8, invariant 15). The pack gains `reveal.plate`. Covered
    text stays hidden until the covering art is lifted in arrange mode;
    dropping it back in place changes nothing. Screen readers read all
    text.
  - The author's rule: the platform provides mechanisms; how she uses them,
    hiding text included, is hers.
- **Long press and arrange mode** (§5.5):
  - Long press reveals text and never fires her controls.
  - Arrange mode is entered only from the profile menu. In it, a long press
    on anything other than uncovered text lifts the node and shows what lies
    beneath.
- **Material answers to light:**
  - New active property `surface` (`matte`, `glossy`, `metal`).
  - `LightTable` gives each surface its own response (tint, lift, extra
    shadow), and the shader layer reads the same property.
- **Water and glass in the quantized layer** (§5.1):
  - `reflect` becomes active: mirrored rows with whole-block ripples
    through `ReflectTable`.
  - Liquids get waterline, foam, depth bands and glints (`LiquidRule`).
  - Glass gets glare streaks (`GlareRule`).
  - Glass and mist cover is set per material (`cover`), and a colour may
    override it (`PackColour.cover`).
  - From rendering GPT's studies: glass outlines and glare are opaque; a
    liquid's open outline takes its deepest band; highlights stay above
    reflections; a liquid does not mirror the material it lies on at its
    surface; glass over water shows the water.
  - Water reflection moves out of §8.
- **Rule contents are now defined:** `EdgeRule` and `JoinRule` are spelled
  out. Rounding needs straight edges of 4 or more blocks, and repeating
  sheets continue past their edges (plan_block_world §12).

## 0.1.6

- §4.10 defines the structural patch contract shared with the patch log
  (plan_patch_log): the operations (`add`, `remove`, `move`, `set`, `bind`,
  `text`, `hide`, `art.put`, `art.remove`), explicit and never-reused ids in
  official rooms checked by the room compiler, the `u.` prefix for ids and
  art names patches create, and the pure function `applyOverlay`, which
  reports per-patch results and applies each patch all or nothing.
- "Decorating diary" is renamed "patch log".
- After review of the contract:
  - places in flow containers are relative to a sibling (`after`, `before`,
    `first`, `last`); a missing anchor puts the node last;
  - created ids are `u.<patch id>.<n>`, unique and stable on replay; patch
    ids are globally unique in a format the patch log defines, minted by
    whoever makes the patch;
  - `art.put` on a retired official name fails with `missing-target`.

## 0.1.5

- The pack gate checks text pairings on a block's interior colours (base,
  pattern colours and the first shadow step), not on its edge shades or
  deeper shadows. Those are covered by the page check on the colour actually
  beneath the text. Found with the Warm Wood Cabin references: under the old
  gate, no text could sit on wood.
- Lighting comes in two layers (§5.9), like blocks and a shader pack in
  Minecraft:
  - quantized light, always on, one pack colour per block: shadows, glass
    and light now; water reflection, light beams and day and night next,
    with the reserved properties `reflect` and `beam`;
  - an optional shader layer over the block canvas: smooth light, bloom,
    volumetric beams and realistic water, set by an official shader pack and
    a user setting. It leaves the cells beneath text untouched.
  - Invariant 2 now allows only the shader layer to draw across block edges.

## 0.1.4

- Revised after a third review and the emulator spike:
  - Only controls must have a skin. Text frames rely on what is beneath
    them and are checked by composited contrast.
  - Covering is judged by outcome in every room: art may overlap a control's
    skin but not its label, its focus ring or its hit box, and never covers
    text.
  - The provisional limits carry the emulator numbers (standard and 2-core
    low-spec profiles), with a new per-redraw area of 40×40 blocks. Palette
    cycling must run on the UI side. All limits stay provisional until a
    physical phone is measured.
  - Two acceptance scenarios are added: covering by outcome, and text
    without a skin.

## 0.1.3

- Block properties are a first-class, extensible part of a block type
  (§4.2.1):
  - An official property registry defines each property's kind, range,
    default and status. `thickness`, `opacity` and `light` are active.
    `gravity`, `flammability` and `growth` are reserved for future
    behaviours.
  - Properties belong to the type, the same in every colour and pack.
    Stored structures hold only `BlockRef`s, so new properties need no
    migration.
  - Behaviours act on properties, never on type names. Per-block state is
    reserved for the first behaviour that needs it.
  - She reads properties through `blocks.props(ref)`, and a `tap-area` tap
    reports the block under the finger.
  - Invariant 14 and a content-gate check are added.
- Her world has one resolution:
  - Half blocks are only for official icons in the platform bands. Her art,
    stickers and all decoration use 3pt blocks.
  - Her figure is official pixel art on the 3pt grid.
  - The block size is one platform constant that every system reads.
- An art piece is one thing by declaration. Splitting by connectivity, and
  transforming instead of deleting, are recorded for future behaviours.
  When the user builds, they get the same blocks and rules as her.

## 0.1.2

- Revised after a second review:
  - With her scripts off, her changes reach bundled rooms as structural
    patches. The patches carry art, skins, bindings and template nodes, never
    code. They are stored on the device as a per-room overlay and applied
    before the first snapshot (§4.10).
  - Hit priority runs from platform bands to `me`, then controls and tap
    areas, then art. A `tap-area` over `me` never receives the tap and is a
    checker error.
  - `textOn` accepts a full `BlockRef`, with type-level defaults.
  - A fixed order composes data steps, frames and stacked states, with a
    worked example.
  - Stage A rasters keep each cell's `BlockRef`, its light, and the solid
    block beneath its glass, for stage B.
  - Three acceptance scenarios are added: her change with scripts off,
    variants together, and text pairings.

## 0.1.1

- Revised after review:
  - Every page works with her scripts switched off (ADR-0001). Literal art
    gains data steps and state variants that the renderer switches locally.
    Script art is an optional extra, evaluated for all of a node's states at
    once.
  - A `me` functional block keeps the platform's tap that opens the dialog.
  - Packs declare allowed material–text pairings (`textOn`), and the gate
    checks only those pairs. Pages check the worst composited colour under
    the text.
  - Compositing is split into per-art rasters and per-scene effects, with
    explicit invalidation.
  - Block size is `floor(3 × r)`, and the narrowest column and hit boxes are
    computed over the supported densities.
  - A pack swap keeps saved structures and coordinates, while flow layout may
    reflow.
  - Checks cover English, Simplified Chinese and the pseudo-locale.
  - Two acceptance scenarios are added.
  - Existing rooms are rebuilt, not migrated.

## 0.1.0

- First draft for review (pre-implementation contract):
  - the 3pt block grid with 1.5pt half blocks for icon art;
  - official block types referred to as `type:colour`;
  - data-only style packs with pattern rules, a contrast gate, fonts and the
    navigation bar variant;
  - literal and script art as sheets;
  - free stacking, with shadow, glass and light derived from a height map;
  - functional blocks and text frames;
  - the protocol additions `art` and `size`;
  - checks and provisional limits pending the device spike;
  - the bundled starter layout;
  - the platform bands above her world.
