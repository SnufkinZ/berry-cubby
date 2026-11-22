# Internationalization

> **Scope:** How the app supports any language: the locale registry, translation keys for system text, language selection and fallback, script-aware typography and layout direction, formatting of dates, numbers and money, and how her content relates to language.
> **Version:** 0.1.0
> **Status:** In Review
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

- **Locale registry.** Supported languages are entries in one registry. Each
  entry declares its BCP 47 tag, its script, its writing direction, its
  native display name and its translation file. Nothing else in the app lists
  languages.
- **Shipped now:** `en` (default and fallback) and `zh-Hans`.
- **System text** is obtained by translation key; code never hard-codes a
  user-facing string.
- **The current locale** is global read-only state. Translation, formatting,
  typography (by script) and layout direction all derive from it.

## 2. Goals and Non-Goals

**Goals**
- Adding a language = one translation file + one registry entry + review.
  No component changes, as long as its script and direction are already
  supported (§4.2).
- Layout never assumes text length, script or direction.
- Missing translations are caught by tests, never shown to users as raw keys.

**Non-Goals (this version)**
- Shipping any language beyond `en` and `zh-Hans`.
- Bundling fonts for scripts other than Latin (§4.2).
- Localizing her name per language (decided with character generation).

## 3. Boundary and Ownership

| Item | Owner |
|---|---|
| Locale registry, current locale, translation lookup, formatting functions | This module (`app/src/i18n/`) |
| Translation text | `app/src/i18n/locales/<tag>.json`; `en.json` is the source of the key set |
| Typography per script (line height, font) | The visual system ([design_visual_system.md](design_visual_system.md)), reading the current locale's script from this module |
| Layout direction (LTR/RTL) | This module decides it; components use start/end, never left/right |
| What she says, her notes, text in her templates | Her (the content layer); never goes through translation keys |

## 4. Interfaces and Data Shapes

### 4.1 Locale registry and API

```ts
/** BCP 47 tag of a registered locale, e.g. 'en', 'zh-Hans'. Not a closed union. */
type LocaleTag = string

type Script = 'latin' | 'cjk' | 'other'
type Direction = 'ltr' | 'rtl'

interface LocaleEntry {
  tag: LocaleTag
  script: Script            // selects typography (visual system §4.2)
  direction: Direction
  nativeName: string        // shown in the language picker, e.g. 'English', '简体中文'
  matches: string[]         // device tags mapped to this entry, e.g. ['zh', 'zh-CN', 'zh-SG', 'zh-Hans-*']
  messages: () => Promise<Messages>   // lazily loaded translation file
}

const LOCALES: LocaleEntry[]          // the registry; en first

/** Current locale entry. Components read it through a hook and re-render when it changes. */
function useLocale(): LocaleEntry

/** System text by key; vars are interpolated, count selects the plural form by the locale's plural rules. */
function t(key: string, vars?: Record<string, string | number> & { count?: number }): string

/** Platform formatting, implemented with Intl for the current locale. */
function formatDate(d: Date, style: 'day' | 'weekday-day' | 'time'): string
function formatNumber(n: number): string
function formatMoney(m: Money): string     // Money: design_building_system Appendix A
function formatList(items: string[]): string
```

- Libraries: i18next + react-i18next for lookup and plural handling (ICU
  plural categories via `Intl.PluralRules`); expo-localization for device
  preferences.
- Key names: lowercase, dot-separated, grouped by feature, e.g.
  `today.greeting`, `dock.notes`, `common.save`.
- Translations never concatenate sentence fragments in code; a full sentence
  is one key with named variables, so each language can reorder words.

### 4.2 Scripts and direction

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

- **Choosing a locale at startup:** walk the device's preferred-language list
  and take the first that matches a registry entry's `matches`; if none
  matches, use `en`.
- **User override:** the user can pick a language in settings, overriding the
  device language (the settings UI is deferred; the interface exists now).
- **Fallback chain:** current locale → `en`. A missing key never shows the key
  itself.
- **Switching:** no restart; every component reading the locale updates
  immediately. Switching between directions may require a reload of the root
  layout; that is acceptable when it happens.

## 6. Invariants

1. User-facing system text is obtained only through `t()`.
2. Every translation file has exactly the key set of `en.json`, with the same
   interpolation variables per key (a test fails on any difference).
3. Dates, times, numbers, money and lists are output only through this
   module's formatting functions.
4. No component uses physical left/right for layout or alignment; only
   start/end.
5. No component has a fixed width for text; layouts tolerate at least 40%
   longer text than English.
6. The locale registry is the only place that lists languages.
7. Her content never enters translation files; the platform does not translate
   what she says.

## 7. Failure Modes and Validation

- Key-set or variable mismatch: a unit test fails and lists the keys per file.
- Hard-coded strings that skip `t()`: a lint rule flags bare text in JSX (rule
  chosen at implementation).
- Text expansion and direction: the component gallery offers a
  pseudo-locale (accented, ~40% longer text) and a forced-RTL mode, so layout
  can be checked before any such language exists.
- Bilingual check of her rooms: the checker renders each room in every shipped
  locale (deferred, see design_building_system §17).

## 8. Deferred Scope

- The language option in the settings UI.
- The checker's multi-locale rendering check.
- Shipping more languages and typography values for more scripts.

## 9. Changelog

Full history: [i18n Changelog](../changelog/design_i18n.md).
