# Block World (Official Blocks, Style Packs and the Block Renderer)

> **Scope:** The visual system the app and her rooms are built from. It covers:
> - the 3pt block grid, and the 1.5pt half blocks of official icons in the platform bands;
> - official block types and their named colours;
> - data-only style packs;
> - the sheets and art she builds components from, with their state and data variants;
> - how her changes are delivered with her scripts on or off;
> - elevation and the effects derived from it (shadow, transparency, light);
> - functional blocks and text frames;
> - how the renderer resolves, composites, lays out, animates and hit-tests blocks;
> - how her changes are built on screen, step by step;
> - the bundled starter layout;
> - the variants of the navigation band's buttons.
> **Version:** 0.8.0
> **Status:** Approved for implementation
> **Prerequisite:** [ADR-0004](../decisions/ADR-0004-pixel-block-art-direction.md); [ADR-0006](../decisions/ADR-0006-room-history-snapshots.md); [design_patch_log.md](../design_patch_log.md) §4.1, §4.2, §5.2, §5.6; [ADR-0001](../decisions/ADR-0001-store-compliance.md); [plan_block_world.md](../in_process/plan_block_world.md); [design_building_system.md](../design_building_system.md) §4, §5, §6, §11, §13, §16; [design_data_layer.md](../design_data_layer.md); [design_renderer.md](design_renderer.md) §4, §5; [design_navigation.md](design_navigation.md) §4.5, §4.8, §5.4–§5.7; [design_i18n.md](design_i18n.md); [design_isolated_engine.md](../design_isolated_engine.md); [PRINCIPLES.md](../PRINCIPLES.md) §2.2
> **Location:** `docs/ui/design_block_world.md`
> **Code:** `app/src/blocks/**` (grid, property registry, block catalog, style packs and their gate, stage A and stage B compositing, playback, effects, transitions, hit testing and reveal, `applyOverlay`); `app/src/render/blocks/**` (the block canvas); `app/src/dev/BlocksDemo*`, `app/src/dev/blocksDemoScene.ts` (development demo); `app/scripts/block-kit.ts`, `app/scripts/derive-pairings.ts`, `app/scripts/render-blocks.ts`, `app/scripts/render-studies.ts` (pack pairings and review renders)

The block core is implemented as pure logic in `app/src/blocks/`, and the
Skia block canvas (ADR-0005) in `app/src/render/blocks/` draws it, with
playback, effects, transitions, text frames, hit testing and reveal, shade
stops, and the quiet patterns, lips, contact shadows and emitter lift of
0.3.0, and the shader layer (§5.9) with depth planes and the Warm Cabin
shader pack. Block rooms are wired from source to screen data: the room
compiler, the protocol extension (§4.9) for literal art, the host's art
delivery and the persisted block mode. Block rooms are drawn as full pages
on the block grid (§5.2) with the pack's default skins, arrange mode and
the increased-contrast reveal (§5.5), window light (§5.9), moving together
and `$sky` bindings (§5.9, §5.10), and the shell's bands with `$chrome`,
`y-from` and `clear` (§5.8; navigation §5.10), and light sources she shapes (§5.9.5). Not yet implemented: functional blocks
beyond the default controls, script art delivery and the page checker
(§7.1). The starter layout (§5.7) is built.

This doc and ADR-0004 decide wherever this doc conflicts with the current
text of:
- the building system: §5 fine grid, §6 components and styling, §13
  decorating rules;
- the visual system: tokens and base components;
- the renderer: vocabulary and the 48-column canvas.

The building system (0.11.0), SPEC and PRINCIPLES are revised to match. The
visual system, renderer, navigation and i18n still describe the running code;
their affected sections are marked as superseded and are rewritten when the
block renderer lands (plan_block_world §9).
Existing rooms are rebuilt in this format, not migrated. The 48-column canvas
and the old components are removed once the rebuilt rooms replace them.

## 0. Design Intent

The app is built like a Minecraft world: every visible thing is made of
**blocks**. One block is one 3pt grid cell with a material, such as wood,
brick, wool or washi tape. **All block types are official; she only places
them.** From many block types she builds every component, every room and
every page, including Today.

A **style pack** decides what each material looks like: colours, patterns
and fonts. Swapping the pack restyles everything she has built without
touching it. Text is the one thing not made of blocks: it is real
typography in a transparent **text frame**. Depth comes from stacking. She
stacks sheets and components freely; shadows, glass and light follow
automatically from block thickness and properties.

**Her freedom must match her world's resolution.** She can imagine anything,
but if her world only offers ready-made pieces, she can only pick. So her
world has one resolution, the block, and everything in it is made at that
resolution: her art, the starter layout, and her own figure. Nothing in her
world is finer or coarser than anything else. The deliberate exceptions are
text, the user's photos and the platform bands above her world (§5.8). Block
properties follow the same idea: the platform defines what materials are and
does, never what she must build with them (§4.2.1).

Most of her expression is **data, not code**: blocks, art with state and
data variants, and templates. This data is all she needs on platforms where
her scripts are switched off (ADR-0001). Script art only adds freedom where
scripts are on.

## 1. Overview

```
 her source (.room, blueprint book)            official content
 ──────────────────────────────────            ────────────────
 templates + <art> (states, steps)             block types · style packs · starter layout
 [+ art() scripts where scripts are on]        official blueprints with bundled code
            │ checker (§7)                                │
            ▼                                             │
 logic layer (isolated engine) ── render description ──▶ block renderer (host)
                                    (nodes + art refs      per art: resolve colours (pack, pattern)
                                     + bound values)       per scene: height map → contact, glass, light
                                                           composite with text frames, play frames,
                                                           pick state/step variants, hit-test taps
```

- **Block types** are official content: id, named colours, properties from
  an official registry, placement rules, reserved behaviours (§4.2).
- **Style packs** are official data: colour values, patterns, joins,
  effect tables, text colours and the material–text pairings they allow,
  fonts, and the variant of the navigation band's buttons (§4.3).
- **Art** is hers. It is a stack of sheets of block references, with
  optional state variants, data steps and animation frames (§4.4). Script
  art is an optional extra where scripts are on.
- **Components** are her blueprints whose visuals are art. They are bound
  to layout containers and functional blocks as skins (§4.6).
- **The block renderer** does the rest (§5): it resolves art into colours,
  composites the scene with its elevation effects and the platform's text,
  picks variants locally, plays frames and reports taps in block
  coordinates.

## 2. Goals and Non-Goals

**Goals**
- She can build any visual from official blocks, including dynamic ones,
  with scripts switched off. Examples: a jar that fills with beans, a plant
  that grows with a streak, a button that presses.
- Consistent output from any structure, through official block types,
  curated named colours and packs.
- Restyling by pack swap, with saved structures and data unchanged.
- Readable, touchable, accessible pages in every shipped language, at every
  supported density, width and text size.
- Smooth system motion. World animation moves frame by frame in whole
  blocks.
- One format for official starter content and her own work.

**Non-goals**
- She invents block types, materials or colour values (ADR-0004).
- Image generation in her building path (ADR-0004).
- In-block microtexture (ADR-0004 option F).
- Logic blocks. They are a follow-up plan (plan_block_world §13).
- Executing block behaviours such as fire, falling or growth (§8).
- 3D, pricing and the shop.

## 3. Boundary and Ownership

| Concern | Owner |
|---|---|
| Block grid geometry; rendering and compositing; elevation effects; animation playback; variant selection; hit-testing | Platform (host) |
| Text layout: fonts, wrapping, hyphenation, system text size, formatting | Platform (host) |
| Functional block behaviour (§4.7) | Platform |
| Checks (§7) | Platform: the checker at build time, the renderer at run time |
| The property registry, and which properties the platform reads | Platform |
| Block types and their property values, named colours, style packs, starter layout, navigation and system icons, her character art | Official content |
| Official blueprints and their bundled code | Official content (ships with the app, so it is not downloaded code) |
| What is placed where: art, components, rooms, Today's layout | Her |
| Choosing a pack | The user |

- **Sandbox test (PRINCIPLES §2.2).** Rendering and hit-testing are
  host-only. Block types and packs are official content by product decision
  (ADR-0004). The meaning of a tap on her art is hers.
- **Scripts switch (ADR-0001).** With her scripts off, she still changes
  templates and art with all its variants, through structural patches on
  bundled rooms (§4.10). Any logic a page needs comes from official
  blueprints and the data layer. Script art, her scripts and external room
  packages are used only where the switch is on.
- **Service spaces.** Today's layout is hers. Its stability comes from her
  manual and her guidance (building system §15), never from a check.
- **Load-bearing walls are unchanged** (building system §3). The platform
  bands (§5.8) sit above everything she builds.

## 4. Interfaces and Data Shapes

### 4.1 Grid geometry

- **Block size.** On a device with pixel ratio `r`, a block is
  `B = max(1, floor(3 × r))` physical pixels, so it is `B / r` points wide.
  A block is never wider than 3pt; it is about 2.67pt at r = 2.625.
- **Half blocks.** A half block is `H = max(1, floor(1.5 × r))` physical
  pixels. Half blocks are used only by official half-grain icon art, drawn
  only in the platform bands (§4.4, §5.8). Her world has one resolution
  (§0).
- **One grid parameter.** The block size in points is a single platform
  constant. Every system (layout, compositing, hit-testing, the checker, her
  view) reaches the grid through it and the functions above; none hard-codes
  a block size.
- **Pixel alignment.** Each art piece is drawn at an origin aligned to
  physical pixels, so a block never straddles a pixel.
- **Column width.** The content column holds
  `floor(column width in physical pixels / B)` blocks; leftover pixels split
  evenly on both sides. The column rule itself is unchanged (renderer §5.3).
- **Supported densities.** The densities supported and checked are
  r ∈ {1, 1.5, 1.75, 2, 2.625, 2.75, 3, 3.5, 4}. The **narrowest column**
  is the minimum block count over these densities at a 320pt column. At this
  list it is 106 blocks, at r = 1, 2, 3 and 4. The checker and the runtime
  compute it with the same function; it is never hard-coded.
- **Hit boxes.** A control's minimum hit box in blocks is
  `ceil(44 × r / B)` per axis, which is always at least 44pt.
- **Direction.** Placement follows the reading direction: x counts from the
  start edge and mirrors in right-to-left languages. Art pixels are not
  mirrored. An official icon that encodes direction (such as back) has a
  mirrored variant.

### 4.2 Block references and block types

She refers to a block as `type:colour`, for example `wool:red`, `wood:oak`
or `paint:rose`. A bare `type` uses its default colour.

**Shade stops.** She may add a stop, `type:colour:stop` with a stop from 0
(darkest) to 4 (lightest), to choose one shade of that colour's official
5-shade ramp: `cloth:rose:1` in the hollow of a fold, `cloth:rose:3` on its
ridge. With stops she draws folds, weave, grain and volume.
- **A stop is material, never light.** Light, shadow, contact and rims are
  computed on top of it (§5.1, §5.9), so moving a lamp to the other side
  lights her folds from that side.
- **It replaces the pattern's choice** for that block. Edge, join and light
  rules still adjust from it, clamped to the ramp.
- **No new colour exists.** A stop indexes an official shade; a pack swap
  maps it to the new pack's shade at the same stop.

```ts
type BlockRef = string            // "type:colour" | "type" | "type:colour:stop" (stop 0–4)

interface BlockType {
  id: string
  grain: 'block' | 'half'          // 'half' only for the paint family, used by official icons
  colours: string[]                // curated names; 8–16 per material, 32–48 for paint
  tags?: string[]                  // official groups: 'natural', 'soft', 'paper-craft', …
  props: Record<string /* property id */, PropValue>   // §4.2.1
  placement?: {
    connects?: string[]            // joins with these types inside the same art
    overlay?: true                 // lies on the block below without hiding its shape (tape)
    rim?: { type: BlockRef }       // grows a one-block rim around its cluster (die-cut)
    edge?: 'torn' | 'straight'
  }
  behaviours?: string[]            // official behaviour ids, e.g. 'burn', 'fall'; not executed (§8)
}
type PropValue = boolean | number | string
```

- **Stable names.** Block types, their colour names, tags and property ids
  are stable interfaces. A removed or renamed name keeps resolving through an
  alias.
- **Functional blocks** are block types with platform behaviour (§4.7).
- **The MVP set** is tracked in plan_block_world §10 until it is built.

#### 4.2.1 Block properties

A block's properties say what it **is**: how thick it is, whether light
passes through it, and later whether it falls, burns or grows. Appearance
says only how it **looks**, and the style pack owns that (§4.3). Properties
are defined once, in an official **property registry**:

```ts
interface PropertyDef {
  id: string                          // 'thickness', 'opacity', 'light', 'gravity', …
  kind: 'bool' | 'number' | 'enum'
  values?: string[]                   // enum values
  min?: number; max?: number; unit?: string
  default: PropValue                  // used by every type that does not set it
  status: 'active' | 'reserved'       // active: the platform reads it now
  since: number                       // registry version that added it
}
```

**Registry v0.**

| Property | Kind | Default | Status | Meaning |
|---|---|---|---|---|
| `thickness` | number 0–8 | 1 | active | Elevation units the block adds (paper 1, felt 2, wood 3, …) (§4.5) |
| `opacity` | enum `solid` · `glass` · `mist` | `solid` | active | What shows through it (§5.1) |
| `light` | number 0–8, blocks | 0 | active | Light radius it emits; 0 emits none (§5.1) |
| `surface` | enum `matte` · `glossy` · `metal` | `matte` | active | How its surface answers light: matte takes light evenly (wood, cloth, paper), glossy catches highlights (tile, ice, glaze), metal swings hard between lit and unlit and takes the light's colour (§5.1) |
| `reflect` | bool | false | active | Its top surface mirrors what lies above it (water, ice) (§5.1) |
| `gravity` | bool | false | reserved | Falls when nothing holds it up (sand, snow) |
| `flammability` | number 0–3 | 0 | reserved | How easily it catches fire and how fast it burns; 0 never burns |
| `growth` | bool | false | reserved | Grows or spreads over time (grass, vine, flower) |
| `beam` | enum `none` · `down` · `diagonal` | `none` | reserved | A translucent shaft of light that brightens what lies beneath it; the shader layer draws it as volumetric light (§5.9, §8) |

**Rules.**
- **Properties belong to the type.** Every colour of a type has the same
  properties, in every pack. A pack never sets or overrides a property.
  Blocks that must behave differently are different types, for example
  `wood` and `wood-charred`.
- **Stored structures hold only `BlockRef`s**, never property values. A
  structure built today gains new properties when the registry and the
  block types gain them, with no migration.
- **Adding a property** is a platform change: a registry entry, values on
  the block types that differ from the default, and, for an active
  property, the design of what reads it. A reserved property becomes active
  only through such a design (§8). A client ignores a property id it does
  not know.
- **Behaviours read properties.** A behaviour such as `burn` acts on blocks
  by their properties (`flammability`), not by type names. So a new block
  type joins existing behaviours by setting properties, and a behaviour
  rule never lists types. `behaviours` on a type names the official rules
  that may act on it.
- **Per-block state is reserved.** A burning, wet or grown block needs state
  per placed block. In this version stored structures have no such state.
  The behaviour design that first needs it adds a state layer to the stored
  format.
- **She reads properties; she never sets them.** Taps report the block
  under the finger (§5.5). Script art and her scripts read a type's
  properties through a read-only lookup, `blocks.props(ref)`. Logic blocks
  will use the same lookup (plan_block_world §13).

### 4.3 Style packs

A style pack is **data only**, with no scripts.

```ts
interface StylePack {
  id: string; name: TextKey; version: number
  materials: Record<string /* type id */, {
    colours: Record<string /* colour name */, PackColour>
    pattern?: PatternRule
    edges?: EdgeRule
    joins?: Record<string /* neighbour type */, JoinRule>
    cover?: number                   // glass and mist: how much of its colour covers what lies beneath, 0–1
    liquid?: LiquidRule              // waterline, shore foam, depth bands, glints (§5.1)
    glare?: GlareRule                // glass: diagonal glare streaks from the lit corner (§5.1)
  }>
  contact: number                    // ramp stops a supported cell darkens (§5.1); 1 in Warm Cabin
  glass: GlassTable                  // default cover for glass and mist without their own
  light: LightTable                  // how emitted light reaches neighbours, per surface (§5.1)
  reflect: ReflectTable              // how reflecting surfaces mirror what lies above (§5.1)
  text: Record<string /* text colour name */, RGB>
  textOn: Record<string /* BlockRef, or a type id as the default for its colours */, string[] /* recommended text colour names */>
  reveal: { plate: RGB }             // backing plate behind revealed text when outline and glow fall short (§4.8)
  fonts: { short: FontRef; long: FontRef; byScript?: Record<string, { short: FontRef; long: FontRef }> }
  chrome?: {                         // the shell's bands (navigation §5.10); without it, the smooth buttons
    navBar: 'pixel' | 'smooth'
    ink?: string; inkMuted?: string; inkActive?: string; outline?: string   // text colour names
    bar?: Art; tab?: Art; ring?: Art  // skins of the `pixel` bar, its active tile and the profile ring
  }
  transitions: { add: string; remove: string; move: string; redraw: string }   // effect type ids (§5.10)
  icons?: Partial<Record<'today' | 'her' | 'chat' | 'back' | 'avatar', Art>>   // half-grain shell icons
  skins: Record<'button' | 'checkbox' | 'switch' | 'input' | 'portal', Art>   // default control skins (§4.6)
  page: { backdrop: BlockRef; text: string }   // what fills a page where nothing is placed; the default text colour name
}
type PackColour = { base: RGB; ramp: RGB[]; cover?: number }   // ramp: 5 shades, darkest first, base at 2; used by
                                                               // pattern, edges and shade stops;
                                                               // cover overrides the material's (rose glass covers more than clear)

type EdgeRule = { lip: boolean; round?: boolean }   // lip: the outline facing the light, one stop lighter
type JoinRule = { seam: 'none' | 'soft' | 'strong' }
type LiquidRule = {
  waterline: number                         // ramp offset of the top surface row
  foam: number                              // ramp offset where the liquid meets another block
  depth: { every: number; max: number }     // one ramp step darker every `every` rows, at most `max`
  glint?: { density: number; fps: number }  // sparse cells that blink at the lightest shade
}
type GlareRule = { width: 1 | 2; streaks: 1 | 2; offset: number }  // offset: ramp steps lighter
type GlassTable = { glass: number; mist: number }
type SurfaceResponse = {
  tint: number      // how far lit cells move toward the light's colour at full strength
  lift: number      // ramp steps lighter at full strength
  shade: number     // extra contact stops where it is a receiver
}
type LightTable = {
  levels: number
  emit: number      // ramp stops lighter an emitting block is drawn, so a light source is the brightest thing near it
  surfaces: Record<'matte' | 'glossy' | 'metal', SurfaceResponse>
}
type ReflectTable = { mix: number; fade: number; ripple: { fps: number } }
```

- **Edges, joins and patterns** are the block-level smoothing of ADR-0005:
  - `lip` lights a cluster's outline where it faces the light (top and
    start in the fallback layer): one stop lighter, one block deep. The
    side away from the light gets no dark outline; contact shadows (§5.1)
    and the shader's occlusion separate pieces instead. Wood, glass, ice,
    metal and tile take a lip; paper, plaster, cloth and wool end at their
    own colour.
  - `round` drops a corner block where two straight edges of 4 or more
    blocks meet.
  - A connected type (`placement.connects`) has no outline toward its
    partner. A seam is drawn on the side away from the light instead.
  - A sheet that repeats along an axis continues past its edges, so tiled
    walls and floors get no outline at the page edge.

- **Pattern kinds** are a fixed, versioned set: `flat`, `planks`, `boards`,
  `bond`, `facets`, `pockets`, `hem`, `speckle`, `noise`, `dots`, `grid`,
  `stripe`, `fibre` and `cluster`. A pattern may declare `cycle` (palette
  cycling). A new kind is a platform change. The kinds added in 0.3.0:
  - `boards`: rows `h` high, each board a seeded length within `len`
    (min, max), ends staggered, a one-block seam under each row, and on
    some boards one grain run (`grain`: length range, share of boards).
    With `tones`, that share of whole boards is one stop darker and as many
    one stop lighter.
  - `facets`: connected patches whose size falls within `size` (min, max),
    each one stop lighter, darker or the base, for stone.
  - `pockets`: sparse short runs whose length falls within `len`, at
    `offset`, with `density`: soil pockets, a nick in plaster.
  - `hem`: a band `w` blocks wide along the cluster's outline, at `offset`,
    for rugs and cloth. Motifs inside a rug are hers to draw, with shade
    stops.
- **Quiet faces.** Most of a face is one colour, and detail gathers at
  joins and edges, as in the reference art. The pack gate checks it: on a
  24×24 face of every material colour, at least 60% of blocks are at the
  base shade. Patterns that cycle (fire, falling water) are exempt.
- **Text pairings are recommendations.** `textOn` lists the text colours
  recommended directly on a block. A key may be a full `BlockRef`
  (`paint:white`) or a type id (`paper`). A type id is the default for every
  colour of that type without its own entry. She may put any text colour on
  any block. A colour not recommended for the block beneath, or a result
  below the contrast minimum, is a checker **warning**, never a rejection.
  She may follow it, or ignore it on purpose: to hide a clue, or to make a
  quiet label. The user can always read any text by long-pressing it
  (§4.8). Example: `paint:white` recommends `ink`, and `paint:plum`
  recommends `paper`. Ink on white passes; paper on white renders with a
  warning.
- **Fonts.** Each pack names its fonts per script. Every font must be
  licensed for commercial use and embedding. A missing script falls back to
  the platform default for that script.
- **Gate.** A pack ships only if every recommended pair in `textOn` passes
  contrast, so following the recommendations always gives readable text.
  Each pair is checked against the colours text can sit on inside a cluster
  of that block: its base colour, the colours its `pattern` uses, and its
  contact shade (`contact` stops darker), at both text sizes. Edge and join
  shades are not part of the gate: text rarely sits on
  them, and the page check measures the colour actually beneath the text
  (§7.1).

### 4.4 Sheets and art

```ts
interface Sheet {
  w: number; h: number                       // in the art's grain
  legend: Record<string, BlockRef>           // one character per reference; '.' = empty
  rows: string[]                             // h strings of w characters
  stretch?:
    | { kind: 'fixed' }
    | { kind: 'nine'; left: number; right: number; top: number; bottom: number }
    | { kind: 'repeat'; x?: [number, number]; y?: [number, number] }
}

type State = 'pressed' | 'disabled' | 'focus' | 'checked' | 'selected'

interface Art {
  grain: 'block' | 'half'
  base: Sheet[]                              // bottom to top
  steps?: { at: number[]; sheets: Sheet[][] } // data variants: sheets[i] applies when value ≥ at[i]
  states?: Partial<Record<State, {
    sheets?: Sheet[]                         // drawn on top, or instead of base when replace
    replace?: true
    offset?: { x: number; y: number }        // e.g. pressed sinks one block
  }>>
  frames?: { sheets: Sheet[][]; fps: 4 | 6 | 8 | 12 }
  support?: { x: number; y: number; w: number }[]  // where it rests, in blocks; default: its bottom edge (§5.1)
}
```

**Support.** Where a piece rests decides its contact shadow (§5.1). By
default a piece rests on its bottom edge: the lowest block of each column.
Art may declare its own support runs instead, for things that hang or are
pinned: a hook, two brackets, the pins of a note. Each run darkens the
blocks just below it. An empty list means the piece touches nothing, like a
cloud. Support moves with a state's offset.

**Composing variants.** When several variants apply at once, the renderer
composes them in a fixed order:
1. **Base.** Pick `base`, or the sheets of the current data step.
2. **Frame.** If `frames` exist, the current frame replaces the result of
   step 1 for that step.
3. **States** apply on top in this order: `checked` / `selected`, then
   `disabled`, `pressed`, `focus`. Each adds its sheets on top, or replaces
   everything below when `replace` is set. Offsets add up.

Example: a checkbox that is checked and focused, and is pressed. It shows
the base, then the check mark, then the pressed offset, then the focus ring.
On release, only the pressed layer and its offset drop. The check mark, the
focus ring and the current step remain until their own state or value
changes.

**Literal art.** This is the form that works everywhere, with scripts on
or off:

```html
<art name="jar" steps="0, 0.25, 0.5, 0.75, 1">
  <sheet legend="g=glass:clear l=wood:cork">…rows…</sheet>
  <step at="0.25"><sheet legend="b=paint:honey">…</sheet></step>
  …
  <state name="pressed" offset="0,1" />
</art>
```

- **Data steps.** The renderer picks the step for the node's bound art
  value (`artValue`, §4.9).
  The value comes from template bindings, fed by official blueprints or the
  data layer. Literal art supports up to 12 steps.
- **States.** The renderer switches state variants locally, without a
  message round trip, so a short press and a keyboard focus show at once.

**Script art.** Only where her scripts are on. `art(name, fn)` returns
sheets for a size, state and value, and runs in her isolated engine with a
block builder: `rect`, `line`, `ellipse`, `poly`, `fill`, `put`, `stamp`
and `clear`. Every value is a `BlockRef`; colour values do not exist in her
API. When a size is first reported, the logic layer evaluates script art for
every state the node can enter. The states are then sent together, so state
switches stay local, as with literal art.

**Half-grain art** is official only: navigation and system icons. It may
use only `paint` types, is at most 32×32 half blocks (48pt), and is drawn
only in the platform bands. Her art is always `grain: 'block'`, and so are
stickers and every other decoration in her world. The one place her art is
drawn smaller is her room's icon in the dock and the rooms list, at 1.5 pt
a block (navigation §4.2): still her blocks, at the platform bands' size.

### 4.5 Placement and stacking

- **Canvas.** A `canvas` places children by block coordinates `x y w h`,
  with an `anchor` of `start` (the default), `center` or `end`. Art with a
  `repeat` stretch may fill the canvas width (backgrounds, floors). The
  checker warns when content extends beyond the narrowest column (§4.1) from
  its anchor.
- **Flow containers** (`stack`, `row`, `list`) are unchanged (renderer
  §5.3). Gaps and padding are in whole blocks.
- **Stacking order** is tree order: later siblings and children are higher.
- **Elevation.** For each page the renderer keeps a height map. Drawing a
  sheet raises each cell it covers to the height beneath plus its block
  type's `thickness` property. Effects come from height differences (§5.1), never
  from a layer index.
- **Depth cap.** At most **16** sheets may cover one cell. The value is
  provisional (§7.3).
- **Depth plane.** Each placed art piece, and each node with a skin, has a
  plane: `depth="far | mid | near"`, default `mid`. It says how far the
  piece is from the viewer, which height cannot: height is how far a block
  stands out from what lies beneath it, so a hill painted on a wall is low
  but far, and a pot on a shelf is high but close. The shader layer reads
  planes for depth haze and light (§5.9). A plane never changes drawing
  order: stacking stays tree order.
- **Its light.** A placed art piece whose art has emitting blocks may say
  how it lights the page: `light="spot"` and the `light-…` props, its shape, reach, bright core,
  falloff and strength, and for a spot its aim and cone (§5.9.5). Like
  `depth`, it belongs to the placement, not to the blocks: the same lamp
  art can be a wide glow in one room and a narrow spot in another. Without
  it, the piece lights as its blocks do (§4.2.1).
- **What is one thing.** Identity is declared when she places art: the
  blocks of one art piece are one thing, and separate art pieces never join
  by touching. Bindings, patches, the room history and taps all address
  art pieces and nodes by id. Only a future behaviour that changes matter
  without her intent may split a piece (§8).

### 4.6 Components and skins

- Her components are **blueprints** (building system §16). A blueprint may
  carry art and use it as a skin.
- `skin="name"` on a layout container or a functional block draws that art
  behind the node's content. The renderer:
  - draws it at the node's laid-out size, rounded up to whole blocks;
  - picks its state from the node (`pressed`, `disabled`, `focus`,
    `checked`, `selected`);
  - picks its step from the node's bound art value (`artValue`).
- A skin that cannot cover its node's content box at a checked size (a
  `fixed` sheet that is too small) is a checker error.
- **A skin's border is its node's padding.** With a `nine` stretch, the
  node's content sits inside the skin's centre region, so the frame of a
  sign or a button never covers its text. Other skins have no padding of
  their own; the container's `padding` applies.
- **One sign however high the control is.** The middle of a `nine` repeats once a
  control is higher than the sheet. A skin that draws a sign there, like the box of a
  checkbox, is therefore drawn higher than any line of a list gets, and is cut to size:
  the sign stands beside the first line of the words, once.
- **Default skins.** A control (`button`, `checkbox`, `switch`, `input`,
  `portal`) without `skin` or `art` takes the pack's default skin
  (`StylePack.skins`): official art made of blocks, with a `nine` stretch
  and every state the control can enter. She may replace it on any node
  with her own. A pack swap changes default skins and never hers. Text
  frames, layout containers, `tap-area`, `image` and `scroll` have no
  default skin: what is behind them is whatever she placed there.

### 4.7 Functional blocks

Behaviour belongs to the platform. Appearance comes from her skin and any
art she places inside.

| Type | Events | Behaviour |
|---|---|---|
| `text-frame` | — | Transparent text (§4.8) |
| `button` | `click` | Pressed, disabled and focus states; accessibility role `button` |
| `input` | `input`, `submit` | Text entry with local echo (renderer §5.2) |
| `checkbox`, `switch` | `change` | Two states with accessibility role and state |
| `scroll` | — | A scrolling region (vertical page scroll stays the platform's) |
| `image` | — | The user's photos or assets, shown unpixelated inside her frame |
| `portal` | `click` | Navigates through the navigation rules (navigation §4.3) |
| `me` | — | Her figure in a room (navigation §4.5). The platform owns its tap: it opens the floating dialog (navigation §5.7). Accessibility: a button, "Talk to {name}". Its art is her official character art: pixel art on the same 3pt block grid as her world, which she cannot edit. She chooses where it stands. |
| `tap-area` | `tap` | Reports taps on art in block coordinates (§5.5) |
| `effect` | — | Plays an official effect at its place (§5.10). It is drawn above the scene and never takes taps |

Every control's hit box is at least the minimum in §4.1, whatever the size
of its art.

### 4.8 Text frames

```html
<text-frame font="short" size="title" colour="ink" outline="paper" glow="honey"
            weight="bold" align="start" max-lines="2">{{ t('rooms.today.title') }}</text-frame>
```

| Prop | Values |
|---|---|
| `font` | `short` (titles, labels, numbers) or `long` (body text). The pack picks the font for the current script. |
| `size` | Text roles (`display`, `title`, `body`, `caption`). All roles scale with the system text size. |
| `colour` | A text colour name from the pack, allowed on the material beneath (`textOn`) |
| `outline` | `none` or a text colour name: a 1px stroke at device scale |
| `glow` | `none` or a text colour name: a soft halo |
| `lit` | 0–1, default 0: how much the shader layer's light tints the frame's glyphs (§5.9). At 0 the text keeps its own colour by day and by night; 1 lets it take the light like the art around it. The cells beneath are lit like any other cells, whatever `lit` is. |
| `weight`, `align`, `max-lines` | As in the renderer's text rules. Amounts are never cut. |

- Wrapping, hyphenation and formatting are the platform's, in the current
  language (design_i18n.md).
- Text frames are drawn above the art of their own node.
- A frame grows with its text, and the skin behind it is redrawn at the new
  size.

**Reveal.** Any text she places in the open can be read on demand, however
she coloured it:
- **Long press.** Long-pressing a point (500 ms without moving) reveals:
  - every text frame whose box contains that point;
  - every text frame of the node whose skin or art is under the finger, so
    pressing a sign reveals its words.
- **Covered text stays hidden.** Art drawn later stays above a text frame
  and above its reveal, block by block: a sticker over one digit hides
  exactly that digit, and a reveal shows the rest. Covered text shows when
  the covering art is moved aside. In arrange mode, a long press lifts the
  covering piece; while it is held, what lies beneath shows, and dropping it
  back where it was changes nothing (§5.5).
- **How covering is drawn.** Text frames are native text views above the
  block canvas (ADR-0005), so wrapping, fallback fonts for every script and
  the system text size are the platform's. The cells of art drawn later
  inside a frame are drawn again above the text, and above any reveal, on a
  transparent cover layer, from the frame and palette step currently
  showing.
- **How it looks.** Revealed text is drawn above her world and below the
  platform bands, without moving anything. It gets an outline and a glow in
  the pack text colours with the highest contrast against the colours
  beneath. If that still falls below 4.5:1, a plate in the pack's backing
  colour is added behind it.
- **How long.** The reveal lasts while the finger is down and for 2 seconds
  after release, then fades. Under reduced motion it ends at once.
- **What it never does.** It never fires her controls' events, never
  reaches her scripts, and never changes stored structures.
- **The system's increased-contrast setting** keeps every text frame
  revealed, covered cells still on top. It follows the setting live. With
  the shader layer, each frame's reveal look is measured after the page is
  drawn, a few frames at a time, and cached; until it is ready, and while
  light is changing, the frame keeps its last look, or the plate. Screen readers read every text frame, covered or not:
  accessibility is a floor, and a puzzle she hides under a sticker is still
  read aloud.

Reveal is a platform mechanism. It applies to all text alike;
what she hides and why is hers.

### 4.9 Render description extension

Protocol version 0 (renderer §4.2–§4.3) gains:

- **On a node:** `skin: ArtRef`, `art: ArtRef`, `artValue: number` (the
  bound value its art's steps read), `depth: 'far' | 'mid' | 'near'`
  (§4.5) and `follow: NodeId` (§5.10). `artValue` is separate from a
  control's own props, so an `input` keeps its text in `value` and can
  still step its skin. `follow` is the expanded id of the pivot in the same
  page instance; inside a `v-for` it names the pivot in the same repeated
  item when there is one. A pivot that is not on the page (a `v-if` that is
  false) leaves the link inactive. Older documents and messages omit it.
- **`ArtRef` is the art's content hash.** It is the room history's object
  hash: SHA-256 of the art's canonical JSON (design_patch_log §4.1). Storage,
  the room package and the renderer's caches use the same hash.
- **Names become hashes in the logic layer.** Templates and patches refer to
  art by name (`<art name="jar">`, `skin="jar"`). The room package carries
  an **art table**, name → content hash (design_patch_log §5.6). The logic
  layer writes the hash into each node. A redrawn art piece under the same
  name has a new hash, so its nodes change and the renderer shows the new
  drawing at once, with the page tree unchanged.
- **New logic message:** `{ type: 'art'; arts: Record<ArtRef, Art> }`. It
  delivers art before the snapshot or patch that uses it. The renderer
  caches art by hash.
- **The host sends art, not her engine.** The engine still answers a turn
  with one snapshot or patch. The room package the engine runs carries only
  the art table (name → hash); the art itself is in the room history. The
  host reads every art the new tree names, by hash, from the history
  version the room was opened at, before it commits the turn. An art that
  does not resolve fails the turn. After the host has validated and
  committed the turn, it publishes, in this order and together: one `art`
  message with every art the new tree names that this connection has not
  been sent yet, then the snapshot or patch. A turn that fails publishes
  nothing, so the renderer never sees art without its tree or a tree
  without its art. The installing blueprint's `artObjects` are read only
  when the room is created (§4.11); a redrawn art comes from history.
- **First connection and resync resend all art.** With the first snapshot
  of a connection, and with the snapshot that answers a `resync`, the `art`
  message carries every art that snapshot names, whatever was sent before.
  Patches send only art new to the connection. A node naming art the
  renderer does not hold is a protocol error: it resyncs (renderer §4.3),
  and the resync brings the art back.
- **Block rooms.** A room declares that it is built of blocks (§4.11).
  The mode is part of the room, kept everywhere the room is: the room
  document (`blocks: true` beside `pages` and `arts`), the room history's
  stored snapshots, the room package (and so its hash) and every render
  snapshot. A document without it is an old room; nothing infers the mode
  from the tags in use. A block room's `cell` boxes are in blocks:
  `{ x, y, w, h, anchor? }` on a `canvas`, with `anchor` one of `start`,
  `center`, `end`. Old rooms keep the 48-column canvas and the old
  components until they are rebuilt (plan_block_world §9). A room is one
  or the other, never both.
- **New render message (script art only):** `{ type: 'size'; node; w; h }`.
  The renderer reports the node's resolved size in blocks. The logic layer
  answers with art covering every state the node can enter at that size.
  How script art is first measured and how the art it makes reaches the
  host are designed with script art (§8); this version delivers literal
  art only.

### 4.10 Delivering her changes

How her changes reach the screen depends on the scripts switch (ADR-0001).

**Scripts off: structural patches.** Changes to a room, hers and the user's
from arrange mode, arrive as structural patches (building system §11). A
patch then contains no script code; handlers in a patch only name functions
the room already has. The checker validates a patch before it is committed.

```ts
interface StructuralPatch {
  id: string                 // globally unique, in the room history's format
  ops: PatchOp[]             // applied in order, all or nothing
}

type Place = { after: string } | { before: string }          // a sibling's id, in a flow container
           | { first: true } | { last: true }               // in a flow container
           | { cell: { x: number; y: number; w: number; h: number; anchor?: 'start' | 'center' | 'end';
                       from?: 'page' | 'chrome' } }   // on a canvas, in blocks; `from` is `y-from` (navigation §5.10)

type PatchOp =
  | { op: 'add'; parent: string; at: Place; node: TreeNode }   // renderer §4.1 node, with its subtree
  | { op: 'remove'; node: string }                             // and its subtree
  | { op: 'move'; node: string; parent?: string; at: Place }  // a new cell also resizes
  | { op: 'set'; node: string; props: Record<string, Json | null> }  // incl. skin, art; null clears
  | { op: 'bind'; node: string; bind: Record<string, Expr | null> }  // incl. artValue; null clears
  | { op: 'on'; node: string; on: Record<string, Handler | null> }  // null removes
  | { op: 'text'; node: string; text: TreeNode['text'] }
  | { op: 'hide'; node: string; hidden: boolean }             // arrange mode's Hide
  | { op: 'art.put'; name: string; art: Art }                  // add, or replace by name
  | { op: 'art.remove'; name: string }
  | { op: 'script'; script: string; data?: DataManifest }      // hers, where scripts are on
  | { op: 'page.add'; name: string; node: TreeNode; after?: string }  // hers; node.type 'page'; after a page, else last
  | { op: 'page.remove'; name: string }                         // hers; not the first page
  | { op: 'page.rename'; name: string; to: string }             // hers
```

**Pages (design_agent §4.5).** A page name is lowercase letters, digits and
dashes, and unique in the room. `page.add` brings the page node with its
subtree; its ids are created ids, like `add`'s. `page.remove` takes the page
and everything on it. The first page is the room's base, so removing it is
`not-allowed`, and so is `page.add` with a name the room has. `page.rename`
changes the name only; code that still opens the old name is caught by the
code trial (her_view §4.4), not here. A page op from the user is
`not-allowed`: arrange mode moves and hides things on pages, it does not make
or remove them.

**Scripts on: code in the same patch (ADR-0008).** `script` replaces the
room's whole stored script, and its data manifest. A patch may hold only
picture, only code, or both; nothing ties a piece of code to a piece of
picture. What she writes and how it becomes the stored script is
design_agent §4.5. A `script` op from the user is `not-allowed`.

A `cell` without `anchor` keeps the node's current anchor when it moves or
resizes a node, and is `start` for a node it adds, so resizing a sign that
hangs from the end edge keeps it there.

Who made a patch, its base version, reason, size and importance belong to
the room history (design_patch_log), not to the patch. Pins are user marks
kept by the room history, not tree content.

**A room is the user's own copy.** A room is created by copying its
blueprint, and app updates never change it by themselves (ADR-0006; design_patch_log §5.9). Patches therefore
address one stable document. They never need to survive a new official
version of the room.

**Places in flow containers are relative.** A patch places a node next to a
sibling by id, never at a numeric index. A patch made against an older
version and merged onto the current one (design_patch_log §5.3) still finds
its place. If the anchor sibling no longer exists in that parent, the node
goes last, with no failure. Canvas cells are absolute coordinates and do
not drift.

**Ids.**
- Patches address nodes by `id` and art by name. Any id present in the
  document may be targeted, including generated ones (`n1`, `n2`, …,
  renderer §4.1): the copy keeps them for its whole life. Official rooms
  still give meaningful ids to what she is likely to change, because they
  help her read the room.
- Ids and art names a patch creates have the form `u.<patch id>.<n>`, with
  `n` counting from 1 within the patch. Patch ids are globally unique, in
  the room history's format, so whoever makes a patch, on the device or the
  server, can mint one without asking. Created ids therefore never collide.
  Official rooms never use the `u.` prefix. Any other new id or name is
  `not-allowed`.
- `art.put` on an existing name replaces that art (she redraws Today's
  jar). On a `u.` name that does not exist, for example one created by a
  change since undone, it fails with `missing-target`.

**Applying a patch.** One pure function, shared by the room history and the
checker:

```ts
interface RoomUi {                      // the parts of a room document patches change
  pages: { name: string; tree: TreeNode }[]
  arts: Record<string, Art>             // by name
}
function applyOverlay<D extends RoomUi>(base: D, patches: StructuralPatch[]): {
  tree: D                               // every other field of D is carried over unchanged
  results: Array<{ id: string; ok: true }
               | { id: string; ok: false; op: number; reason: PatchFailure }>
}
type PatchFailure =
  | 'missing-target'      // a node, parent or art name does not exist
  | 'duplicate-id'        // an added node or art reuses an existing id
  | 'bad-place'           // a relative place in a canvas, a cell in a flow container
  | 'not-allowed'         // e.g. removing a page root, a prop or type outside the
                          // vocabulary, or a created id not of the form u.<patch id>.<n>
```

- **Input.** The room history passes its `RoomDocument` (pages, arts, and
  its script and data manifest, which pass through untouched).
- **Deterministic.** The same base and patches give the same tree and
  results. It reads nothing else: no pack, density, language, data or time.
- **All or nothing.** Each patch is applied to a copy of the document. If
  any of its operations fails, none takes effect, and its result names the
  first failing operation. Given several patches, the next one continues
  from the document as it was after the last successful patch.
- **Structural only.** It checks what makes a document well formed. Page
  checks (contrast, covering, tap targets, §7.1) run before a change is
  committed.

**Where it runs.** A patch is applied once, when the change is committed:
the room history applies it to the head document. If it succeeds, the
result is stored as the next version (design_patch_log §5.2). Opening a
room, undo, redo and restore read a stored version and never replay
patches. This path is data only, so it works whatever the switch is.

**Scripts on.** In addition to patches, she may ship whole room packages
with scripts and script art. They load through the engine's external room
source only where the switch is on (isolated engine §4.2).

### 4.11 Room source for block rooms

A bundled room (renderer §4.6) becomes a block room with
`<template blocks>`. The room compiler then accepts this vocabulary and
rejects the old components (`card`, `text`, `bubble`, `progress`, token
props such as `color` and `tone`):

| Tag | Notes |
|---|---|
| `page`, `stack`, `row`, `list`, `scroll`, `canvas` | Layout (§5.2). `gap` and `padding` in whole blocks; `skin`, `depth` |
| `text-frame` | §4.8; its text content is the node's text |
| `button`, `checkbox`, `switch`, `input`, `portal`, `tap-area`, `image`, `me`, `effect` | §4.7, §5.10. A `button`'s text content is its label, drawn as a text frame in its content box |
| `art` | Literal art (§4.4): `name`, `steps`, `fps`, `support`; children `sheet`, `step`, `state`, `frame` |

**Art in the source.**

```html
<art name="sign" support="">
  <sheet legend="w=planks:walnut e=planks:walnut:3" stretch="nine 1 1 1 1">
    eeeeeee
    ewwwwwe
    ewwwwwe
    eeeeeee
  </sheet>
  <state name="pressed" offset="0,1" />
</art>
```

- `legend` maps one character per `BlockRef`; `.` is empty. Rows are the
  element's text lines, trimmed, all of one width.
- `stretch` is `fixed`, `nine top right bottom left` or
  `repeat x a b | y a b`.
- `support` is a list of `x,y,w` runs; an empty value rests on nothing
  (§4.4).
- A node uses art by name: `skin="sign"`, `art="sign"`; `:art-value`
  binds the value its steps read (an `input` keeps `value` and `v-model`
  for its text); `depth="far"` sets its plane. On a `canvas` child, `x`,
  `y`, `w`, `h` and `anchor` place it in blocks.
- `follow="id"` (literal, not bound) links any node to the node with that
  `id` on the same page (§5.10). It is stored in the room document like
  any other attribute.
- Bindings may read `$sky.hour` and `$sky.daylight` (§5.9), and
  `$chrome.top` and `$chrome.bottom`, the blocks the shell's bands cover
  (navigation §5.10).
- `y-from="page" | "chrome"` (literal) on a canvas child counts its `y`
  from the page top or from `$chrome.top`; `clear="chrome"` on a `<page>`
  adds `$chrome.top` to its top padding (navigation §5.10).

**What the compiler does.**
- It turns every `<art>` into `Art` (§4.4) and computes its `ArtRef` (the
  SHA-256 of its canonical JSON, design_patch_log §4.1). The generated
  module is an installable blueprint: the art table `arts` (name → hash),
  the art itself `artObjects` (hash → `Art`), and `blocks: true`. Installing
  a room from its blueprint reads each art by its hash from `artObjects`
  and checks the hash (design_patch_log).
- It rejects: an unknown `BlockRef`; rows of unequal width; a legend
  character without an entry; a name used by two arts; a `skin` or `art`
  naming no art; a `nine` stretch whose centre is less than one block wide
  or high; a canvas child without a box; half grain in a room; more than 12
  steps or the depth cap in one art (§7.3); a `follow` naming no node on
  its page.
- **Bundled rooms are official content**, so the compiler also rejects
  what the checker reports as an error on official content (§7.1): a
  canvas child extending beyond the narrowest column from its anchor is
  rejected here, and is a warning when her structural patch makes it (§4.5,
  §7.1). The boundary: in a 106-block column, `anchor="end"`, `x="0"`,
  `w="106"` fits; `w="107"` does not.
- Everything else the checker judges on rendered pages (§7.1).

## 5. Runtime / Lifecycle Semantics

### 5.1 Resolving and compositing

Work happens in two stages, cached at different levels.

**Stage A: per art.** The cache key is the art hash, the size, the variant
(state and step), the frame and the pack.
1. **Colour.** Each block resolves to one pack colour from its material.
   A block with a shade stop takes that shade (§4.2). Otherwise the
   `pattern` rule picks it, keyed to the block's position within its own
   sheet and a fixed seed. Then `edges` apply (lips and rounding), and
   `joins` with neighbours inside the same art. There is one colour per
   block.
2. **Placement rules.** `rim`, `edge: 'torn'` and `overlay` apply within the
   art.
3. **Surface rules** of the material, within its cluster in the sheet:
   - **Liquid** (`LiquidRule`):
     - The top row of a liquid cluster is its **waterline**.
     - Cells touching another block take the **foam** shade.
     - Below the waterline the colour steps one ramp shade darker every
       `every` rows, at most `max` steps: the **depth bands**. Cells on the
       cluster's open outline below the waterline take the deepest band,
       so a small puddle keeps a visible rim.
     - **Glints** are sparse cells, chosen by the seed, that blink at the
       lightest shade on the palette-cycling clock.
   - **Glare** (`GlareRule`): one or two diagonal streaks run across a glass
     cluster from its lit corner (top-start), `offset` shades lighter.
   - Glare cells and a glass cluster's shaded outline are **opaque**: they
     cover what lies beneath fully, so a pane reads as glass at any cover.

The result is a local raster. Each cell keeps:
- its resolved colour, its ramp offset and its `BlockRef`;
- the index of its sheet in the variant's stack, for taps (§5.5);
- the active properties stage B reads: thickness, opacity, light, surface
  and reflect.

A cell under glass or mist inside the same art also keeps the colour and
`BlockRef` of the topmost solid block beneath it. The raster is independent
of where the art is placed. Stage B reads `BlockRef` to look up contact
shades for the receiving block, and to find light sources.

**Stage B: per page scene.** Placed rasters are composited in tree order
into the height map. Then, in this order:
1. **Contact.** A piece darkens what it rests on, and nothing else. For
   each block of its support (§4.4), the block just below it darkens by the
   pack's `contact` stops, plus the receiving surface's extra `shade`, one
   block deep, never past the darkest shade. It applies only where that
   block belongs to a piece earlier in tree order; where supports overlap,
   the strongest wins. Height alone casts nothing: a jar darkens the shelf
   lip beneath it for its own width, and the wall around it stays clear.
   This replaces the diagonal drop shadow of 0.2.0.
2. **Reflection.** A reflecting cluster (`reflect`) mirrors the composited
   cells above its top surface into itself: the row k blocks below the
   surface shows the cell k blocks above it. The mirrored colour is mixed
   toward the reflecting block's colour by `ReflectTable.mix`, and more
   with each row by `fade`. **Ripples** shift alternate mirrored rows by one
   whole block, stepping at `ripple.fps`. Any reflecting block she places
   gets this; there is no reflection component. The liquid's highlights
   (waterline, foam, glints) stay on top of the reflection. A column does
   not mirror the material the liquid lies on at its surface, so a puddle on
   planks and a tank against a wall are seen through rather than mirrored.
3. **Glass and mist** show the colour composited beneath them so far
   (glass over water shows the water), covered by
   the colour's `cover`, else the material's, else the pack default in
   `GlassTable`.
4. **Light.** Emitting blocks reach cells within their radius, in
   `LightTable.levels` quantized strengths that fall off with distance. Each
   receiving cell answers by its `surface` (`SurfaceResponse`):
   - **matte:** moves toward the light's colour;
   - **glossy:** also lifts toward its ramp's lightest shade near the light;
   - **metal:** takes the light's colour strongly, lifts furthest when lit,
     and darkens more where it receives contact.

   Emitting blocks themselves are drawn `LightTable.emit` stops lighter,
   so a lamp is the brightest thing in its light.

So a brass lamp, a tiled floor and a wool rug under the same candle each
answer differently. The shader layer (§5.9) reads the same `surface`
property for its smooth highlights.

Every result is one colour per block, computed only from pack data. Text
frames and functional block contents are then drawn above their own node's
art. The platform bands (§5.8) are drawn last.

**What invalidates stage B.** A region is recomposited when any of these
change in or near it:
- a placed raster within the region, or its position;
- anything resting on it, one block above (contact);
- anything beneath a glass or mist cell;
- anything above a reflecting surface, as far as its depth;
- anything within the radius of a light;
- the page size or the pack.

The canvas recomposites by 32×32 tiles. Each tile is computed from the
pieces that can reach it by the rules above and is kept while they are
unchanged, so moving one piece recomputes only the tiles near its old and
new places. Stage A caches stay valid across moves.

### 5.2 Layout and sizing

A block room's page is one block canvas, as wide as the content column
holds blocks (§4.1) and as tall as its content. Everything on it lands on
the grid.

- **Whole blocks everywhere.** Every node's box is a whole number of blocks
  in both directions, at a whole-block position. `gap` and `padding` are
  in blocks. Flow containers (`stack`, `row`, `list`) place their children
  as in renderer §5.3, so a position is always a sum of whole blocks.
- **Measure, then round up.** A text frame is laid out with the real font
  in the width its parent gives it, then its height is rounded up to whole
  blocks. A control is its content (its label) plus its skin's border,
  rounded up, and never smaller than the minimum hit box (§4.1). A
  container is its children plus `padding`, rounded up.
- **Skins follow their node.** A node's skin is drawn at its box. A `nine`
  skin keeps its corners and borders and repeats its centre; a `repeat`
  skin repeats; a `fixed` skin keeps its size (§4.6). When text grows, its
  frame, its container and their skins grow with it.
- **Canvas.** A `canvas` places children by `x y w h` and `anchor` in
  blocks, mirrored in right-to-left languages (§4.1). A child's `h` is a
  minimum: text inside it grows it downward, and a grown child does not
  move its siblings (the checker reports overlaps, §7.1). The canvas is as
  tall as its lowest child. Flow containers and canvases nest freely.
- **Backdrop.** Where nothing is placed, the page shows the pack's
  `page.backdrop`. The page's canvas is at least as tall as the visible
  page, so the backdrop fills the screen below short content and the
  space the shell reserves at its end. Text without a `colour` takes
  `page.text`.
- **Drawing.** The page's canvas draws only the tiles near the visible
  part while it scrolls; layout covers the whole page.
- **No jump on arrival.** Text is native, so it is measured once before
  the page shows. A page appears only after its first layout settles, at
  most a few frames after it opens; a later reflow (a language or text size
  change, new data) moves whole blocks, with the pieces' move transition
  (§5.10).
- **When layout is redone:** the language, the system text size, the
  column width, the density, the pack (its fonts change text metrics), or
  any content changes.
- Reflow is the platform's: a `row` wraps when its children do not fit. Her
  art never decides reflow.

### 5.3 Script art evaluation (scripts on)

- Script art runs in her room's engine under the engine's limits.
- It is cached by art, size, state set and value.
- It is evaluated when a size is reported or a bound value changes, never
  per frame.
- **Budget.** At most 10 redraws per second per page reach the renderer,
  each changing at most 40×40 blocks (provisional, §7.3). Later redraws merge. State switches are unaffected:
  they are local (§4.4).

### 5.4 Animation

- **System motion** runs on the UI thread at the display's frame rate: page
  transitions, sheets, the dialog, her body being dragged, and the dock.
  Layers move by physical pixels, so blocks stay crisp.
- **Movement is smooth; content changes in steps.** Anything that changes
  position (a transition, a particle, a pressed offset) moves smoothly,
  aligned to physical pixels, as a layer above the scene (§5.10). What a
  block shows changes in steps, like pixel art: `frames` play at 4–12 fps,
  and palette cycling runs at up to 10 steps per second. Playback is the
  renderer's.
- **Playback.** The renderer computes the tiles of one 4-second loop in
  which every frame rate (4, 6, 8, 12 fps), palette cycling and ripples
  step a whole number of times. Each distinct tile is uploaded once, and
  the UI thread picks the tile for the current step. Taps, reveal and
  covering use the step currently showing.
- **At rest, everything sits on the grid.** A moving piece lands on whole
  blocks, and the scene's contact, glass and light are recomputed there. A
  block in motion is still one 3pt block of one colour, so motion never
  adds a second resolution (§0).
- **Provisional limits per page** (§7.3): 30 animated art pieces, and
  palette cycling over 30% of the visible area.
- **Reduced motion.** Frames hold frame 0 and cycling stops. System motion
  follows the navigation rules.

### 5.5 Interaction

- Controls and `me` handle their own events (§4.7).
- A `tap-area` takes taps anywhere in its box and reports
  `{ type: 'event'; node; event: 'tap'; value: { x, y, sheet, block } }`:
  block coordinates in its art; the `BlockRef` of the topmost block there
  and the index of its sheet in the art's current stack, both absent on an
  empty cell. She can look up the block's properties (§4.2.1).
- **Hit priority, highest first:**
  1. the platform bands' own buttons and the bar (§5.8); beside them a tap
     reaches the page;
  2. `me`;
  3. her controls and `tap-area`s, topmost first;
  4. art, which passes taps through.

  So a `tap-area` covering `me` never receives the tap; `me` opens the
  dialog once. Covering `me` with a `tap-area` is also a checker error.
- **Long press** (500 ms without moving) belongs to the platform below the
  bands and `me`, which keep their own long press (navigation §5.6):
  - **Use mode:** on text, or on a node that holds text, it reveals the
    text, covered cells excepted (§4.8). Elsewhere it does nothing. A long press never fires a
    control's `click` or a `tap-area`'s `tap`.
  - **Arrange mode** (building system §14), entered only from the profile
    menu (navigation §5.5): on uncovered text it reveals the text; on
    anything else it lifts the topmost node under the finger. While lifted,
    what lies beneath it shows. Dropping it elsewhere moves it (a structural
    patch); dropping it back in place changes nothing. What lifts and where
    it lands are building system "Use mode and arrange mode": a generated
    list item lifts its stored ancestor, and a text frame with its own skin
    lifts from anywhere on it instead of revealing.
- Dragging on art is deferred (§8).

### 5.6 Pack switching

Switching packs clears the stage A and B caches, re-resolves every block,
and redoes layout for the new fonts. Unchanged:
- saved structures;
- anchors and explicit canvas coordinates;
- states and data.

Flow-laid-out nodes may move on screen when the new fonts change text
metrics. A pack that fails its gate cannot be selected.

### 5.7 Starter layout

The app bundles a starter Today and her starter room. They are built from
official blocks in the format of §4, and from official blueprints whose
bundled code supplies their data and behaviour. They are presented as what
she brought when she moved in, and they work with her scripts switched off.
From the first launch they are hers: every change goes through the
room history and can be undone (design_patch_log).

**What they are.**
- **Today** is her desk, seen close up: a window with the land outside by day
  and by night, a desk lamp, her figure on a pile of books, and the tasks on a
  planner that lies open below. Up to three goals not yet reached hang on the
  wall as notes; with none, a picture and a plant hang there. In a glass jar
  one more group of fireflies gathers with every quarter of the tasks done. A
  task is written on a sheet of the same paper.
- **Her room** has a large window with curtains, a bookcase, a floor lamp, a
  garland, a rug, a cushion with her figure (tapping her opens the floating
  dialog), and a potted plant whose art steps with the times it was watered
  (0, 1, 3, 6, 10).

**What holds for both.**
- They stand on the same wooden floor, so the way from one to the other is one
  space.
- **Lamps come on by themselves** below a daylight of 0.6, from dusk until the
  morning. Text stands on paper with a string of small lights down both edges:
  one area light over the whole sheet, so it reads at night however long the
  list is. No more than four pieces give light.
- They fit the narrowest column. The page ends with 40 empty rows, so its last
  things come up above the bar.
- What was added to an older shape of the room goes on a second sheet of that
  paper (design_patch_log §5.9).
- Their words are translation keys. A key an older shape used stays in the
  locale files, because rooms made from it still name it.

### 5.8 Platform bands and the navigation bar

From the top, above her world:
1. system (dialogs and toasts);
2. navigation (the bar and the back button);
3. her body (navigation §4.8).

Nothing she builds draws above these bands.

The bar itself is one glass for the whole app (navigation §5.4). The pack chooses the
look of the buttons beside it.

The buttons' look comes from the pack's `chrome.navBar`:
- `pixel`: official block art;
- `smooth`: native translucent buttons, with no blocks.

Their icons are official half-grain art in both. Her body in its band
is drawn on the 3pt block grid, like her figure in a room.

### 5.9 Two lighting layers

A page of the shell is lit once into a still picture and drawn again only for what
changed; what moves by itself is drawn over it
([design_world_engine.md](design_world_engine.md) §4.2, §4.3). What this section says
about light holds for that picture and for a page drawn live alike.

Light is drawn in two layers, like Minecraft's own lighting and a shader
pack:

1. **The shader layer: the normal look, on by default.** A real-time GPU
   pass lights the page every frame from unlit buffers, the way a Minecraft
   shader pack lights blocks. Nothing in the buffers is light; all light is
   computed. The contract below comes from the shader spike
   (plan_block_world Track, report in `local_notes/pixel_test/shader-spike/`).
2. **Quantized light: the fallback.** With the shader layer off, the stage
   B rules of §5.1 light the page: contact, reflection, glass and mist, and
   light by surface, with water and glass reading as water and glass
   (waterline, depth bands, foam, glints, ripples, glare). Every result is
   one colour per block.

**Why light may be smoother than blocks.** Her world has one resolution
(PRINCIPLES §2.5): every material is one colour per block, and she and the
platform draw with the same blocks. Light is not drawn by anyone. It is
computed from the blocks she places: emitters, `surface`, height, glass,
water and planes. She controls it exactly as the platform does, by placing
blocks, so smooth light adds no resolution that only the platform can draw.

#### 5.9.1 Buffers

The canvas builds four page-sized images, one texel per block, from the
stage A rasters (§5.1). Like stage A, they are rebuilt only in the tiles a
change can reach (§7.3).

| Buffer | Channels |
|---|---|
| `albedo` | The block's material colour: its pack colour with pattern, joins, rims, torn edges, liquid depth bands and shade stop (§4.2). **Painted light marks are left out:** edge lips (`EdgeRule.lip`), glass glare (`GlareRule`), liquid glints and foam offsets, and the emitter lift (`LightTable.emit`). They encode a fixed light direction, and moving light would contradict them. The fallback layer keeps them. |
| `geometry` | Height (summed `thickness`, §4.5); the height of the solid surface beneath any glass, mist or water, which is what casts shadows; `surface` and whether the block emits light; the light weight (1; text frames do not change it, §4.8). |
| `optics` | Depth plane; `opacity`; `reflect`; whether the cell is an opening (below); cover (0–1); for reflecting cells, the first row of their reflecting column (the waterline). |
| `backing` | For glass, mist and water, the colour of the solid block beneath. |

**Openings.** Sunlight enters through a glass or mist cell, not a
reflecting one, whose top solid block beneath is on the `far` plane, or
which has nothing beneath it. What she sees through it is outside, so light
comes in through it. A window is glass over far scenery (sky, hills); a jar
of honey against a wall is not. No flag marks a window: she makes one by
placing glass over far art. Opaque blocks in front, such as a frame or its
bars, cut the beams. Open holes without glass are not openings in this
version.

**The sky behind glass.** The page backdrop is not scenery. Where glass or
mist has nothing of hers behind it, only the backdrop, it shows the sky of
the moment instead (the sky keyframes, §5.9.3), and it is an opening. Her
own far art behind the glass still shows instead. With the shader layer off
the same cells take the sky colour of the hour as a flat colour. In
daylight that sky is brighter than the room: near white toward the sun,
a little overexposed at the frame, with a soft glow onto the wall around
the window (`windowLight.spill`). At dusk the window is the brightest,
warmest thing on the page.

**The sun's path.** The page's right edge is east and its left edge west,
in every language (never mirrored). The sun rises in the east and sets in
the west along one continuous arc through the local time: in the morning
light enters from the right and travels left, low, long and warm; at noon
it falls steeply and short; at dusk it enters from the left, long and
orange; after sunset there is no direct sun. The shader pack gives the
exterior sky colour, the direct sun colour and its strength by hour
(`exterior`); between entries they ease, with no jump. This is art
direction, not astronomy: no latitude, season or location is read.

**Light through a window.** Each run of glass in an opening emits from its
lower edge along the sun's direction:
- **in the air**, as a beam: in-scattered light, brightest at the glass,
  fading with distance, with soft edges; mullions and bars cut it into
  separate beams;
- **where it lands**, as a soft pool on the surfaces it reaches (a desk, a
  floor, a wall), the window's shape still readable in it; a solid block on
  a nearer plane stops it;
- its reach follows the sun's height: long at low sun, short at noon.

It is light, never paint: blocks keep their colour, and text keeps its own
(§4.8). In `block` sampling, surfaces take one lit colour per block, but
the beam in the air stays smooth.

**Light toward the viewer.** Bright things also glow toward the reader: the
visible part of an emitting block, a bright opening and a sunlit pool feed
a soft, wide halo drawn in front of the scene (after materials, her figure
and particles, before text). It reaches a little over the outlines of
nearby objects, so a plant in front of a lit window is softly eaten by the
light. Brighter, larger sources spread wider. It does not move by itself.
It adds to the bloom of pass 8; it does not replace it.

**Sunlight on the page, from behind the reader (off by default).** A pack
may also shine daylight through an imaginary window behind the reader onto
the whole page, as soft patches cut by its bars, with an optional layer of
slowly swaying leaf shadows (frozen under reduced motion). It follows the
sun's path. Warm Cabin ships it off (`pageWindow.enabled: false`): the
leaves kept an idle page redrawing, and the look is not settled. A room
switch for it is deferred (§8).

**Uniforms.**
- **Lights.** Each art piece with emitting blocks is one light, coloured
  by its emitting blocks' base colour and raised above their surface. Its
  shape, reach, core, falloff and strength come from the piece's `light`
  (§5.9.5); without one it is a point at the centre of its emitting cells
  whose reach is the largest `light` radius among those blocks, scaled by
  the shader pack's `reach`. At most **4 lights** per page are computed,
  nearest the visible area first; an area light is one of them
  (provisional, §7.3). Every emitter, lit or not, still glows.
- **Sky.** Sun direction, sunlight colour, sky colour and daylight, from
  the device's local time through the shader pack's keyframes: the sun's
  direction from the sun's path, its colour and strength from `exterior`,
  the indoor sky colour from `sky`. This is day and night in the shader
  layer. Once the sun is down, daylight is 0 and no direct light falls. The sky colour never falls below the
  pack's `skyFloor`, channel by channel, so the darkest hour is dim, cold
  and blue rather than black, and lights still stand out from it.
- **Clock** for ripples, and the user's settings (reduced motion).

#### 5.9.2 Passes

One fragment pass evaluates, for each physical pixel:

1. **Normal** from the height map, smoothed across blocks or flat per block
   (`normals`).
2. **Ambient**: sky colour, darkened where higher neighbours stand close
   (contact occlusion). It takes the place of the fallback's contact
   shadows, which are not drawn into `albedo`.
3. **Direct light** from the sun and each light: by the normal, falling to
   zero at the light's reach, with a soft shadow found by marching the
   height map toward the light. The march reads each block row (or column,
   along the longer axis) it crosses once, at its middle, so a thin edge is
   never skipped and leaves no stripes.
4. **Specular** by `surface`: glossy catches a narrow highlight; metal
   swings harder and takes the light's colour.
5. **Glass and mist**: the backing colour shows through by cover, or the
   sky where nothing of hers is behind. Sunlight through openings travels
   as beams in the air and lands as soft pools (§5.9.1, "Light through a
   window").
6. **Water**: reflecting cells mirror the lit scene above their waterline,
   with moving ripples, fading with depth.
7. **Emission**: emitting blocks add their own colour.
8. **Air**: bloom around lights, haze toward the sky colour by depth
   plane (far most, near none), and the halo toward the viewer.
9. **Grade**: a soft shoulder keeps highlights from clipping.

**Sampling.** The shader pack chooses how light meets the grid:
- `continuous` (default): every step per physical pixel. Light, shadow and
  highlights move smoothly across blocks; each block's material stays one
  colour.
- `block`: steps 1–7 once per block, at its centre, so each block shows one
  lit colour; air (step 8) stays smooth unless `softAir` is off. `levels`
  (3–8) may quantize the light amount (not the final colour), for a stepped
  pixel-art look.

Both modes ran at the same frame rate in the spike, so the choice is the
pack's look, not performance.

#### 5.9.3 The shader pack

Official, data only, separate from style packs. The user chooses one, as
with style packs; the first release has one.

```ts
interface ShaderPack {
  id: string; name: TextKey; version: number
  sampling: 'continuous' | 'block'   // default 'continuous'
  normals: 'smooth' | 'block'
  softAir: boolean                   // block sampling: bloom and haze stay smooth
  levels?: number                    // block sampling: 3–8 light levels; absent = smooth
  reach: number                      // scales every light's radius
  lightLimits: { reach: number; strength: number }   // the most a placed light may set (§5.9.5); Warm Cabin: 96 blocks, 1.5
  ambient: number                    // ambient strength
  occlusion: number                  // contact darkening strength
  shadow: { strength: number; softness: number }
  specular: Record<'glossy' | 'metal', { strength: number; tightness: number }>
  water: { mix: number; fade: number; ripple: number }
  windowLight: { strength: number; length: number; softness: number;
                 scatter: number; pool: number; spill: number }   // Warm Cabin: 0.76, 46 blocks, 1.15, 0.68, 0.42, 0.18
  exterior: Array<{ hour: number; sky: RGB; sun?: RGB; strength: number }>   // the outside: sky, direct sun, by hour
  viewerHalo: { strength: number; radius: number; window: number; lamp: number; pool: number }   // Warm Cabin: 0.28, 7 blocks, 1, 1, 0.28
  pageWindow: { enabled: boolean; strength: number; leaves: boolean; leafShade: number }   // Warm Cabin: off
  bloom: number
  haze: Record<'far' | 'mid' | 'near', number>
  sky: Array<{ hour: number; sun: [number, number, number]; sunlight: RGB; sky: RGB; daylight: number }>   // indoor ambient; Warm Cabin derives sun, sunlight and daylight from `exterior`
  skyFloor: RGB                      // per-channel lower bound of the sky colour (Warm Cabin: #687A9E)
  grade: { shoulder: number }
}
```

#### 5.9.4 Rules

- It never moves anything, never changes a block's material and never
  takes taps. Under reduced motion its moving parts (ripples) hold still.
- **Text keeps its colour unless she lets light in (§4.8).** The cells
  beneath a frame are lit like any other cells. The glyphs are native
  text, so they take one tint, the light at the frame's centre, weighted
  by the frame's `lit`; at the default 0 they keep their colour. An
  `outline` she sets is drawn as a stroke all around each glyph (eight
  directions at device scale) and takes the same tint. The reveal is drawn
  above the light, unlit, so every frame stays readable on demand
  (invariant 15).
- Particles and pieces in a transition take the light at their centre.
- **Lamps by day.** The light a lamp casts (pass 3) fades as daylight
  rises, so a lamp left on at noon hardly shows on the page; its own glow
  (pass 7) stays. Whether a lamp is switched on is hers (below).
- **Time in bindings.** Bindings can read the local hour and the daylight
  level, `$sky.hour` (0–24, minute precision) and `$sky.daylight` (0–1),
  so art can follow the day with her scripts off: a lamp drawn with an off
  and an on step, `:art-value="$sky.daylight < 0.3 ? 1 : 0"`, switches
  itself on at dusk.
  - One local-minute clock drives both the light and the bindings, and
    `daylight` is the pack's own curve for that minute (the sun's strength
    in `exterior`; 0 once the sun is down), so a lamp and the light on the
    page always agree. The clock runs only while something reads it.
  - Only open pages whose bindings read `$sky` receive it, at most once a
    minute and only when the minute changes; the logic layer re-evaluates
    only the expressions that read it. A page without `$sky` does no
    extra work. It is read-only and is not a script API.
- Users may turn it off to save battery or on low-end phones; the platform
  turns it off under low-power mode and below a measured device tier. Then
  the fallback draws the page, painted light marks included.
- The checker judges both layers (§7.1); the visual review looks at both.

#### 5.9.5 Light sources

A light comes from blocks she places (§5.9, "Why light may be smoother
than blocks"): where its emitting blocks are, and their colour. How it
spreads is hers to set on the piece, as a game engine sets its lights:

```ts
interface LightSpec {               // the `light` of a placed piece (§4.5)
  shape?: 'point' | 'spot' | 'area' // default 'point'
  reach?: number                    // blocks; default: the blocks' own radius × pack.reach
  core?: number                     // 0–0.9 of the reach at full strength; default 0
  falloff?: number                  // 0.5–4, how fast it fades past the core; default 2
  strength?: number                 // 0.25 up to pack.lightLimits.strength; default 1
  aim?: number                      // spot: degrees, 0 = toward the page's right, 90 = down, never mirrored; default 90
  cone?: number                     // spot: the cone's full angle, 10–150°; default 60
  edge?: number                     // spot: 0–1, how soft the cone's edge is; default 0.3
}
```

- **How she writes it.** Template props have no object kind, so the light
  is written as flat props on the placed piece, each bindable like any
  prop; the render node carries them as one `light` (renderer §4.3):

  ```html
  <stack id="lamp" art="lamp" light="spot" :light-aim="leader === 'jay' ? 60 : 120"
         light-reach="40" light-core="0.3" light-cone="50" x="47" y="28" w="6" h="2" />
  ```

  `light` is the shape; the fields are `light-reach`, `light-core`,
  `light-falloff`, `light-strength`, `light-aim`, `light-cone` and
  `light-edge`. A field without `light` makes the piece a `point`.

- **Shapes.**
  - `point`: from the centre of the emitting cells, in every direction. A
    table lamp, a candle.
  - `spot`: from the same centre, only inside the cone around `aim`,
    fading over its `edge`. A lamp over a sign, a beam onto a desk. The
    cone is in the page's plane; light still rises from the emitter's
    height, so a spot casts the same height-map shadows as a point.
  - `area`: from the whole box of the emitting cells. Distance is
    measured to the nearest point of that box, and light arrives from that
    point, so a strip of glow blocks across the top of a room lights the
    whole row beneath it, and a lit panel lights the wall in front of it.
    An emitter that is not a box is lit as its box. An area light costs one
    of the 4.
- **Fading.** Within `core × reach` a light is at full strength; past it,
  it fades as `(1 − smoothstep(core·reach, reach, d))^falloff` and is
  zero at `reach`. The defaults (`core` 0, `falloff` 2) are the light of
  0.6.1, so a piece without `light` looks as it did.
- **Limits are the pack's, not hers to pass.** `ShaderPack.lightLimits`
  gives the largest `reach` and `strength` (Warm Cabin: 96 blocks, 1.5). A
  value past a limit, or outside a range above, is clamped, and the checker
  warns (§7.1). Night stays night: lights add to the sky's floor, they
  never lift the whole page by themselves.
- **What is not hers.** The colour of a light is its blocks' colour, from
  the pack (ADR-0004); a light needs emitting blocks, so there is no light
  without a lamp; the sun, the windows and the page window stay the
  platform's (§5.9.1). Switching a lamp on and off stays as it is: art with
  an off and an on step, bound to `$sky` or to her data (§5.9.4).
- **She can see it** (PRINCIPLES §2.5). Her view lists each light with its
  shape and values, and says which lights the page computes and which,
  past the 4, only glow (design_her_view §4.3). A picture at an `hour` shows
  what they light (design_her_view §4.3.1).
- **Which 4.** The lights nearest the visible area, measured from each
  light's box of emitting cells, so a long strip whose centre is off screen
  but which reaches into it is still picked. The shader, her view and the
  checker pick the same way.
- **The fallback** (stage B, §5.1) has no limit of 4 and keeps its
  quantized light steps. A piece without `light` lights from each emitting
  cell, as before. A piece with `light` is one source, computed from its
  whole art, not tile by tile: a point or spot from the centre of its
  emitting cells, an area from their box, in their average colour, with
  the same reach, core, falloff and cone, so the shape matches the shader's
  and does not break at tile edges.
- **Bindings.** Every field may be bound, like any prop, so a spot can
  follow the score's leader or a lamp can grow at dusk; a change is a
  uniform update, not a rebuild of the buffers.
- **The checker.** Text under the light is measured as before (§7.1). The
  night advice names light first and, now that she can shape it, says how:
  a light near the text, a longer reach or a larger core, or an area light
  for a wide row (design_her_view §4.4).

### 5.10 Effects and transitions

Effects are made of blocks: every particle is one 3pt block of one pack
colour, chosen by `BlockRef`. Particles move smoothly (§5.4).

**Effect types are official**, like block types. She uses them by name and
cannot invent new ones; when and where she plays them is hers.

```ts
interface EffectType {
  id: string                                // 'puff', 'pop', 'sparkle', 'confetti', 'hearts', 'dust', …
  blocks: BlockRef[]                        // default particle colours
  count: number; life: number               // particles per play; lifetime in ms
  motion: { speed: number; spread: number; gravity: number; drag: number }  // blocks per second, degrees, …
  direction: number                         // default direction in degrees: 0 toward the end, -90 up
  shrink?: true                             // particles shrink to nothing at the end of their life
  params: ('blocks' | 'count' | 'direction')[]   // what a caller may set
}
```

**Her effects.** An `effect` node plays its type when its bound `play`
value changes to a new value, or once when it appears with `play="appear"`:

```html
<effect type="confetti" :play="doneCount" blocks="paint:honey, paint:rose" />
```

This works with her scripts off: a binding and a patch are enough. Taps
pass through effects.

**Transitions are the platform's.** Every change of a room's tree (hers,
the user's from arrange mode, an undo, redo or restore) is animated:

| Change | Transition (Warm Cabin v0; to be designed with the author) |
|---|---|
| Added | Pops in from a point with a small overshoot (`pop`) |
| Removed | Squashes, then bursts into a puff of block smoke (`puff`) |
| Moved | Hops along a short arc and lands with a little dust (`dust`) |
| Art redrawn under the same name | A sparkle, then the new drawing (`sparkle`) |
| Undo, redo, restore | The same transitions; a pack may play them reversed |

- **What changed** comes from comparing the tree on screen with the next
  one, by node id and art hash (§4.9). So every source of change is
  animated alike. The room history's `changes` list (design_patch_log
  §4.3) gives the same answer and serves as a check.
- **The pack chooses the transitions** (`StylePack.transitions`, names of
  effect types). Each style pack can have its own feel; the rule of what
  is animated stays the platform's.
- **Transitions never block input.** A tap during a transition goes to the
  new tree. Her build (§5.10.1) holds at most one tap. A transition lasts at most 400 ms; a change that arrives during
  one finishes it at once.

**Moving together.** Whatever moves a node on screen moves what belongs to
it: its pressed offset, a transition, an effect played on it, a drag in
arrange mode.
- **Nested nodes follow their container** by default, text frames
  included, so a button's label sinks with the button and a sign's words
  travel with the sign.
- **`follow="id"`** on any node links it to another node that is not its
  container: it takes that node's on-screen movement as its own, and the
  followed node is the pivot. Her figure's speech line can follow her sign;
  two sibling pieces can travel as one. Whether to link is hers.
- **In arrange mode**, dragging a pivot lifts the followers whose place is
  a cell on a canvas: they move with it in the preview, and the drop moves
  each by the pivot's offset, all in one structural patch, so one undo
  restores them all. A follower whose place comes from a flow container
  (`stack`, `list`, `row`, `scroll`) cannot keep an offset: it stays in
  place in the preview and on the drop, and never blocks the drop. It
  still shares the pivot's press, transitions and effects. A node carried
  inside a moved container needs no move of its own. Links chain.
- When the pivot is dropped into a flow container, its offset is the
  difference between its old box and its box in the new layout, minus any
  movement that reflow already gives each follower. That layout uses the
  labels' measured sizes; if the destination wraps a label at a width not
  measured yet, a follower's final offset can differ from the pivot's
  until the page is measured again.
- A follower keeps its own layout; only movement is shared. A cycle of
  `follow` is a checker error, and the renderer ignores the link that
  closes it and reports a problem.
- Pages with an explicit `follow`, like pages with glass or mist, are
  drawn on one shared canvas, so a link or a beam can cross the edge of
  an inner `scroll`; their inner scroll regions do not use the native
  scroll path.

**Rules for both.**
- Effects and transitions draw below the platform bands (§5.8).
- They may pass over text and controls but never stay on them, and never
  take taps.
- **Reduced motion:** no particles; transitions become a short cross-fade.
- **Provisional limit:** 300 live particles per page, measured with the
  canvas (§7.3). Plays beyond it are dropped, oldest first.

#### 5.10.1 Her build

When she changes a room, the user sees her build it: after the change is
committed, the platform shows on the page what her patch changed, step by
step, in her patch's order. Nothing on screen is made up; every step is a
visible difference her change made. The
change itself is checked and committed exactly as before (§4.10): the build
is how the screen shows it, not when it happens.

**What is built.** A change committed by her (`actor: 'her'`), including a
room she builds (design_agent §4.5) and her `wall.place`/`wall.lift`
(design_music §5.2). Undo, redo, restore and the user's arrange changes keep
the plain transitions of §5.10.

**Steps are the net visible changes.** The build plays on the live page (world engine
§5.9). The renderer compares the page as last shown with the page now, as every
transition does. Only that
difference is built, never the patch's intermediate states: a pot she adds,
moves twice and redraws in one patch is laid once, at its final place, in
its final drawing. The changes are ordered by her patch:
- A change takes the place of the first op that touches its node: `add`,
  `move`, `set`, `bind`, `on`, `text`, `hide` or `remove` by node id, and
  `art.put` for every node drawn with that art. A change no op names (a
  label reflowing, say) goes with the step that caused it.
- An added subtree builds from the outside in: the container first, then
  its children in tree order, each its own step.
- Ops that change nothing visible (`script`, `bind` with the same result,
  `on`) make no step.
- Each step plays the transition of §5.10 for its kind: pop, squash and
  smoke, hop, sparkle. Until its step, an added node is not drawn, a
  removed one is still there, and a moved one stays where it was.
- A node that both moves and is redrawn hops to its new place first, in
  its old drawing; then its changed blocks are laid there.

**Art is laid block by block.** A node whose art is new, or redrawn by
`art.put`, does not pop in whole: its blocks are laid in a quick sweep, each
landing with a small pop.
- New art lays all its blocks; redrawn art lays only the blocks that
  differ, after the old ones that go have puffed away.
- The sweep runs bottom up, row by row, like building. A music wall runs
  left to right, column by column, in the order the music plays; a
  `wall.place` lays its note's blocks, a `wall.lift` puffs them away.
- Sheets of variants and states lay only what shows now.

**Timing.**
- The values below are provisional (§7.3).
- A step starts 350 ms after the one before, and an art's sweep takes
  20 ms a row (a column, on a music wall), at most 1.2 s.
- A whole build lasts at most 8 s. A longer one is played faster: gaps and
  sweeps shrink together, down to 80 ms a step; past that, the remaining
  steps play together at the end.
- Her builds queue: a second change committed while one plays starts when
  it ends. Where the engine folds several commits into one reload
  (design_patch_log §5.6), one build plays from the page as last shown to
  the newest version that loaded, its steps in the order of those patches.

**Her body follows her work.** Where her body shows (navigation §5.6), it
glides to beside each step's piece, on the side with more room, as the step
starts, and goes back to its placement when the build ends. This is not a
move: her placement, `movedBy` and pins do not change, and a pinned body
stays where it is.

**One tap ends it all.** A tap anywhere on the page finishes the build
playing and drops the builds queued for that page: the page shows the
newest committed version. That tap does nothing else, since what it would
land on may not be built yet; the next tap works as always. A drag of her
body, or any other change to the room, finishes them the same way. Back,
the dock and leaving the app are never held: they work at once, and the
page left shows its newest version when it is next seen. This is the one
exception to "transitions never block input" (§6): a build holds at most
one tap on the page.

**When the page is not on screen.** Her change lands as usual. Builds are
kept by page: each page her change made look different keeps one pending
build, from the page as the user last saw it to the head, in her patches'
order. A page plays its pending build when it is next shown, whether by
the dock, a push or a jump, and only then. The room's dock entry, if it
has one, shows a small mark (navigation §5.4) while any of its pages has a
pending build. A room she builds plays its whole build on its first page's
first open; a page she adds, on its first open. Pending builds last for the
app session; an undo or restore of that room drops them. A page's pending
build is also dropped when her change removes the page, or leaves no link
in the room that opens it: neither a `portal` nor a `push`, `sheet` or `go`
in the room's script names the page, and no such link computes its target.
That page could never be shown.

**Reduced motion:** no build. Her changes cross-fade as other transitions
do (§5.10), and her body does not move.

## 6. Invariants

1. She refers to blocks only by `BlockRef`. No colour value appears in her
   source, art, scripts or stored structures.
2. One block resolves to one colour, aligned to physical pixels. Her world
   has one resolution: half blocks appear only in official icon art in the
   platform bands, made of `paint`. Only the shader layer (§5.9) varies
   within a block, and only its light: every block's material is one colour.
3. A pack swap never changes saved structures, anchors, explicit canvas
   coordinates, states or data. Only colours, fonts, the navigation bar
   variant and flow-layout positions change.
4. Elevation effects depend only on block types, thickness, order and
   where pieces rest (their support), never on a layer index.
5. Text is never made of blocks. It is native text drawn above its own
   node's art and below art drawn later, and its size follows the system
   text size.
6. Every control's hit box is at least the minimum of §4.1, whatever its art.
7. Every shipped pack passes contrast for every recommended pair in
   `textOn`, on the block's interior colours and contact shade. Her pages
   may use any text colour on any block, and may cover text. Low contrast and
   covered text are warnings, never rejections. Official content (the
   starter layout and the platform's own pages) follows the recommendations
   and passes contrast.
8. Nothing she builds draws over the platform bands (§5.8).
9. A pattern is keyed to sheet-local positions with a fixed seed, so
   identical art resolves identically wherever it is placed. Scene effects
   are recomputed per scene.
10. State and step variants switch in the renderer without a message round
    trip. Script art never runs per frame.
11. Every page she can build works with her scripts switched off, given
    official blueprints, the data layer and her structural patches (§4.10).
    Script art only adds to it.
12. `me` always opens the floating dialog on tap, once, whatever surrounds or
    covers it. Only the platform bands rank above it in hit priority.
13. Reserved behaviours are never executed in this version. When they are,
    they never damage functional blocks or their data, and damaged
    decoration can be undone.
14. A block's properties come from its type alone, through the property
    registry. No pack, colour or placement changes them, and no stored
    structure contains a property value.
15. Every text frame can be read on demand. A long press reveals the
    uncovered part of a frame at 4.5:1 or better; covered cells stay on
    top. Covered text shows when
    the covering art is lifted in arrange mode (§4.8). Screen readers always
    read it.
16. Every block, in motion or at rest, is one 3pt block of one colour.
    Positions move smoothly; at rest, every block sits on the grid.
    Effects and transitions never take taps, except that her build holds
    at most one tap on its page (§5.10.1), and never draw over the
    platform bands.

## 7. Failure Modes and Validation

### 7.1 Checks

**Where the checker renders.** Every page, at:
- the narrowest column (§4.1);
- the largest system text size;
- each of English, Simplified Chinese and the pseudo-locale;
- the current pack, and every pack listed for release.

The renderer re-checks at run time and reports a `problem`.

| Check | Rule | Where |
|---|---|---|
| Unknown reference | Every `BlockRef` names an existing type and colour | Checker |
| Properties | Every official block type's properties are registry ids with values of the right kind and range | Content gate |
| Quiet faces | On a 24×24 face of every material colour, at least 60% of blocks are at the base shade; cycling patterns exempt (§4.3) | Pack gate |
| Grain | Her art is block grain. Official half-grain art uses only `paint`, is at most 32×32 and appears only in the platform bands. | Checker, content gate |
| Shell chrome | The pack has `chrome` with its four text colours, the `bar`, `tab` and `ring` skins and the five icons (`bad-chrome` otherwise). At 3:1 or better: `ink` over `outline`; `inkMuted` over every colour of the `bar` skin under an icon, and over the smooth bar composited on black and white, blurred and solid; `inkActive` over the `tab` skin under each icon and over the raised circle; the back arrow over its face in both directions, at every density (navigation §5.10) | Pack gate |
| Default skins | Every pack has a default skin for each control type, covering every state the control can enter, with a `nine` stretch whose centre holds the largest label at the narrowest column | Pack gate |
| Skin fits | A skin covers its node's content box at every checked size | Checker |
| Variants | Every state the node can enter, and every step its value can reach, resolves to sheets | Checker |
| Text inside | Text stays inside its frame. Long words are split with hyphens, never across the frame. | Checker, renderer |
| Text pairing | Text colour is recommended on the material beneath it (`textOn`). A warning on her pages; an error on official content. | Checker (warning) |
| Contrast | Text colour vs the worst composited colour beneath it after stage B (glass and shadow included), outline and glow counted: at least 4.5:1, or 3:1 for large text. A warning on her pages; an error on official content and for a pack's recommended pairs. With the shader layer, the lit result at the brightest light the frame receives through the sky keyframes, with its page's lights on, is checked by the same rule. At the darkest light it is reported as advice only, never an error: night is part of the atmosphere, and the reveal and the increased-contrast setting keep every frame readable (invariant 15). | Checker (warning), pack gate |
| Reveal | Every text frame is reachable by a long press, and the revealed part reaches 4.5:1 | Renderer |
| Tap targets | Hit box at least the §4.1 minimum at every supported density | Checker, renderer |
| `me` uncovered | No `tap-area` overlaps `me` | Checker |
| Text uncovered | Art drawn later covering a glyph of a text frame is a warning on her pages (lifting the art in arrange mode shows the text) and an error on official content | Checker (warning), renderer |
| Controls usable | Judged by outcome, in every room. Art drawn later may overlap a control's skin, but not its label (its text, or its inner art when it has no text) or the cells its `focus` variant adds. No `tap-area` above a control overlaps its hit box. | Checker, renderer |
| Depth | At most the depth cap per cell | Checker, renderer |
| Data steps | Neighbouring steps differ visibly: at least 12 blocks change | Checker |
| Containment | A child's art stays inside its container unless the container allows overflow | Checker |
| Canvas width | Canvas content stays within the narrowest column from its anchor. A warning on her pages; an error on official content, where the room compiler rejects it (§4.11). | Checker (warning), room compiler |

**Where the checker runs.**
- **On the device, before a change is committed.** Her patch and the
  user's arrange-mode drop are checked offscreen against the room as it
  is, with the current language, pack, column and text size, plus the
  narrowest column and largest text size for that language and pack. Only
  what the change can reach is checked again (the moved subtree, its old
  and new place, the siblings and clips around it, the tiles its light,
  shadow or contact touch). A check that is stale, failed or unfinished
  never authorises a write. On her pages most results are warnings and do
  not block; errors (§7.1, "an error on…") do.
- **Before release, over every bundled page**: the full matrix above
  (narrowest column, largest text size, the three locales, every release
  pack), with the platforms' own fonts and both lighting layers. Web and
  Android first; iOS when a device is available.
- Combinations her page was not checked in on this device (another
  language or pack) are reported as unverified, never as failures.
- Until the checker is built, a change passes the structural check of
  §4.10 only.

### 7.2 Independent visual review

In the studies, automatic checks passed pages with visible bugs: a
misplaced checkbox and an unskinned input. So after the checker passes, a
review model other than the builder looks at the rendered pages at the
checked sizes. It reports problems back to her (building system §12). The
choice of review model and the schedule are open (plan_block_world §12).

### 7.3 Provisional limits

The values below were checked on the Android emulator, release builds, in a
standard phone profile and a 2-core low-spec profile (2026-11-24; report in
`local_notes/pixel_test/`, plan_block_world Track). The emulator uses the
host's GPU, so its numbers are optimistic, and steady 60 fps is not yet
shown. All limits stay provisional until a physical low-end phone is
measured.

| Limit | Value | Emulator evidence (Skia, fps average/lowest second) |
|---|---|---|
| Sheets covering one cell | 16 | Scrolling 16 and 32 sheets: about 52–57 standard, 55–57 low-spec; 16 leaves room for animation and effects |
| Live particles per page | 300 | Not yet measured; set with the canvas (milestone 2) |
| Animated art pieces per page | 30 | 30 pieces at 8 fps: 56.5/55 standard, 52.5/51 low-spec |
| Palette cycling area | 30% of the visible area, 10 steps per second | 51.2/48 standard, 50.7/42 low-spec, with the JS thread dropping to 9 fps. Cycling must run on the UI side, never stepped from JS |
| Script-art redraws per page | 10 per second, each at most 40×40 blocks | 10 Hz updates all visible: P95 about 48 ms standard, 19 ms low-spec. 20 Hz at 40×40 dropped slots |
| Data steps per literal art | 12 | Not a performance limit |
| Art frame rates | 4, 6, 8 or 12 fps | 8 fps measured; 12 fps not yet measured |
| Lights computed per page | 4, an area or spot light counting as one | Not yet measured with spot and area lights; measure on a physical phone before raising it |
| Recompositing after a move | Only tiles the moved piece can reach | Desktop: median 0.6 ms for the 106×96 demo; not yet measured on a device |
| Shader layer | All passes on, every frame | Production canvas, 106×96 dusk room, 2026-11-25: desktop Chrome 60 fps in both modes; standard emulator 40.8 continuous, 35.5 block (the spike measured 37.9 in the same session); low-spec emulator 53.0 continuous, 60.0 block. Drag to changed pixel, median of five: 7 / 26 / 46 ms; the light follows the finger on the UI thread while JS is busy. Not yet measured on a physical phone |
| Lights computed per page | 4 | The spike's limit; more lights not yet measured |
| Her build's pace (§5.10.1) | 350 ms a step, 20 ms a row of art, at most 1.2 s an art and 8 s a build | Not yet measured; to be set by watching the blocks land and her body follow on a physical phone |
| Shader buffer rebuild | Only tiles a change can reach | Production: a lamp move rebuilds 2–3 tiles in 2–4.5 ms, a plant move 4 tiles in 0.5–8 ms (Chrome to emulators); the spike's whole-page rebuild took 17–25 ms |

### 7.4 Failure handling

| Failure | Behaviour |
|---|---|
| Unknown block or colour at run time | Drawn in the pack's `missing` colour; `problem` reported |
| Script art throws or exceeds limits | Last good art kept; `problem` reported (engine rules). Redraws beyond 10 per second merge into later ones (§5.3). A redraw that changes more than 40×40 blocks still applies, and a `problem` is reported. |
| Pack fails its gate | Not selectable; the previous pack stays |
| Depth cap exceeded | Top 16 sheets drawn; `problem` reported |
| Font missing for a script | Platform default font for that script |

### 7.5 Acceptance

1. **Her rebuilt room.** `me.room`, rebuilt in blocks, renders at the
   narrowest column and the largest text size. Tapping her in the room opens
   the floating dialog, and a screen reader announces her as a button. With
   a `tap-area` forced over her at run time, one tap opens the dialog once
   and the `tap-area` receives nothing.
2. **Starter Today with her scripts off.** At the narrowest column, the
   largest text size, in English and Simplified Chinese, and after a pack
   swap:
   - tasks can be added, checked and unchecked;
   - the progress art steps with the data;
   - a short press and keyboard focus show their state variants at once;
   - every check in §7.1 passes.
3. **Pack swap.** The same structures render with each release pack. Saved
   structures, coordinates and data stay identical.
4. **Her change with scripts off.** With the switch off:
   - she replaces Today's progress art with new literal art through a
     structural patch;
   - the room is closed and reopened, and the new art is still there;
   - checking a task still moves it to the next data step;
   - undo restores the previous art.
5. **Variants together.** A checkbox is checked and focused, then pressed
   and released. While pressed, the check mark, the pressed offset and the
   focus ring all show. After release, only the press drops.
6. **Text pairings and reveal.** A test pack recommends `ink` on
   `paint:white` and `paper` on `paint:plum`. Both pages pass. With the two
   text colours swapped, both pages render, each with a warning. A long
   press on the swapped text shows it at 4.5:1 or better, fires no `click`,
   and fades 2 seconds after release.
7. **Covering by outcome.**
   - A washi-tape strip laid over the edge of a button passes when the
     button's label, focus ring and hit box are untouched.
   - A sticker over one digit of an amount renders with a warning. A long
     press in use mode does not reveal the digit. In arrange mode, lifting
     the sticker shows it, and dropping the sticker back in place leaves no
     patch.
   - A `tap-area` laid over a button is rejected, in her room as well.
8. **Text without a skin.** A text frame placed directly on its parent's
   skin, as in the building system's minimal example, passes when its
   composited contrast does.
9. **Redrawn art, same name.** She redraws Today's jar with `art.put`
   under the same name; the page tree is unchanged. The room history
   commits the new version, the room package's art table gives the jar a
   new hash, and the new jar shows at once. It still shows after a restart,
   and the user's undo shows the old jar again (design_patch_log scenario
   10).
10. **Water, glass and metal.** One scene holds a pond, a puddle, a window
   and a brass lamp next to a wool rug, all under a candle.
   - The pond shows a waterline, darker depth bands, foam where it meets
     the bank, and what stands above it mirrored, with rippling rows.
   - The puddle shows the floor through it, with a darker rim.
   - The window shows its glare streaks and the colours behind it.
   - Under the candle, the brass lamp lifts further and takes more of the
     candle's colour than the rug does.
   - With the shader layer off, every cell is one colour.
11. **Transitions and effects.** She removes a lamp: it bursts into a
    puff of block smoke while the rest of the page is already usable. The
    user's undo pops it back. A `confetti` effect bound to the done count
    plays once per checked task, with her scripts off. With reduced motion,
    both become a short cross-fade with no particles.
12. **Shade stops and planes.** A curtain drawn with stops 1 and 3 shows its
    folds in every pack, in both lighting layers. Moving the lamp to its
    other side moves the light on the folds, not the folds. Hills on the
    far plane take haze with the shader layer on; the same art on the mid
    plane does not.
13. **Moving light.** At night, dragging the lamp across the brass and the
    torn note moves highlights and shadows smoothly with the finger, in
    both sampling modes. No fixed lip or glare is left behind. A note with
    the default `lit` keeps its ink colour beside the lamp and at midnight,
    and no lighter plate appears beneath it; one with `lit="1"` takes the
    lamp's tint and darkens with the room. A long press reveals either at
    4.5:1 or better. At midnight the sky light is clamped at the pack's
    `skyFloor` (the page's blocks reflect only part of it, so they show
    darker than the floor itself), and the lamp's pool is clearly brighter
    and warmer than the boards around it. With the
    shader layer off, the page draws the fallback with its painted light
    marks.
14. **Light first.** In the dusk room, with the shader layer off, the
    brightest blocks of the page lie within the lamp's light, and the eye
    goes to the lamp before the wall or the floor: the wall around it is a
    quiet face, and the lamp is drawn `emit` stops lighter. With the shader
    layer on, the same holds. The same pack's Today at the narrowest column
    reads its done task at a glance in both layers.
15. **Contact.** A jar on a shelf darkens the shelf lip beneath it for its
    own width, one block deep, and the wall around the jar is unchanged. A
    picture that declares two hooks darkens only the blocks below the
    hooks. A rug on the floor shows one seam under its hem. Moving the jar
    along the shelf moves its contact and recomposites only the tiles
    nearby.
16. **Default skins.** A block room with a `button`, a `checkbox` and an
    `input`, none with a skin, renders them in the pack's default skins,
    and every state shows when it applies. Giving the button her own skin
    changes only that button. A pack swap changes the default skins and
    leaves hers.
17. **Text grows, everything stays on the grid.** A list of three tasks,
    each a text frame on her `nine` sign skin, renders at the narrowest
    column in English, Simplified Chinese and the pseudo-locale, at the
    smallest and the largest system text size. Each sign grows with its
    text, every box is whole blocks at whole-block positions, nothing
    overlaps, and the page shows without a visible jump.
18. **A block room from source to restart.** A bundled block room with one
    custom sign skin, drawing A, compiles; the room is installed from its
    blueprint on first open (A read from `artObjects` by hash). She redraws
    the sign as B under the same name (`art.put`). The app restarts and the
    room reopens from its history as a block room showing B. With the
    renderer's art cache cleared and a patch naming the sign, the renderer
    resyncs and the resync's `art` message brings B back, not A. A turn
    that fails validation shows neither new art nor a new tree.

## 8. Deferred Scope

- Logic blocks (plan_block_world §13).
- **Shader layer, later:** more than 4 lights per page; refraction and
  smooth waves; the device tier below which it turns off, after a physical
  low-end phone is measured; dust motes in window beams; a room's switch
  or shape (blinds, curtains) for sunlight on the page from behind the
  reader, and the look of that light, which ships off.
- **Quantized light, still deferred:**
  - **Light beams** (`beam`): a mist-like translucent block that maps what
    lies beneath it one step brighter through `LightTable`.
  - **Day and night**: an ambient light level by her local time maps every
    cell through a pack table; at night, light-emitting blocks light their
    radius and the rest darkens. This replaces the old night colours of her
    room (visual system §5).
  - **Depth planes** in the quantized layer (haze by plane).
- Executing block behaviours (fire, falling, growth) and their undo, under
  invariant 13. Each one activates the reserved properties it reads
  (§4.2.1), and the first one that needs it adds per-block state to the
  stored format. Recorded now for that design:
  - **Transform, never vanish.** A behaviour turns blocks into other block
    types (wood → `wood-charred` → `ash`) instead of deleting them. Today the
    room history already keeps every state before a removal she makes.
  - **Splitting.** When a behaviour cuts an art piece apart (a plank burnt
    through the middle), the piece splits by face connectivity inside it.
    Each part keeps a traceable link to the original piece.
- **Script art delivery:** how script art is first measured, and how the
  art her engine makes reaches the host and the renderer (§4.9, §5.3).
  Block rooms deliver literal art until then.
- Building by the user. When the user builds with blocks, they get the same
  blocks, rules and checks as her; only who decides differs. The same holds
  for logic blocks.
- Dragging on art, and grid simulations driven by her scripts. Both wait for
  device measurements.
- In-block microtexture (ADR-0004 option F).
- Her official character art and its states (navigation §5.6). It is
  produced separately: GPT-generated images converted to pixel art on the
  3pt grid and refined by hand.
- More pattern kinds, block types and packs. The shop and pricing.

## 9. Changelog

Full history: [Block World Changelog](../changelog/design_block_world.md).
