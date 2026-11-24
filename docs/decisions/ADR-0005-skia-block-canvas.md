# ADR-0005: Skia draws the block canvas

**Status:** Accepted
**Date:** 2026-11-24
**Deciders:** project author (human), with Claude
**Related:** `docs/ui/design_block_world.md` §4.1, §5.1, §5.4, §7.3; `docs/decisions/ADR-0004-pixel-block-art-direction.md`; `docs/decisions/ADR-0001-store-compliance.md`; `docs/ui/design_renderer.md`; `docs/in_process/plan_block_world.md`

## Context

The block world (ADR-0004) draws every visible thing in her world as 3pt
blocks: tens of thousands of cells per screen, up to 16 stacked sheets per
cell, shadows, glass and light from a height map, frame animation, palette
cycling and redraws from her scripts. Each block is scaled from one colour to
several physical pixels. The renderer needs a drawing back end on Android,
iOS and the web.

A device spike on the Android emulator (2026-11-24, branch
`spike/block-canvas`, report in `local_notes/pixel_test/spike_gpt-6/`)
compared two back ends with the same indexed-colour scenes:
- **Skia** through `@shopify/react-native-skia` 2.14.0: blocks drawn as
  bitmaps with nearest-neighbour scaling; a change replaces only the
  affected bitmap tiles of at most 32×32 blocks.
- **RN Image:** the JS side encodes an indexed PNG, the native `Image`
  component decodes and scales it.

Release-build results, standard and 2-core low-spec profiles:
- Speed is close. Each back end leads some cases. Skia leads clearly only at
  32 stacked sheets on the standard profile (56 vs 45 fps); RN Image leads
  16-sheet scrolling and, on the standard profile, palette cycling.
- Skia uses about 20–40 MiB less memory.
- At 30 Hz full-screen redraws Skia showed higher latency. That is outside
  the design budget (10 redraws per second, 40×40 blocks each).
- An earlier 13 fps for RN Image with 30 animated pieces came from a
  development build and is not evidence.

The emulator uses the host's GPU. No iOS device or simulator was measured.

## Options considered

### Option A — RN Image (encoded bitmaps through the platform image view)
- Pros:
  - No new native dependency.
  - Speed comparable to Skia in release builds.
- Cons:
  - Scaling uses the platform's default filtering; crisp block edges are
    not guaranteed.
  - Every change re-encodes and re-decodes a whole image.
  - Shadows, glass and light have to be computed pixel by pixel in JS.
  - More memory.

### Option B — Skia (`@shopify/react-native-skia`)
- Pros:
  - Explicit nearest-neighbour sampling: one colour per block, crisp at
    every density.
  - Tile-level updates match the two cache stages (design §5.1).
  - Layer compositing and blending are what Skia is built for, so scene
    effects stay native.
  - Less memory.
  - One drawing library on every platform, so the same art draws the same
    everywhere: on Android through OpenGL or Vulkan, on iOS through Metal,
    on the web through CanvasKit (WebAssembly).
- Cons:
  - A native dependency: a few MB more app size, and a development build
    (not Expo Go), which the project already uses.
  - The web build loads CanvasKit, a few MB, on first open.
  - Not faster in general.

### Option C — A native renderer per platform (Metal on iOS, Vulkan or GL on Android)
- Pros: the most control and possibly the most speed.
- Cons: the renderer written twice, and two outputs that can drift apart.

## Decision

**Option B: Skia draws the block canvas** on Android, iOS and the web.

- Scaling is always nearest-neighbour. Image interpolation (bilinear or
  similar filtering) is never used for blocks. Block-level smoothing, such
  as joins, edges and rims, happens earlier, when stage A chooses each
  block's colour (design §4.3, §5.1), so its output is still one colour per
  block.
- Updates replace changed tiles only.
- Palette cycling and frame playback run on the UI side, never stepped from
  JS (design §7.3).
- Text frames, the user's photos and the platform bands stay native views
  above or beside the canvas; Skia draws only blocks.

Principles: compatible with PRINCIPLES §2.2 (drawing is host-only) and §2.5
(one resolution, drawn exactly). Skia is a bundled native library, not
downloaded code, so ADR-0001 is unaffected.

## Consequences

- **Easier:** crisp blocks on every density; scene effects in one place;
  Skia runtime effects (SkSL) on every platform make the optional shader
  layer possible (design_block_world §5.9);
  identical output on Android, iOS and the web, so the checker and the
  visual review judge one result.
- **Harder:** a native dependency to keep upgraded with Expo; a larger web
  bundle.
- **Open risks:**
  - iOS is not measured. Skia on Metal is expected to perform well, but an
    iOS run of the spike scenarios (simulator for correctness, an older
    iPhone for performance) is needed, together with the roadmap's iOS
    build validation.
  - All limits in design §7.3 stay provisional until a physical low-end
    Android phone re-runs the scenarios.
- **Must not be silently undone:**
  - Turning on interpolated scaling for blocks.
  - Drawing blocks through a different library on one platform only.

## Why the rejected options were rejected

- **A (RN Image):** it cannot guarantee crisp blocks, and every update
  re-encodes a whole image. Similar speed does not outweigh either.
- **C (native per platform):** twice the work, and the two platforms'
  pixels could disagree, which the checker and the visual review cannot
  afford.
