/**
 * React access to the i18n store (docs/ui/design_i18n.md §4.3).
 * Components obtain t() only from useT() (invariant 1).
 */
import { useCallback, useSyncExternalStore } from 'react';

import type { FormatContext, Formatters } from './format';
import { pseudoLocalize } from './pseudo';
import type { Direction, LocaleEntry } from './registry';
import { getI18n, getState, subscribe, type I18nState } from './store';

export type TranslateVars = Record<string, string | number> & { count?: number };
export type Translate = (key: string, vars?: TranslateVars) => string;

export function useI18nState(): I18nState {
  return useSyncExternalStore(subscribe, getState, getState);
}

export function useLocale(): LocaleEntry {
  return useI18nState().locale;
}

export function useFormatContext(): FormatContext {
  return useI18nState().formatContext;
}

/** Formatting functions bound to the current formatting context (invariant 3). */
export function useFormat(): Formatters {
  return useI18nState().formatters;
}

/** Layout direction, including the gallery's forced-RTL mode. */
export function useDirection(): Direction {
  const s = useI18nState();
  return s.dev.forceRtl ? 'rtl' : s.locale.direction;
}

export function useT(): Translate {
  const { revision, dev, locale } = useI18nState();
  return useCallback<Translate>(
    (key, vars) => {
      const i18n = getI18n();
      const options = { lng: locale.tag, ...vars };
      // A key itself is never shown (§5): a key missing in every language renders empty.
      const text = i18n.exists(key, options) ? (i18n.t(key, options) as string) : '';
      return dev.pseudo ? pseudoLocalize(text) : text;
    },
    // revision re-binds after every switch or dev override change
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [revision, dev.pseudo, locale.tag],
  );
}
