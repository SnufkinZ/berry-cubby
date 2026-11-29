import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Files } from './files';

const PREFIX = 'berrycubby.file:';
const key = (path: string) => `${PREFIX}${path}`;

/** Web has no documents directory: each file is one browser-storage value. */
export function appFiles(): Files {
  return {
    async append(path, text) {
      const before = (await AsyncStorage.getItem(key(path))) ?? '';
      await AsyncStorage.setItem(key(path), before + text);
    },
    write: (path, text) => AsyncStorage.setItem(key(path), text),
    read: (path) => AsyncStorage.getItem(key(path)),
    remove: (path) => AsyncStorage.removeItem(key(path)),
    async list(dir) {
      const prefix = key(`${dir.replace(/\/$/, '')}/`);
      const keys = await AsyncStorage.getAllKeys();
      return keys.filter((k) => k.startsWith(prefix)).map((k) => k.slice(PREFIX.length)).sort();
    },
  };
}
