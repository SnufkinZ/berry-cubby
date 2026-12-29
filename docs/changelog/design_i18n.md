# i18n Changelog

Source: [design_i18n.md](../ui/design_i18n.md)

## 0.2.15

- §3: `shell.shape_*` for the new shape of the app's own rooms; new `rooms.today.*` keys, with those of the older shape kept.

## 0.2.14

- §3: `shell.trouble_*` for the page about crashes and the rooms' code.

## 0.2.13

- §3: `shell.home_*` for the settings of her home and `shell.feel_*` for the speed test. `shell.world_*` and `shell.navigation_*` are gone; `rooms.world.*` serves the engine's tests.

## 0.2.12

- §3: `shell.world_*` and `rooms.world.*` for the world engine's prototype.

## 0.2.11

- §3: `shell.library*` and `shell.sticker_own` for the user's own stickers, `shell.dock_unread` for the unread mark.

## 0.2.10

- §3: `shell.message_*`, `shell.working`, `shell.reconnecting`, `shell.picture_*` and `shell.sticker` for the chat.

## 0.2.9

- §3: `demo.*` holds the demo's bar, hints and notices; the script's lines are not keys.

## 0.2.8

- The language preference is stored under `berrycubby.languagePreference`,
  with no migration from the former key: no released build holds one.

## 0.2.7

- `shell.navigation_*`: the development setting that switches the
  navigation bar variant (navigation §5.10).

## 0.2.6

- Her room's keys are `rooms.me.*` (the doc said `rooms.her.*`). The
  starter rooms add `rooms.me.water` and drop Today's detail-page keys.

## 0.2.5

- `shell.arrange_page` and `shell.arrange_done` for the profile menu.

## 0.2.4

- Add English and Simplified Chinese labels for body movement, pinned state, the pin menu and keyboard shortcuts.

## 0.2.3

- Add English and Simplified Chinese copy for the shell, its accessibility labels and the two bundled rooms. Her name is interpolated from the shell configuration with a localized placeholder.

## 0.2.2

- Document native Intl list formatting and its locale data requirement. Add localized room failure and Retry labels.

## 0.2.1

- Development sample rooms keep their fixed text under the `rooms.` namespace.

## 0.2.0

- Implemented in `app/src/i18n/`; status Current.
- The module keeps its own store instead of react-i18next, so messages, script, direction and formatting context switch in one update; i18next still does lookup and plurals.
- Switch requests are ordered: only the latest takes effect and is persisted; a foreground refresh never preempts a loading choice.
- Formatting is reached through `useFormat()` / `createFormatters(ctx)`; `formatMoney` takes a `MoneyAmount` (currency + exact decimal string) until `Money` exists.
- Added `useDirection()` and `I18nProvider`; the preference is stored under `strawberry.languagePreference`; the gallery's pseudo-locale and forced RTL are non-persisted development overrides.

## 0.1.0

- First contract: designed for any language through a locale registry (tag, script, direction); ships `en` (default, fallback) and `zh-Hans`; translation-key rule, locale selection and fallback, script-aware typography, RTL readiness, formatting functions, separation of system text from her content.
- Review revisions: message format with plural categories from `Intl.PluralRules`; logical-key validation; `useT()` and a persisted language preference with `'system'`; atomic switching and load-failure handling; formatting context separate from the UI language (device region, time zone, hour cycle); currency from `Money`; official-blueprint text under translation keys.
