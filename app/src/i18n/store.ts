/**
 * Current UI language, formatting context and language preference
 * (docs/ui/design_i18n.md §4.3, §5). A small external store; React reads it
 * through the hooks in ./hooks.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCalendars, getLocales } from 'expo-localization';
import { createInstance, type i18n as I18n } from 'i18next';

import { buildFormatContext, createFormatters, type FormatContext, type Formatters } from './format';
import { fallbackEntry, getEntry, matchDeviceLocales, type LocaleEntry, type LocaleTag } from './registry';

export type LanguagePreference = LocaleTag | 'system';

/** Development-only overrides for the component gallery. */
export interface DevOverrides {
  pseudo: boolean;
  forceRtl: boolean;
}

export interface I18nState {
  ready: boolean;
  locale: LocaleEntry;
  preference: LanguagePreference;
  formatContext: FormatContext;
  formatters: Formatters;
  dev: DevOverrides;
  /** Bumped on every switch so translation functions re-bind. */
  revision: number;
}

export const PREFERENCE_KEY = 'berrycubby.languagePreference';

const instance: I18n = createInstance();

function readDevice() {
  const locales = getLocales();
  const calendar = getCalendars()[0];
  return {
    tags: locales.map((l) => l.languageTag),
    region: {
      regionCode: locales[0]?.regionCode ?? null,
      timeZone: calendar?.timeZone ?? null,
      uses24hourClock: calendar?.uses24hourClock ?? null,
    },
  };
}

function contextFor(locale: LocaleEntry) {
  const formatContext = buildFormatContext(locale.tag, readDevice().region);
  return { formatContext, formatters: createFormatters(formatContext) };
}

const initialLocale = fallbackEntry();
let state: I18nState = {
  ready: false,
  locale: initialLocale,
  preference: 'system',
  ...contextFor(initialLocale),
  dev: { pseudo: false, forceRtl: false },
  revision: 0,
};

const listeners = new Set<() => void>();
function setState(patch: Partial<I18nState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const getState = (): I18nState => state;
export const getI18n = (): I18n => instance;

function resolvePreference(p: LanguagePreference): LocaleEntry {
  if (p !== 'system') return getEntry(p) ?? fallbackEntry();
  return matchDeviceLocales(readDevice().tags);
}

/** Loads a language's messages into i18next without making it current. */
async function load(entry: LocaleEntry): Promise<void> {
  if (instance.hasResourceBundle(entry.tag, 'translation')) return;
  const messages = await entry.messages();
  instance.addResourceBundle(entry.tag, 'translation', messages, true, true);
}

/** Sequence number of the latest switch request; older requests never commit. */
let latestRequest = 0;
/** The request still loading, if any. A foreground refresh never preempts it. */
let inFlight: number | null = null;

/**
 * Atomic switch: load first, then change language, script, direction and
 * formatting context in one update. On failure nothing changes. Returns false
 * when a newer request superseded this one (it then changes nothing and does
 * not report its own failure).
 */
async function switchTo(entry: LocaleEntry, preference: LanguagePreference): Promise<boolean> {
  const request = ++latestRequest;
  const stale = () => request !== latestRequest;
  inFlight = request;
  try {
    await load(entry);
    if (stale()) return false;
    await instance.changeLanguage(entry.tag);
  } catch (e) {
    if (stale()) return false;
    throw e;
  } finally {
    if (inFlight === request) inFlight = null;
  }
  if (stale()) return false;
  setState({ locale: entry, preference, ...contextFor(entry), revision: state.revision + 1, ready: true });
  return true;
}

let initPromise: Promise<void> | null = null;

/** Startup (§5): read the preference, pick a language, fall back to en on failure. */
export function initI18n(): Promise<void> {
  initPromise ??= (async () => {
    const fallback = fallbackEntry();
    await instance.init({
      lng: fallback.tag,
      fallbackLng: fallback.tag,
      resources: {},
      interpolation: { escapeValue: false },
    });
    await load(fallback);
    let preference: LanguagePreference = 'system';
    try {
      const stored = await AsyncStorage.getItem(PREFERENCE_KEY);
      if (stored === 'system' || (stored && getEntry(stored))) preference = stored;
    } catch {
      // Unreadable storage: follow the system.
    }
    try {
      await switchTo(resolvePreference(preference), preference);
    } catch {
      await switchTo(fallback, preference);
    }
  })();
  return initPromise;
}

export function getLanguagePreference(): LanguagePreference {
  return state.preference;
}

/** Persisted on the device. Resolves once the switch is complete; rejects (and changes nothing) on load failure. */
export async function setLanguagePreference(p: LanguagePreference): Promise<void> {
  if (p !== 'system' && !getEntry(p)) throw new Error(`Unknown language: ${p}`);
  // Only the request that actually committed is persisted.
  if (await switchTo(resolvePreference(p), p)) await AsyncStorage.setItem(PREFERENCE_KEY, p);
}

/** Called when the app returns to the foreground (§5). */
export async function refreshFromDevice(): Promise<void> {
  // A user's choice that is still loading wins over the device language.
  if (!state.ready || inFlight !== null) return;
  const next = state.preference === 'system' ? resolvePreference('system') : state.locale;
  if (next.tag !== state.locale.tag) {
    try {
      await switchTo(next, state.preference);
    } catch {
      // Keep the current language.
    }
    return;
  }
  const ctx = contextFor(state.locale);
  if (JSON.stringify(ctx.formatContext) !== JSON.stringify(state.formatContext)) setState(ctx);
}

export function setDevOverrides(patch: Partial<DevOverrides>): void {
  setState({ dev: { ...state.dev, ...patch }, revision: state.revision + 1 });
}

/** Test hook: reset module state. */
export function __resetForTests(): void {
  initPromise = null;
  latestRequest = 0;
  inFlight = null;
  listeners.clear();
  for (const l of Object.keys(instance.store?.data ?? {})) instance.removeResourceBundle(l, 'translation');
  state = { ...state, ready: false, locale: initialLocale, preference: 'system', revision: 0, dev: { pseudo: false, forceRtl: false } };
}
