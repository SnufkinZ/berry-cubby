/** The user's notification settings and her wake limits (design_notifications §3). */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { parseTime, type Rules } from './rules';

export interface NotificationSettings extends Rules {
  /** "Notifications from {{name}}". */
  on: boolean;
  /** The chat has asked and was answered. */
  answered: boolean;
  wakesPerDay: number;
  wakeGapMinutes: number;
}

const KEY = 'berrycubby.notifications';
export const DEFAULTS: NotificationSettings = { on: false, answered: false, quiet: [], perDay: null, gapMinutes: null, wakesPerDay: 6, wakeGapMinutes: 30 };
/** The highest value each number setting takes. */
export const MAX = { perDay: 50, gapMinutes: 1440, wakesPerDay: 50, wakeGapMinutes: 1440 } as const;

let current = DEFAULTS;
let loaded: Promise<void> | null = null;
const listeners = new Set<(next: NotificationSettings, before: NotificationSettings) => void>();

export const notificationSettings = () => current;

export function loadNotificationSettings(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY)
    .then((saved) => {
      if (saved) change(cleaned(JSON.parse(saved) as Partial<NotificationSettings>));
    })
    .catch(() => undefined);
  return loaded;
}

export async function setNotificationSettings(patch: Partial<NotificationSettings>): Promise<void> {
  await loadNotificationSettings();
  change({ ...current, ...patch });
  await AsyncStorage.setItem(KEY, JSON.stringify(current)).catch(() => undefined);
}

export function subscribeNotificationSettings(listener: (next: NotificationSettings, before: NotificationSettings) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function change(next: NotificationSettings) {
  const before = current;
  current = next;
  listeners.forEach((l) => l(next, before));
}

/** A saved file that does not fit falls back field by field. */
function cleaned(saved: Partial<NotificationSettings>): NotificationSettings {
  const number = <T>(key: keyof typeof MAX, fallback: T) => {
    const v = saved[key];
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX[key] ? v : fallback;
  };
  return {
    on: saved.on === true,
    answered: saved.answered === true,
    quiet: Array.isArray(saved.quiet) ? saved.quiet.filter((q) => parseTime(String(q?.from)) && parseTime(String(q?.to)) && q.from !== q.to) : [],
    perDay: number('perDay', null),
    gapMinutes: number('gapMinutes', null),
    wakesPerDay: number('wakesPerDay', DEFAULTS.wakesPerDay),
    wakeGapMinutes: number('wakeGapMinutes', DEFAULTS.wakeGapMinutes),
  };
}
