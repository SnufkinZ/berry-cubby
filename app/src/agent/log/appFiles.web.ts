import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Files } from './files';


const key = (path: string) => `berrycubby.file:${path}`;

/** Web has no documents directory: each file is one browser-storage value. */
export function appFiles(): Files {
  return {
    async append(path, text) {
      const before = (await AsyncStorage.getItem(key(path))) ?? '';
      await AsyncStorage.setItem(key(path), before + text);
    },
    read: (path) => AsyncStorage.getItem(key(path)),
    remove: (path) => AsyncStorage.removeItem(key(path)),
  };
}
