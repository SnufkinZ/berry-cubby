# Visual System (Design Tokens and Base Components)

> **Scope:** The app's design tokens (color, type, spacing, radius, shadow, motion) and themes, the readability and quota rules every room is checked against, how much each room type exposes, and the defaults and token mapping of the first base components.
> **Version:** 0.1.0
> **Status:** Approved for implementation
> **Prerequisite:** [design_building_system.md](../design_building_system.md) §5, §6, §13; [design_i18n.md](design_i18n.md)
> **Location:** `docs/ui/design_visual_system.md`
> **Code:** `design/showcase.html`

Once implemented, this doc also owns `app/src/design/**` (the token source and
base components); add it to the Code line when that directory exists.

## 0. Design Intent

Light lavender and warm cream are the home; strawberry is the one bright
accent; the whole is cute, light and simple. Softness comes from color
temperature, shapes, radius, motion and her, not from faint text. Tokens are
also **her entire vocabulary**: component props accept only token names, so
token **names** are a stable interface. Token **values** belong to a theme and
can change.

## 1. Overview

- The single source is `app/src/design/tokens.ts`. The app theme, the showcase
  page, her manual's types and the checker's whitelist all derive from it; no
  second copy of any value exists.
- Two layers: **base tokens** (the palette, the type scale and other raw
  values) and **semantic tokens** (named by use). Components use only semantic
  tokens and card tints, never palette values.
- **Themes (skins).** A theme is one complete set of values for the semantic
  tokens, card tints, her palettes and her room's night colors. The app ships
  one theme, `default`. Dark mode and paid style packs are further themes.
  Rooms never change when the theme changes; they only name tokens.
- Readability is checked by **outcome**: any color may be combined with any
  background as long as the result is readable at that text size (§6).
- She picks tokens through component props; each room type exposes a different
  range (§5).

## 2. Goals and Non-Goals

**Goals**
- Every piece of reading text is readable: WCAG AA contrast by text size,
  minimum text size, system text-size scaling, and minimum touch areas.
- Looks right in every supported script; ships tuned for English (Latin) and
  Chinese (CJK) (§4.2).
- Themes can be added or swapped without touching any room.
- The showcase and the app always show the same values.

**Non-Goals (this version)**
- Shipping more than the `default` theme (dark mode and style packs are
  deferred, §8).
- Her final character art. The `me` component uses a placeholder.
- Free styling: no room exposes arbitrary colors, font sizes or CSS.

## 3. Boundary and Ownership

| Item | Owner |
|---|---|
| Token names, theme values | `app/src/design/tokens.ts` (this doc constrains their shape and invariants) |
| Base component implementations | `app/src/design/components/` |
| Readability and quota rules | This doc (§6); enforced by tests on `tokens.ts` and by the checker on her component trees |
| Showcase page | `design/showcase.html`. Its token block is generated from `tokens.ts` between marker comments and is never edited by hand |
| Her manual types, checker whitelist | Generated from `tokens.ts` (deferred, §8) |
| Current locale and its script and direction | The i18n module ([design_i18n.md](design_i18n.md)); this module only reads them |

## 4. Interfaces and Data Shapes

### 4.1 Tokens (values of the `default` theme)

**Palette** (base tokens; components never reference these directly)

| Family | Steps |
|---|---|
| `cream` | 50 `#FFFCF7` · 100 `#F7F1E6` · 200 `#EEE3D1` · 300 `#DFCDB2` |
| `lavender` | 100 `#EFE4F5` · 200 `#E0CDEC` · 300 `#C7A9DD` · 500 `#8A66AE` · 600 `#7A52A3` · 700 `#5F3D84` |
| `berry` | 100 `#FFE4E8` · 200 `#FFC5CE` · 400 `#F2768C` · 500 `#E5506D` · 600 `#B8344F` |
| `leaf` | 100 `#E0F2E4` · 400 `#6DBE8A` · 600 `#2A7347` |
| `sky` | 100 `#E1EEFA` · 400 `#7DAEE0` · 600 `#2F6BA8` |
| `honey` | 100 `#FFF1CF` · 400 `#F2C14E` · 600 `#8F6400` |
| `tomato` | 100 `#FDE3DC` · 600 `#B93A1F` |
| `ink` | 400 `#93829F` · 600 `#6E5B7A` · 900 `#3B2A47` |

**Semantic tokens**

| Token | Value | Use |
|---|---|---|
| `surface-page` / `surface-raised` / `surface-sunken` | cream.100 / cream.50 / cream.200 | Page background / cards / inputs and tracks |
| `ink` / `ink-muted` | ink.900 / ink.600 | Main text / secondary text, placeholders |
| `ink-disabled` | ink.400 | Text of disabled controls only (exempt from contrast) |
| `ink-on-accent` | `#FFFFFF` | Text on filled buttons and badges |
| `line` | `rgba(59,42,71,0.12)` | Decorative dividers (not a control boundary) |
| `control-border` | lavender.500 | Boundaries and off-state outlines of inputs, checkboxes, switches |
| `action-primary` / `-pressed` | lavender.600 / lavender.700 | Primary button, checked/on state, progress fill |
| `action-soft` / `-pressed` / `-ink` | lavender.100 / lavender.200 / lavender.700 | Soft button |
| `focus` | lavender.500 | Focus ring |
| `accent-highlight` | berry.600 | The eye-catching accent (quota-limited, §6) |
| `accent-her` | berry.400 | Her bubble and presence (decorative) |
| `status-success` / `-warning` / `-danger` / `-danger-soft` | leaf.600 / honey.600 / tomato.600 / tomato.100 | Status; not counted as highlight |

**Card tints:** `lavender`, `berry`, `leaf`, `sky`, `honey`, `cream`. Each has a
`bg` (the family's 100; cream uses 200) and an `ink` (the family's 600 or 700;
cream uses ink.900). A tint's name is a hue family: a theme may change a tint's
shades but keeps its hue (berry stays a red-pink).

**Her palettes (`herPalette`):** `sunny` (honey.400 + berry.200), `dreamy`
(lavender.300 + sky.100), `fresh` (leaf.400 + leaf.100). Each has two values,
`a` and `b`, used for decoration in her room only.

**Text roles** (she picks a role, never a size)

| Role | Font | Size | Weight | Line height latin / cjk | Size class |
|---|---|---|---|---|---|
| `display` | display | 32 | 600 | 38 / 42 | large |
| `title` | display | 24 | 600 | 30 / 34 | large |
| `headline` | body | 17 | 800 | 24 / 26 | small |
| `body` | body | 16 | 500 | 24 / 26 | small |
| `label` | body | 15 | 700 | 20 / 22 | small |
| `caption` | body | 13 | 600 | 18 / 20 | small |

Line heights are keyed by **script**, not by language. A script without its
own values (`other`) uses the `latin` values. The size class follows WCAG's
definition of large text (≥ 24px, or ≥ 18.66px bold) at the base size.

**Fonts:** for the `latin` script, `display` is Fredoka (500, 600) and `body` is
Nunito (400–800); both are SIL OFL and bundled with the app. Other scripts
bundle no font and use the system font; there, roles on the `display` font use
the system font at weight 700.

**Other**

| Group | Tokens |
|---|---|
| `space` | xs 4 · s 8 · m 16 · l 24 · xl 32 · xxl 48 |
| `radius` | s 10 · m 16 · l 24 · full 999 |
| `shadow` | none · s · m (soft, lavender-tinted) |
| `motion` | quick 120ms · base 220ms · gentle 420ms; easings easeOut, spring |
| `animate` | `pop`, `sparkle` (all rooms); `wiggle`, `float` (her room only) |
| `fontScaleMax` | 2.0 (largest honored system text-size multiplier) |

### 4.2 Text layout and multilingual rules

- Line height and font come from the current locale's script (`latin`, `cjk`,
  or the `other` fallback), read from the i18n module.
- **Text never clips.** By default text wraps and its container grows:
  - In flow containers, height follows content.
  - On a canvas, an item's `w` is fixed and its `h` is a minimum; text wraps
    within `w` and the item grows downward.
  - A text may declare `maxLines`; beyond it, the text truncates with an
    ellipsis and the full text is available on press. Data the user entered
    (amounts, task names) may truncate but never silently lose characters
    that change meaning (amounts never truncate).
- **System text size** is honored up to `fontScaleMax`; layouts must hold at
  that scale.
- Layouts must hold with text at least 40% longer than English.
- Spacing, alignment and icons use logical start/end, so a right-to-left
  locale can be added later.
- Dates, times, numbers and money are formatted by the platform; components
  never assemble those strings themselves.

### 4.3 First components: props, defaults and token mapping

```ts
type Tint = 'lavender' | 'berry' | 'leaf' | 'sky' | 'honey' | 'cream'
type Space = 'xs' | 's' | 'm' | 'l' | 'xl' | 'xxl'
type Radius = 's' | 'm' | 'l' | 'full'
type TextRole = 'display' | 'title' | 'headline' | 'body' | 'label' | 'caption'
type InkColor = 'ink' | 'muted' | 'highlight' | 'success' | 'warning' | 'danger' | Tint

interface CardProps     { color?: Tint; radius?: Radius; padding?: Space; shadow?: 'none' | 's' | 'm' }
interface TextProps     { role?: TextRole; color?: InkColor; maxLines?: number; decorative?: boolean }
interface ButtonProps   { tone?: 'primary' | 'soft' | 'ghost'; size?: 'default' | 'small'; disabled?: boolean }
interface InputProps    { label: string; placeholder?: string; error?: string; kind?: 'text' | 'number' | 'money'; disabled?: boolean }
interface CheckboxProps { label: string; checked: boolean; disabled?: boolean }
interface SwitchProps   { label: string; on: boolean; disabled?: boolean }
interface ProgressProps { kind?: 'bar' | 'ring'; value: number; max: number }
interface BubbleProps   { /* content is children */ }
interface MeProps       { size?: 's' | 'm' | 'l'; mood?: string }   // placeholder art; mood has no effect yet
```

A `Tint` used as a text color means that tint's `ink`.

| Component | Defaults | Token mapping |
|---|---|---|
| `card` | no `color` → `surface-raised`; radius `l`; padding `m`; shadow `s` | bg: `surface-raised` or tint `bg`; tinted cards have no shadow by default |
| `text` | role `body`; color inherited (below) | role → type tokens of the current script |
| `button` | tone `soft`; size `default` (min height 48); `small` min height 44 | primary: `action-primary` + `ink-on-accent`; soft: `action-soft` + `action-soft-ink`; ghost: transparent + `action-soft-ink`; pressed: `-pressed` tokens, scale 0.97; disabled: `surface-sunken` + `ink-disabled`; radius `full` |
| `input` | kind `text` | bg `surface-sunken`; 1.5px `control-border`; placeholder `ink-muted`; focus: `focus` border, bg `surface-raised`; error: `status-danger` border, `status-danger-soft` bg, message in `status-danger` `caption`; disabled: `ink-disabled` |
| `checkbox` | — | off: `surface-raised` + 2px `control-border`; on: `action-primary` fill, white check |
| `switch` | — | off: `surface-sunken` track + `control-border` outline; on: `action-primary` track; white knob |
| `progress` | kind `bar` | track `surface-sunken`; fill `action-primary` |
| `bubble` | — | bg `surface-raised`; 2px `accent-her` border |
| `me` | size `m` | placeholder art |

**Text color inheritance:** a `text` without `color` uses the nearest tinted
card's `ink`; with no tinted card above it, `ink`.

This section supersedes the illustrative token names in
[design_building_system.md](../design_building_system.md) Appendix A.

## 5. Runtime / Lifecycle Semantics

**What each room type exposes** (the checker validates her component trees
against this)

| Property | Service spaces | Her apps | Her room |
|---|---|---|---|
| Color | Semantic + 6 card tints | Same | Plus her palette and night colors |
| Rotation | Stickers only, up to ±6° | No | Yes, up to ±15° |
| Overlap | No | Stickers only, never over controls or data | Yes |
| Animation | pop, sparkle | pop, sparkle | All presets |
| Grid snap | 4 cells | 4 cells | 1 cell |
| Decorative text (§6.1) | No | No | Yes |

**Night:** her room transitions between day and night room colors by her local
time (the time ranges and night values are fixed per theme in `tokens.ts`).
Service spaces have no night variant.

**Themes:** the active theme is a user setting (the settings UI is deferred);
switching re-renders every room with the new values and no room changes.

**Reduced motion:** when the system's reduce-motion setting is on, no animation
preset plays.

## 6. Invariants

### 6.1 Readability — hard, no exceptions

Enforced by the checker on every component tree she submits and by tests on
every theme in `tokens.ts`.

1. **Contrast by outcome.** Any text color may sit on any background. The
   checker computes the actual pair (text color × the background it renders
   on) and requires **≥ 4.5:1 for small text, ≥ 3:1 for large text** (size
   class, §4.1). When a pair fails, the change is rejected and the checker
   names the pair and offers passing alternatives (a large role, the
   background's own tint ink, or a different background).
2. **Controls:** `control-border`, `focus` and the `action-primary` fill reach
   ≥ 3:1 against every surface they sit on.
3. **Placeholders are text** and meet 4.5:1. Only disabled controls are exempt.
4. **Decorative text** (`decorative`) is exempt from contrast. It is allowed
   only in her room and only for static text: no bindings, no data, no user
   information.
5. Minimum text size 13 at scale 1.0; system text size honored up to
   `fontScaleMax`; text never clips (§4.2).
6. Every tappable element has a touch area of at least 44×44.
7. **Defaults always pass** in every theme: each tint's `ink` on its `bg`;
   `ink` and `ink-muted` on every surface and every tint `bg`; `ink-on-accent`
   on `action-primary` and `accent-highlight`; `action-soft-ink` on
   `action-soft`; `ink-muted` (placeholder) on `surface-sunken`. A theme that
   fails any of these does not ship.

### 6.2 Quotas — tiered

Quotas govern visual emphasis, never function.

| Quota | Service spaces | Her apps | Her room |
|---|---|---|---|
| At most 1 `accent-highlight` per page (status colors don't count) | Hard; an official blueprint may declare an exemption | Warning: she may exceed it with a written reason, recorded in the decorating diary | Not checked |
| At most 1 `primary` button per button group | Same | Same | Not checked |
| At most 1 appearance by her (`me` + `bubble`) per page | Same | Same | Not checked |

Only we (official blueprints) can grant exemptions; she cannot.

### 6.3 Interface stability

1. Components reference only semantic tokens, card tints and (her room only)
   her palette; never palette values or literal colors.
2. Once shipped, token names may be added but never renamed or removed. A
   needed replacement keeps the old name as an alias and is recorded in an ADR.
3. Every theme defines every semantic token, tint and her-palette value.
4. The token block in `design/showcase.html` matches `tokens.ts`, checked by a
   test.

## 7. Failure Modes and Validation

- Contrast: a test computes every reachable pair (each text color × each
  background, per size class, per theme) and fails on the defaults in §6.1.7;
  the full matrix is shown in the showcase. The checker applies §6.1.1 to the
  pairs her trees actually use.
- Text layout: the checker renders each room in every shipped locale, a
  pseudo-locale with ~40% longer text, and at `fontScaleMax`, and flags
  clipping and overlap.
- Quotas: checked by the checker per §6.2; the showcase demonstrates them live.
- A development-only component gallery screen, compared against the showcase,
  is the visual acceptance step.

## 8. Deferred Scope

- Additional themes: dark mode, paid style packs, and the theme setting UI.
- Generating her manual types and the checker whitelist from `tokens.ts` (built
  with the checker).
- Rules for choosing her palette from her personality (built with character
  generation).
- Her final art, expressions and poses.
- Filters, more colors and sticker assets for her room.

## 9. Changelog

Full history: [Visual System Changelog](../changelog/design_visual_system.md).
