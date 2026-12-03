/** What she is told about her notifications, and the asking (design_notifications §3). */
import { setNotificationSettings, DEFAULTS, notificationSettings } from '../../../notifications/settings';
import type { Permission } from '../../../notifications/notifications';
import { allowNotifications, noteLine, offerNotifications, onNotificationOffer, rulesChanged } from '../wakeNotifications';
import type { Wake } from '../wakes';

const mockPhone = { permission: 'granted' as Permission, answer: 'granted' as 'granted' | 'denied', asked: 0 };
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../../../notifications/phone', () => ({
  phone: {
    permission: async () => mockPhone.permission,
    ask: async () => {
      mockPhone.asked++;
      return mockPhone.answer;
    },
    scheduled: async () => [], schedule: async () => {}, cancel: async () => {}, presented: async () => [], dismiss: async () => {},
    onTap: () => () => {}, activeSince: () => null,
  },
}));

const due = new Date();
due.setDate(due.getDate() + 1);
due.setHours(23, 0, 0, 0);
const wake = (extra: Partial<Wake> = {}): Wake => ({ id: 'w1', note: 'n', notify: 'Hi', when: { at: '' }, setAt: 0, due: due.getTime(), expiresAt: due.getTime() + 2.5 * 86_400_000, ...extra });
const QUIET = [{ from: '22:00', to: '08:00' }];

beforeEach(async () => {
  Object.assign(mockPhone, { permission: 'granted', answer: 'granted', asked: 0 });
  await setNotificationSettings(DEFAULTS);
});

it('tells her why none will appear', async () => {
  const w = wake();
  expect(await noteLine(w, [w])).toContain('the user has not allowed them');
  await setNotificationSettings({ on: true });
  expect(await noteLine(w, [w])).toBe('Its notification will appear if the app is closed then.');
  await setNotificationSettings({ quiet: QUIET });
  expect(await noteLine(w, [w])).toContain('quiet time 22:00–08:00');
  mockPhone.permission = 'denied';
  expect(await noteLine(w, [w])).toContain("phone's settings block");
  mockPhone.permission = 'unsupported';
  expect(await noteLine(w, [w])).toContain('this device cannot');
});

it('tells her when only some days are blocked', async () => {
  const daily = wake({ repeat: 'daily' });
  const other = wake({ id: 'w0', due: due.getTime() - 3_600_000 });
  await setNotificationSettings({ on: true, perDay: 1 });
  expect(await noteLine(daily, [other, daily])).toContain('1 of its next 3 days');
});

it('tells her when a changed rule blocks or frees one', async () => {
  const before = { ...DEFAULTS, on: true }, quiet = { ...before, quiet: QUIET };
  expect(await rulesChanged([wake()], before, quiet)).toEqual([expect.stringContaining('will not appear')]);
  expect(await rulesChanged([wake()], quiet, before)).toEqual([expect.stringContaining('will appear again')]);
  expect(await rulesChanged([wake()], before, { ...before, wakesPerDay: 3 })).toEqual([]);
  expect(await rulesChanged([wake()], before, DEFAULTS)).toEqual([expect.stringContaining('turned your notifications off')]);
});

it('offers until answered, and only a yes asks the phone', async () => {
  let offers = 0;
  onNotificationOffer(() => offers++);
  await offerNotifications();
  expect(offers).toBe(1);
  expect(await allowNotifications(false)).toBe('declined');
  await offerNotifications();
  expect([offers, mockPhone.asked]).toEqual([1, 0]);
  mockPhone.permission = 'not-asked';
  mockPhone.answer = 'denied';
  expect(await allowNotifications(true)).toBe('blocked');
  expect([mockPhone.asked, notificationSettings().on]).toEqual([1, false]);
  mockPhone.answer = 'granted';
  expect(await allowNotifications(true)).toBe('allowed');
  expect(notificationSettings().on).toBe(true);
});
