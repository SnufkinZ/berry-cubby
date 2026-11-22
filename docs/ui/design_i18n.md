# Internationalization

> **Scope:** How the app supports any language: the locale registry, translation keys for system and official-blueprint text, the message format and plural rules, language selection, persistence and switching, the formatting context (region, time zone, hour cycle, currency), script-aware typography and layout direction, and how her content relates to language.
> **Version:** 0.1.0
> **Status:** Approved for implementation
> **Prerequisite:** [SPEC.md](../SPEC.md); [design_building_system.md](../design_building_system.md) §17
> **Location:** `docs/ui/design_i18n.md`

Once implemented, this doc owns `app/src/i18n/**`; add a `> **Code:**` line
when that directory exists.

## 0. Design Intent

The app is designed for any language and ships with two: English (primary) and
Simplified Chinese. Supporting a third language must be a content task
(translate, register, review), not an engineering project. Every piece of
system text the user sees can be translated; whatever she says, she already
says in the user's language. The two stay apart: system text goes through
translation keys, her content does not.

## 1. Overview

- **Locale registry.** Supported UI languages are entries in one registry. Each
  entry declares its BCP 47 tag, script, writing direction, native display name
  and translation file. Nothing else in the app lists languages.
- **Shipped now:** `en` (default and fallback) and `zh-Hans`.
- **Two contexts, kept apart:**
  - the **UI language** (a registry entry) decides translations, script
    (typography) and direction;
  - the **formatting context** (the device's region, time zone and hour cycle)
    decides how dates, times and numbers look. A user in the UK reading the
    English UI sees `21/11`, not `11/21`.
- **System text and official-blueprint text** are obtained by translation key;
  code and blueprints never hard-code a user-facing string.

## 2. Goals and Non-Goals

**Goals**
- Adding a language = one translation file + one registry entry + review.
  No component changes, as long as its script and direction are already
  supported (§4.4).
- Layout never assumes text length, script or direction.
- Missing translations and missing plural forms are caught by tests, never
  shown to users as raw keys.

**Non-Goals (this version)**
- Shipping any language beyond `en` and `zh-Hans`.
- Bundling fonts for scripts other than Latin (§4.4).
- Localizing her name per language (decided with character generation).
- An in-app region or time-zone override (the device settings are used).

## 3. Boundary and Ownership

| Item | Owner |
|---|---|
| Locale registry, current UI language, language preference, translation lookup, formatting context and functions | This module (`app/src/i18n/`) |
| Translation text | `app/src/i18n/locales/<tag>.json`; `en.json` is the source of the logical key set |
| Fixed text in official blueprints | Translation keys in the same files, under the `blueprint.` namespace; switches immediately with the UI language |
| Typography per script, text layout, font scaling | The visual system ([design_visual_system.md](design_visual_system.md)), reading the current script from this module |
| Layout direction (LTR/RTL) | This module decides it; components use start/end, never left/right |
| Currency of an amount | The `Money` value itself (data layer); never inferred from the UI language |
| What she says, her notes, text in her templates | Her (the content layer); never goes through translation keys |

## 4. Interfaces and Data Shapes

### 4.1 Locale registry

```ts
/** BCP 47 tag of a registered UI language, e.g. 'en', 'zh-Hans'. Not a closed union. */
type LocaleTag = string

type Script = 'latin' | 'cjk' | 'other'
type Direction = 'ltr' | 'rtl'

interface LocaleEntry {
  tag: LocaleTag
  script: Script            // selects typography (visual system §4.1)
  direction: Direction
  nativeName: string        // shown in the language picker, e.g. 'English', '简体中文'
  matches: string[]         // device language tags mapped here, e.g. ['zh', 'zh-CN', 'zh-SG', 'zh-Hans-*']
  messages: () => Promise<Messages>   // translation file; en and zh-Hans are bundled
}

const LOCALES: LocaleEntry[]          // the registry; en first
```

### 4.2 Messages and plurals

```ts
/** Nested JSON; leaves are strings. Keys are lowercase, dot-separated, grouped by feature. */
type Messages = { [segment: string]: string | Messages }
```

- A **logical key** is a full sentence, e.g. `today.tasks_left`. Sentences are
  never assembled from fragments in code; variables are named, e.g.
  `{{count}}`, `{{name}}`, so each language can reorder words.
- A **plural key** is stored with one suffix per plural category of that
  language (i18next convention): `today.tasks_left_one`,
  `today.tasks_left_other`. The categories a language needs are exactly
  `new Intl.PluralRules(tag).resolvedOptions().pluralCategories` (English:
  `one`, `other`; Chinese: `other`; other languages may need `zero`, `two`,
  `few`, `many`).
- Libraries: i18next + react-i18next for lookup and plurals; expo-localization
  for device language, region and calendar preferences.

### 4.3 Reading, writing and formatting

```ts
/** Current UI language and formatting context. Components read them through hooks and re-render on change. */
function useLocale(): LocaleEntry
function useFormatContext(): FormatContext
/** Translation function bound to the current UI language; components must obtain t() from this hook. */
function useT(): (key: string, vars?: Record<string, string | number> & { count?: number }) => string

type LanguagePreference = LocaleTag | 'system'
function getLanguagePreference(): LanguagePreference
/** Persisted on the device. 'system' follows the device language list. Resolves once the switch is complete. */
function setLanguagePreference(p: LanguagePreference): Promise<void>

interface FormatContext {
  formatLocale: string      // UI language + device region, e.g. 'en-GB'; falls back to the UI tag
  timeZone: string          // device time zone, e.g. 'Europe/London'
  hourCycle: 'h12' | 'h23'  // device setting
}

/** Platform formatting, implemented with Intl in the current FormatContext. */
function formatDate(d: Date, style: 'day' | 'weekday-day' | 'time'): string
function formatNumber(n: number): string
function formatMoney(m: Money): string     // currency comes from m.currency (design_building_system Appendix A)
function formatList(items: string[]): string
```

### 4.4 Scripts and direction

| Script | Locales now | Font | Status |
|---|---|---|---|
| `latin` | `en` | Bundled Fredoka / Nunito | Supported |
| `cjk` | `zh-Hans` | System font | Supported |
| `other` | — | System font, `latin` line heights as a safe default | Falls back until the visual system defines it |

- A new language in an already-supported script needs no design work.
- A new script (e.g. Arabic, Devanagari, Thai) first gets typography values in
  the visual system; until then it uses the `other` defaults.
- **RTL readiness:** layout uses logical start/end everywhere, icons that imply
  direction are mirrorable, and `direction` is applied at the root. No RTL
  locale ships yet, but nothing may be built that blocks one.

## 5. Runtime / Lifecycle Semantics

- **Startup:** read the persisted preference (default `'system'`). For
  `'system'`, walk the device's preferred-language list and take the first
  entry whose `matches` fits; if none fits, use `en`. Build the
  `FormatContext` from the device region, time zone and hour cycle.
- **Switching is atomic:** load the target language's messages first; only
  when they are ready do the UI language, script (fonts, line heights) and
  direction change together, in one update. The UI never shows a mix of old
  and new language, fonts or direction.
- **Load failure:** if the target's messages fail to load, the current
  language stays, the preference is not changed, and the caller gets an error
  to show. At startup, a failure falls back to the bundled `en`.
- **Fallback for missing keys:** current language → `en`. A key itself is
  never shown.
- **Device changes:** with preference `'system'`, a change of device language,
  region, time zone or hour cycle is picked up when the app returns to the
  foreground.
- **Direction changes** may require re-mounting the root layout; that is
  acceptable when the direction actually changes.

## 6. Invariants

1. User-facing system text and official-blueprint text are obtained only
   through `t()` from `useT()`.
2. Every translation file has exactly the **logical** key set of `en.json`.
   For each plural key, it has exactly the plural categories its language
   requires (§4.2). Each key uses the same interpolation variables in every
   file.
3. Dates, times, numbers, money and lists are output only through this
   module's formatting functions, in the current `FormatContext`.
4. Currency is always taken from the `Money` value, never from the language or
   region.
5. No component uses physical left/right for layout or alignment; only
   start/end.
6. The locale registry is the only place that lists languages.
7. Her content never enters translation files; the platform does not translate
   what she says.

Text length, clipping and system text size are governed by the visual system
(§4.2 there).

## 7. Failure Modes and Validation

- Key-set, plural-category or variable mismatch: a unit test fails and lists
  the keys per file.
- Official blueprints: the checker verifies every fixed text in a blueprint is
  a key that exists in `en.json`.
- Hard-coded strings that skip `t()`: a lint rule flags bare text in JSX (rule
  chosen at implementation).
- Switching: tests cover a successful switch, a failed load (language
  unchanged), and `'system'` following a device change.
- Text expansion and direction: the component gallery offers a pseudo-locale
  (accented, ~40% longer text) and a forced-RTL mode, so layout can be checked
  before any such language exists.
- Her rooms in every shipped locale: rendered by the checker (deferred, see
  design_building_system §17).

## 8. Deferred Scope

- The language option in the settings UI (the interface exists now).
- In-app region and time-zone overrides.
- The checker's multi-locale rendering check.
- Shipping more languages and typography values for more scripts.

## 9. Changelog

Full history: [i18n Changelog](../changelog/design_i18n.md).
