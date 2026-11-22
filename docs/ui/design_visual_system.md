# Visual System (Design Tokens and Base Components)

> **Scope:** The app's design tokens (color, type, spacing, radius, shadow, motion), how much of them each room type exposes, and the prop-to-token mapping of the first base components.
> **Version:** 0.1.0
> **Status:** In Review
> **Prerequisite:** [design_building_system.md](../design_building_system.md) §5, §6, §13; [design_i18n.md](design_i18n.md)
> **Location:** `docs/ui/design_visual_system.md`
> **Code:** `design/showcase.html`

Once implemented, this doc also owns `app/src/design/**` (the token source and
base components); add it to the Code line when that directory exists.

## 0. Design Intent

Light lavender and warm cream are the home; strawberry is the one bright
accent; the whole is cute, light and simple. Tokens are also **her entire
vocabulary**: component props accept only token names, so once a token name
ships it is part of her interface, and renaming it is an API change.

## 1. Overview

- The single source is `app/src/design/tokens.ts`. The app theme, the showcase
  page, her manual's types and the checker's whitelist all derive from it; no
  second copy of any value exists.
- Two layers: **base tokens** (the palette, the type scale and other raw
  values) and **semantic tokens** (named by use). Components use only semantic
  tokens and card tints, never palette values.
- She picks tokens through component props; each room type exposes a different
  range (§5).

## 2. Goals and Non-Goals

**Goals**
- All reading text meets WCAG AA contrast; tap targets and text size have hard
  minimums.
- Looks right in every supported script; ships tuned for English (Latin) and
  Chinese (CJK) (§4.2).
- The showcase and the app always show the same values.

**Non-Goals (this version)**
- System-wide dark mode (§8).
- Her final character art. The `me` component uses a placeholder.
- Free styling: no room exposes arbitrary colors, font sizes or CSS.

## 3. Boundary and Ownership

| Item | Owner |
|---|---|
| Token names and values | `app/src/design/tokens.ts` (this doc constrains its shape and invariants) |
| Base component implementations | `app/src/design/components/` |
| Showcase page | `design/showcase.html`. Its token block is generated from `tokens.ts` between marker comments and is never edited by hand |
| Her manual types, checker whitelist | Generated from `tokens.ts` (deferred, §8) |
| Current locale and its script and direction | The i18n module ([design_i18n.md](design_i18n.md)); this module only reads them |

## 4. Interfaces and Data Shapes

### 4.1 Tokens

**Palette** (base tokens; components never reference these directly)

| Family | Steps |
|---|---|
| `cream` | 50 `#FFFCF7` · 100 `#F7F1E6` · 200 `#EEE3D1` · 300 `#DFCDB2` |
| `lavender` | 100 `#EFE4F5` · 200 `#E0CDEC` · 300 `#C7A9DD` · 500 `#9A74BD` · 600 `#7A52A3` · 700 `#5F3D84` |
| `berry` | 100 `#FFE4E8` · 200 `#FFC5CE` · 400 `#F2768C` · 500 `#E5506D` · 600 `#C23A57` |
| `leaf` | 100 `#E0F2E4` · 400 `#6DBE8A` · 600 `#2A7347` |
| `sky` | 100 `#E1EEFA` · 400 `#7DAEE0` · 600 `#2F6BA8` |
| `honey` | 100 `#FFF1CF` · 400 `#F2C14E` · 600 `#8F6400` |
| `tomato` | 100 `#FDE3DC` · 600 `#B93A1F` |
| `ink` | 400 `#93829F` · 600 `#6E5B7A` · 900 `#3B2A47` |

**Semantic tokens**

| Token | Value | Use |
|---|---|---|
| `surface-page` / `surface-raised` / `surface-sunken` | cream.100 / cream.50 / cream.200 | Page background / cards / inputs and tracks |
| `ink` / `ink-muted` / `ink-faint` | ink.900 / ink.600 / ink.400 | Main text / secondary text / placeholders and disabled (never reading text) |
| `ink-on-accent` | `#FFFFFF` | Text on filled buttons |
| `line` | `rgba(59,42,71,0.12)` | Dividers |
| `action-primary` / `-pressed` | lavender.600 / lavender.700 | Primary button |
| `action-soft` / `-pressed` / `-ink` | lavender.100 / lavender.200 / lavender.700 | Soft button |
| `focus` | lavender.500 | Focus ring |
| `accent-highlight` | berry.600 | The one eye-catching accent per page |
| `accent-her` | berry.400 | Her bubble and presence (decorative, never carries text) |
| `status-success` / `-warning` / `-danger` / `-danger-soft` | leaf.600 / honey.600 / tomato.600 / tomato.100 | Status |

**Card tints:** `lavender`, `berry`, `leaf`, `sky`, `honey`, `cream`. Each has a
`bg` (the family's 100; cream uses 200) and an `ink` (the family's 600 or 700;
cream uses ink.900).

**Her palettes (`herPalette`):** `sunny` (honey.400 + berry.200), `dreamy`
(lavender.300 + sky.100), `fresh` (leaf.400 + leaf.100). Each has two values,
`a` and `b`, and applies only in her room.

**Text roles** (she picks a role, never a size)

| Role | Font | Size | Weight | Line height latin / cjk |
|---|---|---|---|---|
| `display` | display | 32 | 600 | 38 / 42 |
| `title` | display | 24 | 600 | 30 / 34 |
| `headline` | body | 17 | 800 | 24 / 26 |
| `body` | body | 16 | 500 | 24 / 26 |
| `label` | body | 15 | 700 | 20 / 22 |
| `caption` | body | 13 | 600 | 18 / 20 |

Line heights are keyed by **script**, not by language. A script without its
own values (`other`) uses the `latin` values.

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

### 4.2 Multilingual typography rules

- Line height and font come from the current locale's script (`latin`, `cjk`,
  or the `other` fallback), read from the i18n module.
- No component that carries text has a fixed width; width comes from content
  or layout, and layouts tolerate text at least 40% longer than English.
- Spacing, alignment and icons use logical start/end, so a right-to-left
  locale can be added later.
- Dates, times, numbers and money are formatted by the platform for the
  locale; components never assemble those strings themselves.

### 4.3 First components

```ts
type Tint = 'lavender' | 'berry' | 'leaf' | 'sky' | 'honey' | 'cream'
type Space = 'xs' | 's' | 'm' | 'l' | 'xl' | 'xxl'
type Radius = 's' | 'm' | 'l' | 'full'
type TextRole = 'display' | 'title' | 'headline' | 'body' | 'label' | 'caption'
type InkColor = 'ink' | 'muted' | 'faint' | 'highlight' | 'success' | 'warning' | 'danger'

interface CardProps     { color?: Tint; radius?: Radius; padding?: Space; shadow?: 'none' | 's' | 'm' }
interface TextProps     { role?: TextRole; color?: InkColor }
interface ButtonProps   { tone?: 'primary' | 'soft' | 'ghost'; size?: 'default' | 'small'; disabled?: boolean }
interface InputProps    { label: string; error?: string; kind?: 'text' | 'number' | 'money' }
interface CheckboxProps { label: string; checked: boolean }
interface SwitchProps   { label: string; on: boolean }
interface ProgressProps { kind?: 'bar' | 'ring'; value: number; max: number }
interface BubbleProps   { /* content is children */ }
interface MeProps       { size?: 's' | 'm' | 'l'; mood?: string }   // placeholder art; mood has no effect yet
```

This section supersedes the illustrative token names in
[design_building_system.md](../design_building_system.md) Appendix A.

## 5. Runtime / Lifecycle Semantics

**What each room type exposes** (the checker validates her component trees
against this)

| Property | Service spaces | Her apps | Her room |
|---|---|---|---|
| Color | Semantic + 6 card tints | Same | Plus her palette and night colors |
| Rotation | No | No | Yes, up to ±15° |
| Overlap | No | Stickers only, never over controls or data | Yes |
| Animation | pop, sparkle | pop, sparkle | All presets |
| Grid snap | 4 cells | 4 cells | 1 cell |

**Night:** her room transitions between day and night room colors by her local
time (the time ranges and night values are fixed in `tokens.ts` at
implementation). Service spaces have no night variant.

**Reduced motion:** when the system's reduce-motion setting is on, no animation
preset plays.

## 6. Invariants

1. Components reference only semantic tokens, card tints and (her room only)
   her palette; never palette values or literal colors.
2. These pairs meet contrast thresholds, computed by a test from `tokens.ts`:
   `ink` and `ink-muted` on `surface-page`; `ink-muted` on the lavender tint;
   `ink-on-accent` on `action-primary` and on `accent-highlight`;
   `action-soft-ink` on `action-soft`; `status-danger` on `surface-raised` and
   on `status-danger-soft`; `status-success` on `surface-raised`; each tint's
   `ink` on its `bg` — all ≥ 4.5. `ink-faint` on `surface-page` ≥ 3.0.
3. Minimum text size is 13; every tappable element has a touch area of at
   least 44×44.
4. Per service-space page: at most 1 `accent-highlight`; at most 1 `primary`
   per button group; at most 1 appearance by her (`me` + `bubble`).
5. Once shipped, token names may be added but never renamed or removed. A
   needed replacement keeps the old name as an alias and is recorded in an ADR.
6. The token block in `design/showcase.html` matches `tokens.ts`, checked by a
   test.

## 7. Failure Modes and Validation

- Contrast, minimum text size, token consistency: app-side unit tests that name
  the failing token pair.
- Quotas (§6.4): checked by the checker when she submits a component tree; the
  showcase demonstrates the same checks live.
- A development-only component gallery screen, compared against the showcase,
  is the visual acceptance step.

## 8. Deferred Scope

- System-wide dark mode: the semantic layer is designed for swappable values;
  it will add one more set of semantic values.
- Generating her manual types and the checker whitelist from `tokens.ts` (built
  with the checker).
- Rules for choosing her palette from her personality (built with character
  generation).
- Her final art, expressions and poses.
- Filters, more colors and sticker assets for her room.

## 9. Changelog

Full history: [Visual System Changelog](../changelog/design_visual_system.md).
