import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Localization from 'expo-localization';

import { LOCALES } from '../registry';
import * as store from '../store';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-localization', () => ({
  getLocales: jest.fn(() => [{ languageTag: 'en-GB', regionCode: 'GB' }]),
  getCalendars: jest.fn(() => [{ timeZone: 'Europe/London', uses24hourClock: true }]),
}));

const device = (...tags: string[]) =>
  (Localization.getLocales as jest.Mock).mockReturnValue(
    tags.map((languageTag) => ({ languageTag, regionCode: languageTag.split('-').pop() })),
  );

beforeEach(async () => {
  store.__resetForTests();
  await AsyncStorage.clear();
  device('en-GB');
});

describe('i18n store (design_i18n §5)', () => {
  it('starts from the device language with preference system', async () => {
    device('zh-CN');
    await store.initI18n();
    expect(store.getState().locale.tag).toBe('zh-Hans');
    expect(store.getLanguagePreference()).toBe('system');
  });

  it('starts from a persisted preference', async () => {
    await AsyncStorage.setItem(store.PREFERENCE_KEY, 'zh-Hans');
    await store.initI18n();
    expect(store.getState().locale.tag).toBe('zh-Hans');
  });

  it('switches atomically and persists the preference', async () => {
    await store.initI18n();
    const seen: string[] = [];
    const unsub = store.subscribe(() => seen.push(`${store.getState().locale.tag}/${store.getState().locale.script}`));
    await store.setLanguagePreference('zh-Hans');
    unsub();
    expect(seen).toEqual(['zh-Hans/cjk']);
    expect(store.getI18n().t('today.title')).toBe('今天');
    expect(await AsyncStorage.getItem(store.PREFERENCE_KEY)).toBe('zh-Hans');
  });

  it('keeps the current language when loading fails', async () => {
    await store.initI18n();
    const zh = LOCALES.find((l) => l.tag === 'zh-Hans')!;
    const original = zh.messages;
    zh.messages = () => Promise.reject(new Error('offline'));
    try {
      await expect(store.setLanguagePreference('zh-Hans')).rejects.toThrow('offline');
    } finally {
      zh.messages = original;
    }
    expect(store.getState().locale.tag).toBe('en');
    expect(store.getLanguagePreference()).toBe('system');
    expect(await AsyncStorage.getItem(store.PREFERENCE_KEY)).toBeNull();
  });

  it('follows a device language change on foreground when the preference is system', async () => {
    await store.initI18n();
    expect(store.getState().locale.tag).toBe('en');
    device('zh-Hans-CN');
    await store.refreshFromDevice();
    expect(store.getState().locale.tag).toBe('zh-Hans');
  });

  it('ignores a device language change when a language is chosen', async () => {
    await store.initI18n();
    await store.setLanguagePreference('en');
    device('zh-CN');
    await store.refreshFromDevice();
    expect(store.getState().locale.tag).toBe('en');
  });

  it('uses the device region for formatting', async () => {
    await store.initI18n();
    expect(store.getState().formatContext).toEqual({ formatLocale: 'en-GB', timeZone: 'Europe/London', hourCycle: 'h23' });
  });

  it('lets the latest request win when an earlier one finishes later', async () => {
    await store.initI18n();
    const zh = LOCALES.find((l) => l.tag === 'zh-Hans')!;
    const original = zh.messages;
    let release!: () => void;
    zh.messages = () => new Promise((resolve) => (release = () => resolve(original())));
    try {
      const first = store.setLanguagePreference('zh-Hans');
      await store.setLanguagePreference('en');
      release();
      await first;
    } finally {
      zh.messages = original;
    }
    expect(store.getState().locale.tag).toBe('en');
    expect(store.getLanguagePreference()).toBe('en');
    expect(await AsyncStorage.getItem(store.PREFERENCE_KEY)).toBe('en');
  });

  it('does not report the failure of a superseded request', async () => {
    await store.initI18n();
    const zh = LOCALES.find((l) => l.tag === 'zh-Hans')!;
    const original = zh.messages;
    let fail!: () => void;
    zh.messages = () => new Promise((_, reject) => (fail = () => reject(new Error('offline'))));
    try {
      const first = store.setLanguagePreference('zh-Hans');
      await store.setLanguagePreference('en');
      fail();
      await expect(first).resolves.toBeUndefined();
    } finally {
      zh.messages = original;
    }
    expect(store.getState().locale.tag).toBe('en');
  });

  it('never lets a foreground refresh preempt a choice that is still loading', async () => {
    await store.initI18n();
    const zh = LOCALES.find((l) => l.tag === 'zh-Hans')!;
    const original = zh.messages;
    let release!: () => void;
    zh.messages = () => new Promise((resolve) => (release = () => resolve(original())));
    try {
      const choice = store.setLanguagePreference('zh-Hans');
      device('en-US');
      await store.refreshFromDevice();
      release();
      await choice;
    } finally {
      zh.messages = original;
    }
    expect(store.getState().locale.tag).toBe('zh-Hans');
    expect(await AsyncStorage.getItem(store.PREFERENCE_KEY)).toBe('zh-Hans');
  });
});
