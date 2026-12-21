import AsyncStorage from '@react-native-async-storage/async-storage';

import { turnOffDebug, turnOnDebug } from '../debugMode';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

it('turns on only with the code, stays on, and turns off without it', async () => {
  const saved = async () => (await Promise.all((await AsyncStorage.getAllKeys()).map((k) => AsyncStorage.getItem(k)))).filter((v) => v === 'on').length;
  expect(await turnOnDebug('1234')).toBe(false);
  expect(await turnOnDebug('')).toBe(false);
  expect(await saved()).toBe(0);
  expect(await turnOnDebug(' 1221 ')).toBe(true);
  expect(await saved()).toBe(1);
  await turnOffDebug();
  expect(await saved()).toBe(0);
});
