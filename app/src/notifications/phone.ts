/** The phone's notification queue, through expo-notifications (design_notifications §2). */
import type * as Expo from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import type { Phone } from './notifications';
import type { Note } from './rules';

const CHANNEL = 'messages';

let lib: typeof Expo | null = null;
try {
  // Importing throws where the native module is missing (an older development build).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  lib = require('expo-notifications') as typeof Expo;
  // While the app is open the wake fires instead (§3).
  lib.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
  });
} catch {
  lib = null;
}

let since: number | null = AppState.currentState === 'background' ? null : Date.now();
AppState.addEventListener('change', (state) => {
  if (state === 'background') since = null;
  else if (state === 'active') since ??= Date.now();
});

const read = (r: Expo.NotificationPermissionsStatus) => r.granted || r.ios?.status === lib!.IosAuthorizationStatus.PROVISIONAL;

let channel: Promise<unknown> | null = null;
/** Android needs a channel before it asks or shows anything. Its name is the app's, for the phone's settings. */
function ready(): Promise<unknown> {
  if (Platform.OS !== 'android') return Promise.resolve();
  return (channel ??= lib!.setNotificationChannelAsync(CHANNEL, {
    name: 'BerryCubby',
    importance: lib!.AndroidImportance.DEFAULT,
    lockscreenVisibility: lib!.AndroidNotificationVisibility.PRIVATE,
  }).catch((error) => {
    channel = null;
    throw error;
  }));
}

export const phone: Phone = {
  async permission() {
    if (!lib) return 'unsupported';
    const r = await lib.getPermissionsAsync();
    return read(r) ? 'granted' : r.status === 'undetermined' ? 'not-asked' : 'denied';
  },
  async ask() {
    if (!lib) return 'denied';
    await ready();
    return read(await lib.requestPermissionsAsync()) ? 'granted' : 'denied';
  },
  async scheduled(): Promise<Note[]> {
    const all = (await lib?.getAllScheduledNotificationsAsync()) ?? [];
    return all.map(({ identifier, content }) => ({ id: identifier, at: Number(content.data?.at), title: content.title ?? '', body: content.body ?? '' }));
  },
  async schedule(note) {
    if (!lib) return;
    await ready();
    await lib.scheduleNotificationAsync({
      identifier: note.id,
      content: { title: note.title, body: note.body, data: { at: note.at } },
      trigger: { type: lib.SchedulableTriggerInputTypes.DATE, date: note.at, channelId: CHANNEL },
    });
  },
  async cancel(id) {
    await lib?.cancelScheduledNotificationAsync(id);
  },
  async presented() {
    return ((await lib?.getPresentedNotificationsAsync()) ?? []).map((n) => n.request.identifier);
  },
  async dismiss(id) {
    await lib?.dismissNotificationAsync(id);
  },
  onTap(listener) {
    if (!lib) return () => undefined;
    const api = lib;
    const deliver = (r: Expo.NotificationResponse) => {
      listener(r.notification.request.identifier, `${r.notification.request.identifier}@${r.notification.date}`);
      api.clearLastNotificationResponse();
    };
    // The tap that started the app came before anyone listened.
    const first = api.getLastNotificationResponse();
    if (first) deliver(first);
    const sub = api.addNotificationResponseReceivedListener(deliver);
    return () => sub.remove();
  },
  activeSince: () => since,
};
