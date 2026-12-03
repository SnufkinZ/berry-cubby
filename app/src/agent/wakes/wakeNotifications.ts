/** Her wakes' notifications: the app's queue, and what she is told about them (design_notifications §3). */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { LocalNotifications, type Ledger } from '../../notifications/notifications';
import { phone } from '../../notifications/phone';
import { loadNotificationSettings, notificationSettings, setNotificationSettings, type NotificationSettings } from '../../notifications/settings';
import { systemClock } from '../foundation/clock';
import { wakeNotes, type Wake } from './wakes';

const LEDGER = 'berrycubby.notifications.ledger';

export const notifications = new LocalNotifications(phone, {
  clock: systemClock,
  async settings() {
    await loadNotificationSettings();
    return notificationSettings();
  },
  loadLedger: async () => JSON.parse((await AsyncStorage.getItem(LEDGER)) ?? 'null') as Ledger | null,
  saveLedger: (ledger) => AsyncStorage.setItem(LEDGER, JSON.stringify(ledger)),
});

const all = (wakes: Wake[], title = '') => wakes.flatMap((w) => wakeNotes(w, title, systemClock.now()));

export const notesTo = (wakes: Wake[], title: string) => notifications.sync('wakes', all(wakes, title));

/** What becomes of this wake's notification; null when it shows. */
function verdict(w: Wake, blocked: Map<string, string>): string | null {
  const notes = wakeNotes(w, '', systemClock.now());
  const whys = notes.flatMap((n) => blocked.get(n.id) ?? []);
  if (!whys.length) return null;
  const rules = [...new Set(whys)].join('; ');
  return whys.length === notes.length
    ? `will not appear: a rule of the user's blocks it (${rules})`
    : `will not appear on ${whys.length} of its next ${notes.length} days: a rule of the user's blocks it (${rules})`;
}

/** For wake.set. */
export async function noteLine(w: Wake, wakes: Wake[]): Promise<string> {
  await loadNotificationSettings();
  const permission = await notifications.permission();
  if (permission === 'unsupported') return 'No notification will appear: this device cannot show them. The wake itself is set.';
  if (!notificationSettings().on) return 'No notification will appear, because the user has not allowed them. The wake itself is set.';
  if (permission !== 'granted') return "No notification will appear, because the phone's settings block them. The wake itself is set.";
  const blocked = verdict(w, await notifications.blocked(all(wakes)));
  return blocked ? `Its notification ${blocked}. The wake itself is set.` : 'Its notification will appear if the app is closed then.';
}

/** What she is told when the user changes a setting. */
export async function rulesChanged(wakes: Wake[], before: NotificationSettings, next: NotificationSettings): Promise<string[]> {
  const lines: string[] = [];
  if (before.on !== next.on) lines.push(next.on ? 'The user now allows your notifications.' : 'The user turned your notifications off. Your wakes stay.');
  if (!next.on) return lines;
  const same = before.perDay === next.perDay && before.gapMinutes === next.gapMinutes && JSON.stringify(before.quiet) === JSON.stringify(next.quiet);
  if (same) return lines;
  const notes = all(wakes);
  const then = await notifications.blocked(notes, before);
  const now = await notifications.blocked(notes, next);
  for (const w of wakes) {
    const is = verdict(w, now);
    if (verdict(w, then) !== is) lines.push(`The user changed their notification rules. The notification of ${w.id} ("${w.notify}") ${is ?? 'will appear again'}.`);
  }
  return lines;
}

// ─── asking (§3 rule 1) ────────────────────────────────────────────────────

export type Answer = 'allowed' | 'declined' | 'blocked';
const offers = new Set<() => void>();

/** The chat's item, until it was answered once. */
export async function offerNotifications(): Promise<void> {
  await loadNotificationSettings();
  const { on, answered } = notificationSettings();
  if (on || answered || (await notifications.permission()) === 'unsupported') return;
  offers.forEach((l) => l());
}

export function onNotificationOffer(listener: () => void): () => void {
  offers.add(listener);
  return () => offers.delete(listener);
}

/** Only after a tap by the user. `blocked`: the phone's own settings refuse. */
export async function allowNotifications(yes: boolean): Promise<Answer> {
  const granted = yes && ((await notifications.permission()) === 'granted' || (await notifications.ask()) === 'granted');
  await setNotificationSettings({ answered: true, on: granted });
  return granted ? 'allowed' : yes ? 'blocked' : 'declined';
}
