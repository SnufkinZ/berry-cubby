# Block World Changelog

Source: [design_block_world.md](../ui/design_block_world.md)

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
