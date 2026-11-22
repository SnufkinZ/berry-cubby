/**
 * The locale registry: the only place that lists UI languages
 * (docs/ui/design_i18n.md §4.1, invariant 6).
 */
import type { Script } from '../design/tokens';

/** BCP 47 tag of a registered UI language, e.g. 'en', 'zh-Hans'. Not a closed union. */
export type LocaleTag = string;
export type Direction = 'ltr' | 'rtl';

/** Nested JSON; leaves are strings. */
export type Messages = { [segment: string]: string | Messages };

export interface LocaleEntry {
  tag: LocaleTag;
  /** Selects typography (visual system §4.1). */
  script: Script;
  direction: Direction;
  /** Shown in the language picker. */
  nativeName: string;
  /** Device language tags mapped here; a trailing '*' matches any subtags. */
  matches: string[];
  messages: () => Promise<Messages>;
}

export const LOCALES: LocaleEntry[] = [
  {
    tag: 'en',
    script: 'latin',
    direction: 'ltr',
    nativeName: 'English',
    matches: ['en', 'en-*'],
    messages: async () => require('./locales/en.json') as Messages,
  },
  {
    tag: 'zh-Hans',
    script: 'cjk',
    direction: 'ltr',
    nativeName: '简体中文',
    matches: ['zh', 'zh-CN', 'zh-SG', 'zh-MY', 'zh-Hans', 'zh-Hans-*'],
    messages: async () => require('./locales/zh-Hans.json') as Messages,
  },
];

/** The default and fallback language. */
export const FALLBACK_TAG: LocaleTag = 'en';

export function getEntry(tag: LocaleTag): LocaleEntry | undefined {
  return LOCALES.find((l) => l.tag === tag);
}

export function fallbackEntry(): LocaleEntry {
  return getEntry(FALLBACK_TAG)!;
}

function matchesPattern(deviceTag: string, pattern: string): boolean {
  const d = deviceTag.toLowerCase();
  const p = pattern.toLowerCase();
  if (p.endsWith('-*')) return d === p.slice(0, -2) || d.startsWith(p.slice(0, -1));
  return d === p;
}

/** First registered language matching the device's preferred-language list, else the fallback. */
export function matchDeviceLocales(deviceTags: string[]): LocaleEntry {
  for (const tag of deviceTags) {
    const hit = LOCALES.find((l) => l.matches.some((p) => matchesPattern(tag, p)));
    if (hit) return hit;
  }
  return fallbackEntry();
}
