# i18n Changelog

Source: [design_i18n.md](../ui/design_i18n.md)

## 0.1.0

- First contract: designed for any language through a locale registry (tag, script, direction); ships `en` (default, fallback) and `zh-Hans`; translation-key rule, locale selection and fallback, script-aware typography, RTL readiness, formatting functions, separation of system text from her content.
- Review revisions: message format with plural categories from `Intl.PluralRules`; logical-key validation; `useT()` and a persisted language preference with `'system'`; atomic switching and load-failure handling; formatting context separate from the UI language (device region, time zone, hour cycle); currency from `Money`; official-blueprint text under translation keys.
