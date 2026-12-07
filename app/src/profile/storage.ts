/**
 * The app's key-value storage. In the demo every key carries the demo
 * generation's prefix, so the demo neither reads nor writes the user's
 * settings, logs or memory (design_agent §4.10).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { DEMO_GENERATION, demoKeyPrefix, leftovers } from './profile';

const prefix = DEMO_GENERATION === null ? '' : demoKeyPrefix(DEMO_GENERATION);
const isDemoKey = (key: string) => /^demo\d+:/.test(key);

const storage = {
  getItem: (key: string) => AsyncStorage.getItem(prefix + key),
  setItem: (key: string, value: string) => AsyncStorage.setItem(prefix + key, value),
  removeItem: (key: string) => AsyncStorage.removeItem(prefix + key),
  /** This profile's keys, without its prefix. */
  async getAllKeys(): Promise<string[]> {
    const keys = await AsyncStorage.getAllKeys();
    return prefix ? keys.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)) : keys.filter((k) => !isDemoKey(k));
  },
};

export default storage;

const ended = leftovers();

/** Deletes the keys of demos that have ended; their databases go when the store opens. */
export async function clearOldDemoKeys(): Promise<void> {
  if (!ended.generations.length) return;
  const old = ended.generations.map(demoKeyPrefix);
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => old.some((p) => k.startsWith(p)));
  await AsyncStorage.multiRemove(keys);
  ended.cleaned('keys');
}
