# ADR-0004: Official pixel blocks with materials as the visual system

**Status:** Accepted
**Date:** 2026-11-24
**Deciders:** project author (human), with Claude
**Related:** `docs/in_process/plan_block_world.md`; `docs/PRINCIPLES.md` §2.2; `docs/SPEC.md` (building-material system); `docs/design_building_system.md` §5, §6, §13; `docs/ui/design_visual_system.md`; `docs/ui/design_renderer.md`; `docs/ui/design_navigation.md`

## Context

The product's promise is that she builds the user's rooms and small apps. The
current design gives her a fixed set of official visual components, styled
through token names. With that design she can arrange things but cannot
create new visuals. The author wants a style that lets her make everything
herself. The author also does not want image-generation models in the
pipeline.

The deeper reason is **resolution alignment**, a lesson from the author's
earlier design of an AI-driven voxel world: an agent's freedom must match the
resolution of the world it acts in. If it does not, the agent can imagine
anything but can do only what the world's ready-made pieces allow. Fixed
components are that misalignment. Blocks give her world one resolution that
matches what she can imagine and build. Every part of the world uses that
resolution, so no part is finer or coarser than another.

In November 2026 the author compared three AI mockups (pixel art, journal and
paper craft, soft clay 3D) and chose pixel art. Five rounds of studies with
Claude and GPT models followed; their results are in
`local_notes/pixel_test/` (local) and summarised in the plan:

- Code-drawn and hand-drawn pixels can build working, adaptive pages.
- Blocks with materials reached about 80–85% of the pixel mockup's look.
- A material pack restyles the same structure without touching it.
- Paper craft can be built from blocks, but the result is a distinct pixel
  version of paper craft rather than the original look.

## Options considered

### Option A — Hand-drawn style with official components (the current design)
- Pros:
  - The highest aesthetic ceiling, from artist-made assets.
  - It needs no change to the existing docs.
- Cons:
  - She can only arrange assets; "she invents your interface" shrinks.
  - Every asset needs an artist.
  - She cannot produce matching hand-drawn art without image generation.

### Option B — Image-generation models produce her visuals
- Pros:
  - Rich detail at once.
- Cons:
  - The author rejects it.
  - Results are inconsistent between states, sizes and frames.
  - A cloud cost is paid for every variant.
  - Bitmaps do not stretch, change state or follow data.
  - Copyright risk.

### Option C — She draws colours pixel by pixel or with drawing code
- Pros:
  - Unlimited expression.
  - Proven feasible in the studies.
- Cons:
  - Quality depends heavily on the model.
  - Style packs cannot restyle raw colours.
  - Consistency and contrast are hard to guarantee.
  - She spends many tokens per object.

### Option D — Official 3pt blocks with materials and rules; she places them (chosen)
- Pros:
  - Consistency comes from official block types and curated named colours.
  - Packs restyle every structure.
  - Placing blocks is cheaper than drawing.
  - Blocks can carry rules and behaviours.
  - The model matches Minecraft, which users already understand.
- Cons:
  - The ceiling is lower than hand-drawn art, especially for soft shadows,
    curves and fibres.
  - It brings a game-like feel.
  - Every visual doc and the renderer must be rewritten.
  - We must keep producing block types.

### Option E — Soft clay 3D
- Pros:
  - A premium, toy-like look.
- Cons:
  - Character animation and asset costs are the highest of all options.
  - She cannot build in it.

### Option F — In-block microtexture (a texture inside each 3pt block)
- Pros:
  - Finer grain on high-density screens.
- Cons:
  - It aliases at 1× and 2.625× density.
  - Two pixel scales mix on one screen.
  - The studies showed no gain at page size.

## Decision

Option D. The UI is built from official blocks:

- **Blocks.** One block is one 3pt grid cell with an integer number of
  physical pixels.
- **Block types.** Each official block type has a material, named colour
  variants, shape and placement rules, properties, and reserved behaviours.
- **What she does.** She only places blocks, stacks sheets and stacks
  components.
- **Effects.** Shadows, transparency and light are derived from block
  properties and elevation.
- **Text.** Real fonts in a transparent text frame.
- **Icons.** Navigation and system icons may use 1.5pt solid half blocks.
  They are official and drawn only in the platform bands, outside her world.
  *(Refined 2026-11-24: stickers moved to 3pt blocks, so her world keeps one
  resolution.)*
- **Her figure.** Official pixel art on the same 3pt grid as her world.
- **Properties.** Block properties come from an official, extensible
  registry. Behaviours act on properties, not on block types.
- **Identity and matter.** One art piece she places is one thing. Future
  behaviours split a piece by connectivity, transform blocks instead of
  deleting them, and the user builds with the same blocks and rules as her
  (design_block_world §4.5, §8).
- **Principle.** Resolution alignment is a project principle
  (PRINCIPLES §2.5). The 3pt block is this product's choice under it.
- **Rendering.** One colour per block, chosen by the material's regional
  pattern. In-block microtexture (Option F) is rejected for now.
- **Style packs.** Data-only style packs set the material colours, the fonts
  and the navigation bar variant. One variant keeps the bar itself non-pixel.

**Principles.**
- **PRINCIPLES §2.2 (sandbox test).** Official block types are content we
  produce, like official blueprints. Inventing materials or colours is
  deliberately closed to her. This is a product decision, not a claim that
  her sandbox could not do it.
- **Service spaces.** The anti-pattern about service spaces is reworded:
  stability comes from teaching and guiding her, never from restricting her
  layout. The author ranks her freedom above stability gained by tying her
  hands.

## Consequences

- **Easier:**
  - Restyling everything with a pack.
  - Selling packs and block types.
  - Consistent output from many different structures.
  - Cheaper building for her.
  - Future block behaviours, such as fire and water.
- **Harder:**
  - Text layout and hyphenation become platform work on top of blocks.
  - Rendering many blocks with depth on low-end phones needs a device spike
    before limits are set.
  - Quality needs both automatic checks and an independent visual review.
- **Now locked in:**
  - Structures store block types and colour names, never colour values.
  - Packs are data only.
  - The platform's bands (system, navigation, her body) sit above her world.
- **Lighting in two layers (2026-11-24).** Blocks always resolve to one
  colour each, with quantized light. An optional shader layer on top adds
  smooth light, bloom and realistic water, like a Minecraft shader pack.
  It changes light only, never what she built, and it leaves the cells
  beneath text untouched (design_block_world §5.9).
- **Must not be silently undone:**
  - Letting her define colours or materials.
  - Reintroducing official ready-made visual components.
  - Adding image generation to her building path.
- **Scope of the image-generation rejection.** It covers her building path
  only. Official art we produce may use image generation as a starting point.
  Her character art will be generated by GPT, then converted to pixel art on
  the 3pt grid and refined by hand.
- **Must not be silently undone (resolution):** a second resolution inside
  her world, such as finer stickers or a smooth illustration of her figure.

## Why the rejected options were rejected

- **A (hand-drawn, official components):** prettier, but she could no longer
  create visuals, and that is the core of the product.
- **B (image generation):** rejected by the author. It is also inconsistent
  between variants, it costs money per variant, and its output cannot
  stretch, change state or follow data.
- **C (she draws colours):** packs could not restyle her work, and quality
  would hinge on the model for every object.
- **E (clay 3D):** she cannot build in it, and asset costs are the highest.
- **F (microtexture):** it aliases on common Android densities and adds
  nothing at page size.
