# Block World: Pixel Blocks as the Visual System

**Type:** Change
**Status:** In progress
**Priority:** High
**Date:** 2026-11-24
**Owner:** fullstack
**Related work:** `docs/decisions/ADR-0004-pixel-block-art-direction.md`, `docs/PRINCIPLES.md`, `docs/SPEC.md`, `docs/design_building_system.md`, `docs/ui/design_visual_system.md`, `docs/ui/design_renderer.md`, `docs/ui/design_navigation.md`, `docs/ui/design_i18n.md`, `docs/in_process/plan_roadmap.md`
---
## Part I — Requester Intent and Use Cases

Source: the author, in conversation on 2026-11-23 and 2026-11-24, after five
rounds of visual studies. The studies are in `local_notes/pixel_test/` (local
and not authoritative).

**Why pixels.** The author compared three styles in AI mockups: pixel art,
journal and paper craft, and soft clay 3D. They liked pixel art and paper craft
best, then chose pixel art. Pixels let her design everything herself: frames,
furniture, backgrounds and more, with a freedom no fixed set of art can match.
The author named two concerns: drawing well may need a strong model with image
checking, and selling art DLC may earn less. The pixel art must be lively and
vivid. The author does not want image-generation models in the pipeline.

**A block is one grid cell.** The UI is built from blocks, as in Minecraft.
One block is one grid cell, 3pt across: the "pixel" of every study. A block is
not a colour. It is a type with a material: wood, stone, brick, wool and so on.
The studies used flat-colour materials only. Textured materials such as wood
grain and stone make pixels look better. The author wants material packs that
can be sold, like Minecraft resource packs.

**All block types are official.** She only places blocks. She never invents
materials or colours. Official work keeps adding block types, and many
materials are enough to build rich things, as Minecraft shows.

**Blocks have their own rules.** Some blocks are more than a different
material: washi tape, a torn paper edge, a die-cut sticker rim, layering. Any
block may carry special rules. Example: wood can catch fire. That example is
future entertainment, not current scope.

**She builds every component.** The platform ships no ready-made visual
components; she makes every component from blocks. Text is the one exception.
It works like a Minecraft sign, but it is not a visible board: it is a
transparent text frame. Its glow, font, outline, colour and style can be set.

**Icons may be finer.** Navigation icons, system icons and stickers (emoji)
may use 1.5pt half blocks, so they stay small and refined. The author worried
that 3pt is not precise enough for them.

**Layers come from stacking.** She builds in 2D, and a component may itself
have several layers. Stacking one component on another creates depth. Flowers,
chairs and similar objects need several layers to look good, so the number of
layers must not be fixed for her. Shadows, overlay and similar effects are
applied automatically from block properties. The GPT mockups have at least
seven layers. The navigation bar and buttons sit on top, the background at the
bottom.

**Colours are curated.** Each material has its own named colours: a good red
in wool differs from a good red in metal. Solid-colour blocks have more colours
than any other material. She picks colours by name, and a style pack decides
their values. The author accepted this proposal on 2026-11-24.

**MVP block list (the author's).**
- Materials: wood, brick, paper, grass, leaves, glass, cloth, metal, paper
  craft, solid colour (two sizes), wool, stone, soil and ice.
- Special blocks: water, fire, light source and others.

The author asked what else should be added.

**Today is hers to lay out.** The platform tells her that Today is an
important place, but its layout is her decision. Service spaces stay stable
through how she is taught and guided, never by system restrictions. Her
freedom always ranks above stability gained by tying her hands.

**Migration.** Everything already built moves to blocks: tokens, base
components, the gallery and the navigation shell's chrome. Old code keeps
working until it is replaced. *(Refined 2026-11-24, see the Track: existing
rooms are rebuilt in blocks, not migrated.)*

**Navigation bar.** The author wants a non-pixel design of the navigation bar
kept for comparison. In that design the bar itself is not pixelated; its
icons may be.

**First launch.** Option B: a pre-built starter layout ships with the app as
the things she brought when she moved in. She changes it afterwards.

**Fonts.** In the studies, the author liked a pixel font for short text and a
rounded font for long text. Paper craft read best with a handwritten font.

**Acceptance signals from the studies.**
- Blocks recreated the pixel Today mockup at about 80–85% of its look.
- A material pack restyled the same structures without touching them.
- A paper-craft Today built from blocks looked convincing to the author.

**Answers on 2026-11-24.** The author accepted the plan author's
recommendations in Part II for three things:
- the additions to the MVP block list (§10);
- the two principle changes (§8);
- the behaviour boundary: behaviours never damage functional blocks or their
  data, and damaged decoration can be undone.

Cost and monetization (pack pricing, the shop, the cost of visual review) are
out of scope for now. Her official character art will be generated by GPT,
then refined by hand or converted to pixels.

**Rooms and logic, 2026-11-24.**
- Existing rooms are not migrated. They are rebuilt in blocks, and the old
  format is deleted.
- The author asked whether a self-designed language could replace JavaScript
  and so avoid the scripts restriction (ADR-0001). The author's position:
  logic blocks, like Minecraft redstone, are not scripts. Whether a player
  or the AI operates them makes no difference to what they are.
- The author asked to record logic blocks in this plan as the follow-up
  after the block world design.

**Properties and alignment, 2026-11-24.**
- Blocks must have properties beyond the visual ones: later gravity,
  flammability and more. They are simple now, but the format must be ready
  for them.
- The author explained the deeper reason for pixels with their earlier
  design of an AI-driven voxel world. Its central lesson is resolution
  alignment: an agent's freedom must match the resolution of its world. The
  whole world shares one resolution. The world is built from physical rules
  that act on materials, not from purpose-built systems.
- The author accepted the plan author's four recommendations from it:
  - **One resolution in her world.** Half blocks are only for official icons
    in the platform bands; stickers use 3pt blocks. This refines "Icons may
    be finer" above.
  - **Her figure** is pixel art on the 3pt grid.
  - **Transform, never vanish:** future behaviours turn blocks into other
    types instead of deleting them.
  - **Parity:** when the user builds, they get the same blocks and rules as
    her.
- The author agreed not to copy "connected voxels form an object" one to one.
  In her world, objects are declared: one art piece is one thing, because
  only her intent changes the world. Splitting by connectivity is kept for
  future behaviours that change matter without her intent.

**Open questions the author raised.**
- How animation stays smooth and good-looking with pixels.
- Whether her code can interact with a single block or a cluster of blocks,
  so she can invent more.
---
## Part II — Plan Author Analysis and Proposed Design

This part is the plan author's (Claude's) analysis and proposal. Anything that
does not cite Part I has not been approved by the author.

### 1. What the studies established

| Study | Result |
|---|---|
| Single objects (bell, lamp, shelf, card, jar), hand, code, hybrid | Hybrid looks best on larger objects. Hand drawing costs grow with area; code costs grow with complexity. |
| Functional Today page (5 variants, states sheet) | Her skins are cheap: 3–5k characters. Layout, wrapping and checks are the hard part, and they are the platform's. The automatic checks passed pages that had visible bugs. |
| Mockup recreation | About 80–85% of the AI mockup's look. A pixel font for short text and a rounded font for long text sit well together. |
| Materials (in-block microtexture A, regional pattern B) | B is consistent on every screen density. A aliases at 1× and 2.625×. Swapping packs keeps the structure intact. |
| Paper craft from blocks | Today: convincing. Her room: about 60–70%. Pack swap alone changes colour and texture, not the shapes (tape, torn edges). 3pt icons are readable from about 30pt; 1.5pt adds visible refinement. |

Model strength mattered more than revision rounds. Self-assessment was
unreliable: a weaker run passed its own checks with visible bugs.

### 2. Concepts

- **Block.** One grid cell, 3pt. An integer number of physical pixels per
  block, chosen per device.
- **Half block.** 1.5pt. Used only for official navigation and system icons
  in the platform bands (refined in Part I, "Properties and alignment").
  Half blocks are solid colours, because no material pattern survives about
  4 physical pixels.
- **Block type (official).** It has four parts:
  1. **Appearance:** material, named colour variants, regional pattern, edge
     and join rules.
  2. **Shape and placement rules:** connects to neighbours, overlays other
     blocks (tape), grows an edge around its cluster (sticker rim, torn
     edge).
  3. **Properties:** thickness, opacity, light emission, and reserved ones
     such as flammable and heavy.
  4. **Behaviour:** reserved. Behaviours are not in the MVP, but the format
     leaves room for them.
- **Sheet.** A 2D grid of blocks.
- **Component.** A stack of sheets she builds. Components stack on components
  in any order.
- **Elevation.** Each placed sheet sits on whatever is below it. Its height is
  the sum of the thicknesses beneath it plus its own. The platform derives
  three effects from height differences and block properties, never from a
  layer index:
  - drop shadows, with their length and strength;
  - glass showing what is beneath it;
  - light falling on its surroundings.
- **Platform bands.** Fixed bands sit above her whole world, top to bottom:
  1. system (dialogs);
  2. navigation (the bar);
  3. her body (navigation doc §4.8).

  Inside her world there is no layer count. A per-cell depth cap protects
  performance; its value comes from the device spike (§9).

### 3. Functional blocks

Behaviour comes from the platform. Appearance comes from the blocks she places
in and around a functional block.

| Block | Behaviour |
|---|---|
| Text frame | Transparent. Platform typesetting, wrapping and hyphenation. Font from the style pack. Colour from text colours. Outline, glow, weight, size steps and alignment. Sizes follow the system text size. |
| Button | Pressed, disabled and focus states; tap target at least 44pt. |
| Input | Text entry and focus. |
| Checkbox, switch | Two states with accessibility semantics. |
| Scroll area | A scrolling region. |
| Image frame | Shows the user's photos and assets. |
| Portal | Navigates to a room or page, through the navigation rules. |

### 4. Style packs

A style pack is data only, with no scripts. It contains:
- each material's named colour values;
- regional-pattern parameters and join rules;
- fonts for short text and long text;
- the navigation bar variant: pixel, or a smooth non-pixel bar with pixel
  icons (Part I).

A pack ships only after the contrast check passes against the worst colour of
every material under text. Packs and new block types are content we produce,
and they can be sold.

### 5. Rendering and animation

- **Rendering.** Mode B (regional pattern, one colour per block). In-block
  microtexture is deferred.
- **System motion is smooth.** Page transitions, sheets, the dialog and
  dragging her body run on the UI thread, with layers offset in physical
  pixels.
- **World animation moves in whole blocks, frame by frame.** She renders new
  frames only when data changes; the platform plays frames, offsets and
  opacity every frame. Palette cycling, dithered fades and particles come
  from block properties.
- **Reduced motion** shows still frames.

### 6. Interaction

Touches reach her script with block coordinates. She knows what she placed
where, so she decides what a tap on a block or a cluster means. Simulations
such as falling sand and spreading fire wait for block behaviours and for the
device spike.

### 7. Checks

These are platform floors, plus an independent visual review, because the
studies showed that automatic checks alone miss bugs.
- every functional block has a skin;
- text stays inside its frame, and long words are split with hyphens;
- contrast against the worst colour under the text;
- tap targets;
- only pack colours are used;
- whole blocks only;
- adjacent data values look visibly different;
- nothing overflows its container.

### 8. Principle and contract changes needing approval

- **PRINCIPLES.md.** The anti-pattern "a service space sacrifices the user's
  familiarity and predictability for personality" is reworded. Stability of
  service spaces comes from teaching and guiding her. The system never
  restricts her layout to enforce it. Platform promises (reminders fire, data
  is saved) are unchanged and unrelated to layout.
- **Sandbox test (§2.2).** Official block types are content we produce, like
  official blueprints. Placing blocks is hers. Inventing materials or colours
  is not open to her by decision (Part I). This is recorded so that later
  audits do not flag it.
- **SPEC "building-material system".** The visual materials and the
  designer's colour, font and radius system become official block types and
  style packs.
- **Building system.**
  - §5: the 48-column fine grid becomes the 3pt block grid.
  - §6: the component list becomes functional blocks plus her block-built
    components.
  - §13 and quality checks: rewritten.
  - Snap granularity per room kind: superseded by blocks.
- **Visual system:** rewritten around block types, style packs and checks.
- **Renderer:**
  - a block-canvas node: sheets, elevation, regional patterns, half-block
    icon layers;
  - touch events with block coordinates;
  - vocabulary changes for functional blocks.
- **Navigation:**
  - the bar comes in a pixel variant and a smooth variant;
  - icons are half blocks;
  - her body band is defined relative to the platform bands.
- **i18n:** fonts come from the style pack. CJK pixel and rounded fonts must
  be licensed for commercial use.

### 9. Sequence

1. The author approves this plan and ADR-0004.
2. **Device spike** (Android emulator and a physical low-end phone):
   - block-canvas rendering at full screen, with depth;
   - frame animation at 60 fps;
   - her script updating a region 10–20 times a second.

   The spike sets the depth cap and the update budget.
3. Write `docs/design_block_world.md`: block types, sheets, elevation, the
   pack format, rendering, functional blocks and checks.
4. Revise the upstream docs listed in §8.
5. Implement the block canvas in the renderer and official pack v0, then the
   starter layout.
6. Rebuild the shell chrome (both navigation bar variants, for the author's
   comparison), Today and her room in blocks. Delete the old components and
   the 48-column canvas; no migration path (Part I).
7. Logic blocks follow as their own plan (§13).

### 10. Proposed MVP block types

The author's list, plus additions marked ★:
- **Natural:** soil, grass, stone, ice, wood (log, planks), leaves, ★sand,
  ★snow, ★flower (small decoration), ★vine.
- **Built:** brick, metal, glass, ★tile, ★plaster wall.
- **Soft:** cloth, wool, ★leather.
- **Paper craft:** kraft paper, dotted paper, grid paper, washi tape, torn
  paper, sticker rim, felt, ★cardboard.
- **Solid colour:** 3pt (and 1.5pt for official icons only), with the most
  named colours (about 32–48).
- **Special:** water, ★stream (falling water, no reflection), fire, light source, ★cloud, ★mist (translucent).
- **Functional:** the blocks in §3.

Colours: 8–16 named colours per material, curated per material (Part I).

### 11. Starter layout

A bundled Today and her room, built from official blocks, presented as what
she brought when she moved in. She edits both afterwards; every change goes
through the decorating diary and can be undone.

### 12. Open questions

- The depth cap and the size of stored block structures (data layer).
- The independent visual review: which model reviews, and when. Cost is out
  of scope for now (Part I).
- Behaviour scheduling and how behaviours undo, for fire and other
  entertainment. The boundary is decided: functional blocks and their data are
  never damaged, and damaged decoration can be undone (Part I).
- Her character art pipeline: generated by GPT, then refined by hand or
  converted to pixels (Part I). Open items are the states her body needs
  (navigation doc §5.6) and keeping her consistent across frames. Her figure
  is pixel art on the 3pt grid (Part I, "Properties and alignment").
- Pack pricing and the shop are deferred (Part I).
- **What edge and join rules can express.** Design §4.3 names `EdgeRule` and
  `JoinRule` but not their contents. This is the block-level smoothing the
  author asked about: seams vanishing between joined blocks, grass edges,
  lighter outer corners, rounded corners by dropping a corner block. To
  settle before pack v0: which neighbours a rule reads (4 or 8), whether a
  rule may leave a cell empty (rounded corners), and how seams between
  different materials look. Decide from drawn results while making pack v0
  and block catalog v0. The output is always one colour per block; image
  interpolation stays off (ADR-0005).

### 13. Follow-up: logic blocks

**Position.** A self-designed text language would not change the store
question. Apple's guideline 2.5.2 concerns downloaded code that adds
features, whatever the language. What lowers the risk is bounded, content-like
data. So the follow-up is **logic blocks**: official blocks that carry signals
and rules, like redstone. They extend building system §8, logic
capabilities.

**Capability layers:**

| Layer | What | Nature | With her scripts off |
|---|---|---|---|
| 1 | Blocks, art with state and data variants, templates | Data | Available |
| 2 | Logic blocks (signals, counters, timers, state machines, comparisons, list counting and sums) using the template expression subset as formulas | Bounded rules (data) | Expected to be available; confirm with Apple (ADR-0001) |
| 3 | JavaScript scripts | Code | Behind the per-platform switch |

**Reuse:**
- the template expression subset (renderer §4.1) as the formula language;
- persisted state and per-turn transactions (data layer) for counter and
  state-machine values;
- durable events and catch-up (building system §9) for timers;
- engine turn semantics for limits and rollback;
- the checker for unconnected ports, cycles and types.

**Still to design:**
- the block set (sources, processors, outputs, list blocks);
- propagation order;
- simultaneous signals;
- loop limits;
- a text form she writes (nodes and wires);
- how the user sees the wiring in arrange mode or her view.

**Sequence.** After `design_block_world.md` is approved. Logic outputs
drive block-world interfaces: art steps, visibility and records. Before any
iOS release that relies on layer 2, ask Apple about layers 2 and 3.
---
## Track

### Art direction studies and block decisions
**Date:** 2026-11-24
**Author:** Claude
**Change:** Five rounds of studies compared hand-drawn, code-drawn and hybrid
pixels; a functional page; a mockup recreation; materials; and paper craft.
They were run by Claude and GPT models. Over the same conversation the author
decided:
- official 3pt blocks with materials and rules;
- she places blocks only;
- 1.5pt icons;
- free stacking;
- curated named colours;
- full migration;
- a non-pixel navigation bar variant for comparison;
- a bundled starter layout;
- service-space stability through guidance.

**Result:** This plan and ADR-0004 were written for approval.
**Next:** The author reviews both. Then the device spike runs, then
`design_block_world.md` is written.
---
### Author approval
**Date:** 2026-11-24
**Author:** Claude
**Change:** The author accepted the recommendations:
- the MVP block additions;
- the two principle changes;
- the behaviour boundary.

Cost and monetization are deferred. Her character art will be generated by
GPT, then refined by hand or converted to pixels.
**Result:** The plan is approved; ADR-0004 is accepted.
**Next:** The block-canvas device spike, then `design_block_world.md`.
---
### Design draft and emulator spike
**Date:** 2026-11-24
**Author:** Claude
**Change:** The author has no physical low-end Android phone, so the spike
runs on the Android emulator, done by GPT on a throwaway branch. The brief is
`local_notes/pixel_test/BRIEF_spike.md`. In parallel, the first design draft
was written with provisional limits: `docs/ui/design_block_world.md` 0.1.0,
In Review. It sits in `docs/ui/` beside the visual system and the renderer.
**Result:** The design is ready for review. Its provisional limits wait for
the emulator numbers and, later, a physical device.
**Next:**
1. The author reviews the design.
2. The emulator results replace the provisional limits where they are
   reliable.
3. The upstream docs (§8) are revised to match.
---
### Review fixes, rebuild instead of migrate, logic blocks
**Date:** 2026-11-24
**Author:** Claude
**Change:** A GPT review of design 0.1.0 found five blocking issues:
- the design relied on her scripts, which ADR-0001 keeps off in the MVP;
- the dialog entry in her room was lost;
- the contrast gate checked every text colour on every material;
- scene effects were cached per art;
- grid counts were computed incorrectly.

It also asked for state delivery, pack-swap wording, real languages and two
acceptance scenarios. The author decided that existing rooms are rebuilt,
not migrated, and asked to record logic blocks. Design 0.1.1 addresses all
of these. Literal art gains data steps and state variants, so every page
works with her scripts off. Block size became `floor(3 × r)`.
**Result:** `docs/ui/design_block_world.md` 0.1.1 is in review. §9 step 6
now rebuilds; §13 records logic blocks as the follow-up.
**Next:**
1. The author reviews 0.1.1.
2. The emulator spike numbers replace provisional limits.
3. The upstream docs are revised.
---
### Second review, design 0.1.2
**Date:** 2026-11-24
**Author:** Claude
**Change:** A second GPT review confirmed the 0.1.1 rounding: the narrowest
column is 106 blocks and every hit box is at least 44pt. It found five more
gaps:
- how her changes reach rooms with scripts off;
- `me` versus an overlapping `tap-area`;
- text pairings per colour;
- the composition order of variants;
- the data carried between the two cache stages.

The author approved fixing all five.
**Result:** `docs/ui/design_block_world.md` 0.1.2 is in review. With her
scripts off, her changes are structural patches stored on the device as a
per-room overlay.
**Next:** The emulator spike numbers replace the provisional limits; then
the author approves the design.
---
### Block properties and resolution alignment, design 0.1.3
**Date:** 2026-11-24
**Author:** Claude
**Change:** The author asked for block properties to be ready for gravity,
flammability and more. The author then explained the deeper reason for
pixels, resolution alignment, and accepted four recommendations drawn from
it (Part I, "Properties and alignment"). Design 0.1.3 adds:
- an official property registry, with `thickness`, `opacity` and `light`
  active and `gravity`, `flammability` and `growth` reserved;
- one resolution in her world: half blocks are only for official icons in
  the platform bands, and her figure is pixel art on the 3pt grid;
- declared identity per art piece, with splitting, transforming and user
  parity recorded for later.

ADR-0004 records the reason and the refinements.
**Result:** `docs/ui/design_block_world.md` 0.1.3. The author treats the
design structure as settled and asked to proceed with §9 step 4.
**Next:** Revise the upstream docs (§8). The building system, SPEC and
PRINCIPLES have no code, so they are revised directly. The visual system,
renderer, navigation and i18n describe code that still runs, so their
affected sections are marked as superseded by the block world design. They
are rewritten when the block renderer lands (§9 steps 5–6).
---
### Third review, emulator results, design 0.1.4
**Date:** 2026-11-24
**Author:** Claude
**Change:** A GPT review of 0.1.3 and the upstream revision, which the author
accepted with these decisions:
- Only controls must have a skin; text frames are checked by composited
  contrast.
- Covering is judged by outcome in every room, her room included.
- Pickers and charts are open needs, each to pass the sandbox test.
- Resolution alignment becomes PRINCIPLES §2.5; the 3pt block stays in
  ADR-0004, which now also points to identity, splitting, transformation and
  user parity.
- **The MVP does not depend on logic blocks.** Official blueprints with
  bundled code carry the MVP; logic blocks stay the follow-up (§13). SPEC
  §12 is updated.

The emulator spike finished its standard phone profile
(`local_notes/pixel_test/spike_gpt-6/results.md`). It recommends Skia for the
block canvas: nearest-neighbour drawing and replacing only changed bitmap
tiles. Release-build numbers confirm the provisional limits (16 sheets, 30
animated pieces at 8 fps, 30% palette cycling) and add a per-redraw area of
40×40 blocks at 10 Hz. The low-spec emulator section of the report is still
empty.
**Result:** `docs/ui/design_block_world.md` 0.1.4 carries the emulator
numbers, still marked provisional.
**Next:**
1. The low-spec emulator results, if they arrive, are checked against §7.3.
2. The author approves the design.
3. Commit the docs on `main`.
4. Implementation (§9 step 5): the block renderer on Skia, pack v0 and the
   starter layout. A physical low-end phone re-measures the limits.
---
### Emulator spike complete
**Date:** 2026-11-24
**Author:** Claude
**Change:** The spike finished the 2-core low-spec emulator profile (release).
Skia measured 52.5 fps with 30 animated pieces, 54.7–56.6 fps scrolling 16
and 32 sheets, and 50.7 fps (lowest second 42) with 30% palette cycling,
during which the JS thread fell to 9 fps. 10 Hz redraws of 40×40 blocks all
became visible.

In release builds the two back ends are close; RN Image even leads in some
cases (16-sheet scroll, palette cycling on the standard profile). The case
for Skia is not raw speed but:
- explicit nearest-neighbour drawing, so blocks stay crisp (RN Image uses
  the platform's default filtering);
- replacing only changed bitmap tiles, which fits the stage A and B caches;
- about 20–40 MiB less memory;
- the best result at 32 sheets on the standard profile (56 vs 45 fps).

RN Image's 13 fps with 30 animated pieces was a development-build result
and is not a reason. At 30 Hz full-screen updates Skia showed higher latency;
that is outside the budget (10 Hz, 40×40).
**Result:** Design 0.1.4 §7.3 carries both profiles. Palette cycling must run
on the UI side, never stepped from JS.
**Next:** Record Skia in a short ADR before implementation. A physical
low-end phone re-runs S1–S6.
---
### Skia decision and block-level smoothing
**Date:** 2026-11-24
**Author:** Claude
**Change:** The author asked why Skia, whether it works on iOS, and how it
relates to the block smoothing discussed earlier. Two kinds of smoothing
were separated: image interpolation (never used for blocks) and block-level
rules that pick each block's colour from its neighbours (joins, edges,
rims). ADR-0005 records Skia for the block canvas on Android, iOS (through
Metal) and the web. §12 gains the open question of what edge and join rules
can express.
**Result:** ADR-0005 accepted at the author's request.
**Next:** The author approves design 0.1.4; commit the docs on `main`; iOS
and a physical low-end Android phone re-run the spike scenarios.
---
### Design approved; work split
**Date:** 2026-11-24
**Author:** Claude
**Change:** The author approved design 0.1.4 and split the remaining work.
Claude owns §9 steps 5–6: block catalog v0, pack v0, the block renderer,
the starter layout, the rebuild, and rewriting the visual system, renderer,
navigation and i18n docs with the code. Storage of her changes (the patch
overlay, the decorating diary and undo) goes to a separate agent, as part of
a wider plan for her data and history. The seam between the two is the
structural patch format (building system §11, Appendix C) and a pure
function that applies an ordered list of patches to a bundled tree before
the first snapshot (design §4.10).
**Result:** `docs/ui/design_block_world.md` is Approved for implementation.
**Next:** Commit the docs on `main`. Then catalog v0 and pack v0, settling
the edge and join rules (§12) from drawn results.
---
### Colour direction, gate fix, two lighting layers
**Date:** 2026-11-24
**Author:** Claude
**Change:** GPT delivered the Warm Wood Cabin references
(`local_notes/art_reference/warm_cabin/`: six material sheets, two scenes,
`palette.md` with 33 materials and 297 named colours). The author found them
too orange; a uniform desaturation looked dusty, so only the orange band was
pulled back, at half strength. Pack v0 starts from that palette; colours stay
adjustable because her structures hold names only.

Two design changes (0.1.5):
- The pack gate checks text pairings on a block's interior colours only;
  under the old wording no text could sit on wood.
- Lighting comes in two layers: quantized light, always on and one colour
  per block, and an optional shader layer like a Minecraft shader pack
  (smooth light, bloom, volumetric beams, realistic water). The author asked
  for the Minecraft shader look.
**Result:** Design 0.1.5; ADR-0004 and ADR-0005 notes.
**Next:** Block catalog v0 and pack v0 as data in the block module; then the
renderer's base (quantized light). The shader layer follows, after a
performance spike.
---
### Patch contract with the patch log
**Date:** 2026-11-24
**Author:** Claude
**Change:** The data agent's `plan_patch_log.md` (on `main`) asked to agree
the structural patch operations, per-patch results with no partial
operations, and stable ids. Design 0.1.6 §4.10 now defines them: nine
operations, explicit never-reused ids in official rooms checked by the room
compiler, the `u.` prefix for what patches create, and the pure function
`applyOverlay`. Pins and patch metadata stay with the patch log. The block
world design's "decorating diary" is renamed "patch log" here; other docs are
renamed by the patch log work.
**Result:** Contract ready for the patch log side to review.
**Next:** The patch log agent reviews §4.10. This side implements
`applyOverlay` and the compiler's id check with the renderer.
---
### Block core: catalog v0, pack v0, stages A and B, overlay
**Date:** 2026-11-25
**Author:** Claude
**Change:** New module `app/src/blocks/`, pure logic with tests (54):
- Grid functions (§4.1), the property registry and block catalog v0. There
  are 33 types with GPT's ids and colour names. `cloud` is solid; only
  `mist` is see-through.
- Pack v0 "Warm Cabin" with the pulled-back palette. Its text pairings are
  derived by the gate (`scripts/derive-pairings.ts`), so the gate passes.
- Stage A (variants, stretch, pattern, edges, joins, rim, torn edge,
  overlay), stage B (height map, shadow, glass, light) and `applyOverlay`.

The open question in §12 is answered in code, pending the visual review:
- **Edges.** A rule shades from 4 or 8 neighbours, with light from the
  top-start. Rounding drops a corner block only where two straight edges of
  4 or more blocks meet. At 3, small pieces such as 3×3 swatches became
  crosses.
- **Seams.** A connected type draws its seam on the side away from the
  light. The default is soft.
- **Tiling.** A sheet that repeats along an axis continues past its edges,
  so tiled walls and floors get no outline at the page edge.
- **Scene tables.** Shadow, glass and light are small tables: a tint with a
  mix per depth step, cover amounts, and quantized light levels. Colours
  are mixed in OKLab.

Gaps found:
- Light text (`paper`, `honey`) passes on almost no material, so dark wood
  cannot carry text directly.
- The paper colours (ivory, vanilla, cream) nearly vanish on light plaster
  walls.
- Water over wood reads grey at the glass mix 0.4.

Review images: `local_notes/pixel_test/showcase/` (`scripts/render-blocks.ts`).
**Result:** Milestone 1 code; not committed. Design docs untouched.
**Next:** An independent GPT visual review against the references, then the
author's look. Then Skia (milestone 2).
---
### Free text, long-press reveal, surfaces, water and glass, design 0.1.7
**Date:** 2026-11-25
**Author:** Claude
**Change:** After seeing the first renders, the author decided:
- **Text.** Any text colour on any block is allowed. Low contrast and
  covered text are warnings, not rejections. In exchange, a long press
  reveals any text at 4.5:1 or better. The author's rule: the platform
  gives mechanisms, and how she uses them (hiding a clue, a quiet label) is
  hers. The reveal therefore applies to all text alike.
- **Arrange mode.** It is entered only from the profile menu (option B of
  four; the others were the header row, her dialog and the dock), so that
  long press is free for reveal. In arrange mode, a long press on anything
  but text picks it up.
- **Surfaces.** Materials answer light by what they are. The new property
  `surface` (matte, glossy, metal) drives a per-surface light response, the
  quantized counterpart of a Minecraft labPBR material pack. The shader
  layer reads the same property.
- **Water and glass** are made convincing in the quantized layer, from
  techniques in well-made 2D games:
  - waterline, depth bands, shore foam and glints;
  - mirrored reflection with whole-block ripples;
  - diagonal glare on glass;
  - cover set per material.

  The shader layer adds refraction and smooth waves later.

Docs updated: design 0.1.7, building system 0.12.0 (§13, §14), PRINCIPLES
§2.1 (the readability floor is kept by a mechanism), SPEC validation layer,
and a pending note in navigation §5.5.

Follow-up the same day: covered text is not revealed by a long press; it
shows when the user lifts the covering art in arrange mode, and dropping it
back leaves no patch. Sub-pages get the profile button at the top end,
opposite the back button. The user may arrange her room too, without pins
or preferences; she may keep, comment on or move back what the user
changed, so it stays entirely hers (SPEC).

Left open:
- a GPT reference sheet for water and glass in the Warm Cabin palette.
**Result:** Design 0.1.7 written, then implemented in the block core
(65 tests). GPT's water, glass and light study (`warm_cabin/07`–`09`,
`water_glass_rules.md`) supplied the values; its re-derived 128 colour
ramps were not taken, because their luma-based pull-back greys the palette,
the look the author rejected. Rebuilding its scenes from blocks showed
three gaps, now rules in §5.1:
- Puddles and tanks mirrored the floor or wall they lie on.
- Glass at cover 0.18 was invisible: outlines and glare are now opaque.
- Glass over water showed the wall instead of the water.

The tap stream still mirrors its pipe; falling water is left for later.
**Next:** The GPT visual review of the block core renders.
---
### Room history replaces the patch log
**Date:** 2026-11-25
**Author:** Claude
**Change:** The data agent replaced the replayed patch log with a room
history of content-addressed snapshots (ADR-0006, design_patch_log 0.2.1;
both uncommitted on `main` at the time). Design 0.1.7 §4.9–§4.10 follows:
- **No more replay.** A room is the user's own copy, so the retired-id list
  and the generated-id restriction are dropped. A patch is applied once, at
  commit.
- **Shared document shape.** `applyOverlay` takes any document with `pages`
  and `arts` and passes the other fields through.
- **Art identity.** `ArtRef` is the history's object hash. Art names become
  hashes through the package's art table, so redrawn art shows at once.

Two conflicts were sent back to the data side:
- **Her room.** Their doc makes it not editable by the user. The author
  decided today that the user may arrange it, without pins.
- **Long press.** Their doc uses it for provenance, but here it reveals text
  and, in arrange mode, lifts things. Provenance is proposed for the
  selection in arrange mode instead.
**Result:** Design and `overlay.ts` updated (67 tests). The links to
ADR-0006 and design_patch_log resolve once those files reach `main`.
**Next:** The data agent aligns the two conflicts; the GPT visual review.
---
### First GPT visual review applied
**Date:** 2026-11-25
**Author:** Claude
**Change:** GPT judged the pond and the rose glass on target. It ranked the
fixes: the light study, then falling water and the puddle, then wall
noise and paper. Applied:
- **Ice.** As a see-through block, it skipped the light lift. Lit glass
  and ice now lift their own shade before being seen over what lies
  beneath. Ice no longer reflects; a cube mirroring the wall looked wrong.
- **Falling water** is a new block type, `stream`. It shares water's
  colours, has no reflection, and its vertical fibre cycles downward.
- **Pack data:**
  - wool `cluster 2`, metal and ice `stripe 5`, plaster noise 0.05;
  - ice cover 0.72, mist cover 0.34, `water:brook` cover 0.68;
  - new ramps for `planks:maple` and `torn:apricot`, so they separate from
    oak and sand.
- **Scenes:**
  - The light study puts five materials around the candle on a cocoa wall.
    The pink halo became a warm brown one.
  - The room's paper sits on dark wood boards; the desk has legs; the lamp
    has a dark cap.
  - The fish are 8×5 with an eye; the jar has shoulders; mist is in
    staggered short segments.

Text stays as GPT advised for v0: ink on light paper or plaster signs, and
cocoa paint signs for light text.
**Result:** 68 tests. The stream type is catalog content; plan §10 gains it.
**Next:** The author's look at the renders, then a commit and milestone 2
(Skia).
---
### Smooth movement, effects and transitions, design 0.1.8
**Date:** 2026-11-25
**Author:** Claude
**Change:** The author wants effects and smooth movement ("jumping block
by block does not look good"). Design 0.1.8:
- **Movement is smooth, content changes in steps.** Positions move
  smoothly, aligned to physical pixels. Frames and palette cycling still
  step, as pixel art does. At rest, everything sits on the grid. A moving
  block is still one 3pt block, so motion adds no second resolution
  (PRINCIPLES §2.5).
- **Effect types are official, made of blocks.** She plays them through
  an `effect` node; by the sandbox test her script art (10 redraws a
  second) cannot do particles.
- **Transitions are the platform's**, for every tree change. The cute
  direction is recorded on the roadmap (`914febc`), and the exact styles
  are still to be designed with the author. Packs name them.
- **Weather and ambient effects** (rain, leaves, fireflies) stay with the
  block behaviours; glow and bloom stay with the shader layer.
**Result:** Design 0.1.8.
**Next:** Milestone 2: the Skia canvas, with transitions and particles.
---
### Block canvas, review fixes and the atmosphere direction, design 0.2.0
**Date:** 2026-11-25
**Author:** Claude
**Change:** Milestone 2, first half: the Skia block canvas runs on Android
and the web (tiles, cycling on the UI thread, transitions, particles, taps,
reveal). A GPT review found six problems; a GPT coding agent fixed them and
Claude reviewed the fixes:
- Claude had moved text into Skia so stickers could cover it, departing
  from ADR-0005 without asking; Chinese then failed on the web. Text is
  native again, and a cover layer redraws later art's cells above it. The
  same layer keeps a covered digit hidden during reveal, replacing a 50%
  coverage threshold that broke acceptance 7.
- Whole-page recompositing on every move (about 90 ms on desktop) became
  per-tile recomputation near the change (0.6 ms).
- Frame steps at 6 and 12 fps, current-frame taps and covers, and taps on
  empty tap-area cells were fixed.

The author found the demo flat and ugly and set a direction: atmosphere
like REPLACED, Summer Catchers, Lacuna, Spiritfarer, Planet of Lana, Hoa
and Sky. GPT concept art
(`local_notes/art_reference/atmosphere/`) showed hue-shifted ramps,
contact shadows instead of drop shadows, rim light and calmer patterns.
Its "shader" images were a 2D filter, and the author pointed out that a
Minecraft shader pack lights the scene from data in real time. Decisions:
- One set of view rules for every page, Today included.
- The shader layer is the normal look, on by default, off for battery or
  low-end phones; quantized light becomes the fallback.
- Shade stops (`type:colour:stop`) let her draw material detail; light is
  computed on top. Reason: freedom matches the world's resolution
  (PRINCIPLES §2.5), and a stop adds no colour.
- Depth planes (`far | mid | near`) are explicit, because height measures
  relief, not distance.
**Result:** Design 0.2.0. A GPT coding agent builds a shader spike in
`app/src/dev/shaderSpike/` (brief: `local_notes/pixel_test/BRIEF_shader_spike.md`).
**Next:**
1. The spike report sets the shader passes and the buffer contract; Claude
   records them in §5.9 for approval.
2. New pack ramps, contact shadow, rim and pattern rules from the concept
   art, as a design change.
3. Milestone 2's second half: protocol, compiler, functional blocks and
   text layout.

### Shader spike and the shader contract

**Date:** 2026-11-25
**Change:** A GPT coding agent built the spike in `app/src/dev/shaderSpike/`
(report: `local_notes/pixel_test/shader-spike/REPORT.md`). Round 1: all
passes at about 60 fps on desktop Chrome and the standard emulator, 35–42
on the low-spec emulator; rebuilding every buffer on a lamp move costs
17–25 ms, so rebuilds must be tiled. Round 2 compared light per pixel,
per block, and per block in 3–8 steps, with painted light marks on and
off. The three ran alike in frame rate. Claude recommended per block for
crisp edges; the author chose continuous light because it looks better and
matches the references (Sky, Spiritfarer, Minecraft shader packs). Decisions:
- `continuous` sampling by default, `block` kept as a shader pack option.
- Painted light marks are dropped from the shader layer's albedo; they
  fought the moving highlight as a second edge.
- Text is not exempt from light: a frame's `lit` (0–1) says how much light
  reaches it, and the reveal keeps it readable (mechanism, not usage).
**Result:** Design §5.9 records the buffers, passes and `ShaderPack`.
**Next:**
1. The materials design change (ramps, contact occlusion, rim, patterns),
   tuned under the shader layer; it must also counter the softer block
   edges of continuous light.
2. Milestone 2's second half: protocol, compiler, functional blocks and
   text layout.
3. Implement the shader layer in `app/src/render/blocks/` from §5.9, with
   tiled buffer rebuilds.

### Materials: quiet patterns and contact shadows

**Date:** 2026-11-25
**Change:** Claude fitted a hue-shift rule to GPT's 17 atmosphere ramps
and derived ramps for every catalog colour; a second study snapped them to
Resurrect 64, Apollo and Vinik24 (`local_notes/pixel_test/materials/`).
The author compared the same room in all five and chose the existing v0
colours. GPT's review favoured the darker rule palette, but found that it
dropped 391 of 530 passing text pairings below 4.5:1. Conclusion: the demo
looked flat because of busy per-block patterns, hard diagonal shadows and
missing light, not its colours. GPT also noted the lamp did not read as the
brightest thing in the room.
**Result:** Design 0.3.0: quiet pattern kinds with a pack gate, lips
instead of bevels, contact shadows from declared supports, and an emitter
lift. Fonts stay open (serif titles vs the rounded pack fonts), to be
decided from samples.
**Next:**
1. Implement 0.3.0 in the block core with the Warm Cabin pack retuned
   (pattern sizes from the reference art), shade stops and depth planes;
   rebuild the demo as the dusk room; render before and after.
2. Milestone 2's second half: protocol, compiler, functional blocks and
   text layout.
3. The shader layer in `app/src/render/blocks/`.

### Block rooms: default skins, layout, protocol and compiler

**Date:** 2026-11-25
**Change:** Milestone 2's second half connects her rooms to the block
canvas. The author asked for official default skins for controls, so a
page needs no drawn buttons first; she may replace them. The author also
confirmed that text frames stay transparent: a sign is her art used as a
container's skin, stretching by the rule she declares. GPT is building the
shader layer meanwhile (brief: `local_notes/pixel_test/BRIEF_shader_layer.md`);
its window question became design 0.3.1 (openings: glass over far
scenery).
**Result:** Design 0.4.0: default skins, layout on the block grid, block
rooms in the protocol and the room source. GPT reviewed it against the
room history on main and the engine host; design 0.4.1 adds the blueprint
art objects, the persisted block mode, host-published art with resend on
resync, and `artValue`.
**Next:**
0. Branch `feat/block-rooms` from the committed design and merge main there
   for the room history. Integrate it into `feat/block-world` after the
   shader work is committed.
1. On `feat/block-rooms`, wire literal art through the room compiler, protocol,
   host and history. Preserve canvas anchors in structural moves. Exercise
   acceptance 18 with the real compiler, installed history and engine: redraw
   A as B, reopen, recover B on cache loss, and reject a failed turn atomically.
   Keep `render/blocks/`, shader sources, demo scenes and package dependencies
   in the shader worktree. Full-page drawing follows integration.
2. The renderer draws block rooms on the canvas: layout, skins, functional
   blocks, text frames; the Warm Cabin default skins (official art).
3. Arrange-mode lift, increased-contrast reveal, the §7.1 checker.

### Shader layer and block rooms integrated

**Date:** 2026-11-25
**Change:** Two GPT coding agents worked in parallel. The shader layer
(design 0.4.2) was reviewed twice: round 1 looked right but dropped to 27
fps on the standard emulator with 150–220 ms drag lag; round 2 removed
per-frame work (an idle particle recorder, whole-page ripple shading),
moved the lamp drag to the UI thread and split `BlockCanvas`. The spike's
60 fps did not reproduce on the same emulator; side by side, production
ran at 107% of it, with 20–36 ms drag. Block rooms were built on
`feat/block-rooms` with main's room history merged, and passed acceptance
18. Claude merged both into `feat/block-world`. The docs gate had passed on
that branch only because it compared against a stale `origin/main`; against
`main` it listed 22 files whose owning docs had not changed, now fixed.
**Result:** Design 0.4.3; renderer 0.3.6, isolated engine 0.1.6, room
history 0.3.1, navigation 0.3.4. 344 of 345 app tests pass (the known
CRLF token test fails); the release Android export has no development
module.
**Next:**
1. The renderer draws block rooms on the canvas: layout on the block grid,
   skins, functional blocks, text frames; the Warm Cabin default skins.
2. Arrange-mode lift, increased-contrast reveal, the §7.1 checker.
3. Milestone 3: Today and her room rebuilt as block rooms.
4. Run the docs gate with `--base main` while `origin/main` lags.

### Night text: ink keeps its colour

**Date:** 2026-11-26
**Change:** The first block pages (`feat/block-pages`, uncommitted) showed
labels unreadable at midnight: ink glyphs were multiplied by the light,
turning dark red on a dark blue page, and frames with `lit` below 1 left
bright plates beneath them. Three rounds of side-by-side renders on Chrome
and the standard emulator compared: a sky floor; light text that switches
on per frame (lost in lamp pools); and, with untinted glyphs, ink alone, a
floor raised to 3:1 (#D1E3FF, which reads as an overcast day), ink with a
1 px paper outline, ink with a soft halo, and paper with an ink outline
(best at night, about 1.2:1 at noon). No variant reaches 4.5:1 everywhere
at night without losing the night. The author chose ink alone by default,
with the outline as her option.
**Result:** Design 0.4.4: `lit` defaults to 0 and weights only the glyphs;
`outline` is drawn in eight directions; `ShaderPack.skyFloor` (Warm Cabin
#687A9E); contrast at the darkest light is advice, the reveal and the
increased-contrast setting are the floor; the page canvas fills the
visible page.
**Next:**
1. Implement 0.4.4 on `feat/block-pages`, then merge it into
   `feat/block-world` with the renderer protocol update for `tap`.
2. Arrange-mode lift, increased-contrast reveal, the §7.1 checker.
3. Milestone 3: Today and her room rebuilt as block rooms.
4. Deferred: under the shader layer at noon, eight recommended light-on-dark
   pairs of Warm Cabin (`paper` or `honey` on humus, wine, plum, inkblue,
   cocoa) fall to 2.8–3.8:1, because noon lights dark materials above
   their pack colour. Lowering noon `daylight` to 0.42 with a yellower sun
   passed them but turned noon olive and dimmer than morning, so it was
   reverted. Retry keeping the sunlight colour and a noon that is not
   dimmer than morning; failing that, mark the pairs large-text only.
5. Inner `scroll` regions drag at about 8 fps on the standard emulator
   (page scroll is native, about 46 fps): each step goes through React
   state and recomposites tiles. Move the inner offset to the UI thread
   like the page offset.

### Arrange mode, increased contrast, design for movement and the sky

**Date:** 2026-11-27
**Change:** On `feat/block-arrange` a GPT agent built the increased-contrast
reveal, arrange mode (lift, drop, commit as the user's change, undo) and a
faster inner scroll (8 to 43 fps where the region needs no shared light),
and proposed where the page checker runs. Claude's review found seven
issues (no drop into an empty container, a header row on native sheets,
pixel readback during render, plates flashing during animations, arrange
mode surviving navigation, an undismissable menu, notes only liftable by
their border); all were fixed. The author decided: generated list items
lift their list; skinned frames lift from anywhere; screen-reader users ask
her to rearrange instead of a move gesture; any node may `follow` another
and followers move with it, also in arrange mode; glass with nothing of
hers behind it shows the sky; lamps can follow the time through bindings.
Three Today sketches (corkboard, desk, chalkboard) were built as real block
rooms; the author chose the desk. A window-light spike replaced the flat
sunlit squares with beams; a second round (sunlight on the page from behind
the viewer, a bright window, longer beams, glow toward the viewer) is in
progress.
**Result:** Design 0.5.0, building system 0.13.1, navigation 0.3.6, i18n
0.2.5. `follow`, `$sky` bindings, the default sky and lamps fading by day
are designed but not built.
**Next:**
1. Pick the window-light look; write §5.9 sunlight; build it with the
   default sky.
2. Build `follow`, moving together and `$sky` bindings.
3. Build the page checker as §7.1 now places it.
4. Milestone 3: the desk Today, after the author's Figma reference.
5. Still open: noon contrast for eight pairs; inner scroll on pages with
   shared light; a row cutting a wrapped text frame short.

### Window light, moving together and the sky in bindings

**Date:** 2026-11-27
**Change:** The author chose the window-light look from the spike's second
round: beams and pools, a bright window, and a glow toward the viewer on
top of bloom; sunlight from behind the reader and its leaf shadows stay
off (the leaves kept an idle page redrawing). A GPT agent built it on
`feat/window-light` (`837ca46`); Claude's review found no blocking issue.
At the brightest light every label on the desk and the practice board
reads at 7.0:1 or better; "Next round" measures 2.7:1 on its darkest
stroke at 18:00 with or without the halo, its button's own colours. On
the standard emulator every scene and sampling mode stays within 10% of
the previous build, and an idle desk presents no frames. After sunset the
direct sun is now 0; the faint blue moonlight of the old keyframes is
gone. A second agent built `follow`, moving together and `$sky` bindings
on `feat/follow-sky` (`a49b414`). Its stop question, followers placed by
flow containers, was settled with the author: they stay in place and
never block the drop; canvas followers move in the same patch.
**Result:** Design 0.5.2, building system 0.13.2, renderer 0.3.8,
isolated engine 0.1.7. `feat/block-world` is at `a49b414`.
**Next:**
1. Starter Today and her room in blocks (`feat/starter-rooms`, a minimal
   version that proves the platform; the art is not final).
2. Shell chrome for block rooms: the page drawn to the top with the title
   and profile floating above it, and the pixel and smooth navigation
   bars (§5.8), designed before code.
3. Build the page checker as §7.1 places it.
4. Lamps by day (§5.9.4, a lamp's cast light fading as daylight rises) is
   designed but not built.
5. Still open: noon contrast for eight pairs; inner scroll on pages with
   shared light, glass, mist or `follow`; a row cutting a wrapped text
   frame short; a follower's offset when the pivot lands where a label
   wraps at an unmeasured width.

### Starter Today and her room, first version

**Date:** 2026-11-27
**Change:** Claude rebuilt the bundled Today and her room as block rooms
(`feat/starter-rooms`): Today on the chosen desk scene with a progress jar,
checkbox tasks and an add sheet; her room with a plant that grows when
watered. The detail page of the old Today is gone. The shell's routed
tests now open block pages under Jest (Skia and Reanimated stand-ins, a
screen reader's activation of block controls). On the web a block input's
Enter now submits. The author judged the art below the Home sketch and
noted that the shell chrome (a thick header row, the old navigation bar)
does not suit block rooms; this version proves the platform and will be
replaced.
**Result:** Design 0.5.3, i18n 0.2.6. `feat/block-world` merges into
`main`.
**Next:**
1. Shell chrome for block rooms, designed before code.
2. Official art for Today (from the Home sketch) and her room (2–3 drafts).
3. The MVP loop end to end, starting with the design of her mind and
   memory. The product layer ships as a prototype first and is refined
   later.

### Shell chrome for block rooms, written for review

**Date:** 2026-11-27
**Author:** Claude
**Change:** Navigation §5.10 sets the chrome around block pages. The page is
drawn from the top of the screen; the title, the profile button and the
back button float in a top band that takes no rows, with their own contrast
(an outline or glow), and the status bar follows the lit art beneath. The
covered blocks reach her as `$chrome.top` and `$chrome.bottom`, as
information; the checker warns about functional blocks under a band. The
`pixel` and `smooth` bars share §5.4's geometry; a development switch
compares them. The bands stay unlit.
**Result:** Navigation 0.4.0 and block world 0.5.4, the section in review.
**Next:** The author reviews §5.10. Once approved, GPT builds it; concept
images for the official art are made alongside.

**Review, same day.** A GPT review found four gaps, all accepted: a bound
`y` cannot compile and fights arrange mode, so `y-from="chrome"` and
`clear="chrome"` replace it; `$chrome.top` is measured from the title at
rest, since two title lines exceed 52; both bars share §5.4's 64 frame and
only the pixel skin aligns to blocks inside it; the pack gate checks the
active icon over what it is drawn on. The author approved §5.10 the
same day; GPT builds it.

### Shell chrome for block rooms, built

**Date:** 2026-11-28
**Change:** GPT built navigation §5.10 on `feat/shell-chrome`. Block pages
are drawn from the top of the screen under a floating top band; `$chrome`
reaches bindings (script art waits for its delivery); `y-from` and
`clear` place clear of the band; both bars share one frame; a development
setting switches them; Warm Cabin ships placeholder chrome art. Claude
removed a compatibility shim for the first block Today (the prototype has
no installed users) and merged into `main`. Round-2 concept images chose
A1 (Today, morning arched window), C1 (her room, botanist's attic) and the
pixel bar as the direction for the official art.
**Result:** Navigation 0.5.0, block world 0.5.5, renderer 0.3.9, isolated
engine 0.1.8, patch log 0.3.2, i18n 0.2.7, visual system 0.3.3.
**Next:**
1. Official art for Today and her room from A1 and C1, side view, with
   the whole scene placed consistently against the band.
2. On a phone: the native status bar, the bar variants, and whether the
   band should let drags through.
3. The design of her mind and memory, then the MVP loop end to end.
---
### Light sources she shapes
**Date:** 2026-12-11
**Author:** Claude
**Change:** Before re-recording the demo's night, the author asked what lights exist. Only point lights from `glow` (radius 6) and `fire` (radius 4), scaled by Warm Cabin's `reach` of 7, at most 4 a page, each one point at its emitting cells' centre, fading as `(1 − smoothstep)²`: brightly lit only about 10 blocks around it. Windows give no light after sunset. A tall page cannot be lit, so the new night advice (plan_agent Track, 2026-12-10) could send her adding lamps that do not help. The author asked for engine-style lights she adjusts: shape, reach, bright core, falloff. Drafted design_block_world §5.9.5: a `light` on the placed piece, like `depth` (block properties stay the type's, §4.2.1); `point`, `spot` and `area`; pack limits on reach and strength; colour, the sun and windows stay as they are; defaults reproduce 0.6.1.
**Result:** Approved by the author; design_block_world 0.7.0.
**Next:** The author reviews §5.9.5; then the shader, the fallback, her view, her manual and the advice wording; then the demo is recorded again.
---
### Light sources built
**Date:** 2026-12-11
**Author:** Claude
**Change:** Built §5.9.5. Template props have no object kind, so she writes the light as flat props on the piece, `light="spot"` with `light-reach`, `light-core`, `light-falloff`, `light-strength`, `light-aim`, `light-cone` and `light-edge`, each bindable; the node carries them as one `light` spec. `blocks/lightSpec.ts` resolves and clamps it and holds the falloff, cone and area origin that the shader, the CPU sampler and stage B share. Her view's relations list each light as resolved and whether it lights or only glows; a value past its range is a `light-range` warning; the night advice now says how to shape light. The components chapter of her manual lists the props every component takes once, as the light props pushed it past 4 KB.
**Result:** Tests pass. In the browser, a lamp set as a spot casts a cone, and a reach of 96 with a large core lights the top of Today; with no light set it looks as before.
**Next:** Record the demo again; the docs (design_block_world §5.9.5 syntax and status, design_her_view §4.2 and §4.4) on command.
---
### Light sources documented
**Date:** 2026-12-12
**Author:** Claude
**Change:** After review fixes (worklet helpers, one light pick shared by the shader and her view, the fallback's shaped light from the whole piece), the demo's night was recorded with area lights.
**Result:** design_block_world 0.7.1 (§5.9.5 built, its syntax, the pick and the fallback), design_renderer 0.3.10 and design_isolated_engine 0.1.9.
**Next:** The light worklets on a phone, in the WD pass.
