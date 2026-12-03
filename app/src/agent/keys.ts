/**
 * The API key (design_agent §5.7): kept in the OS secure store on
 * Android and iOS. On web, where there is no secure store, it lives in
 * memory for the session only; a development build keeps it in the tab's
 * session storage, so that a reload does not lose it. The key never enters the database, the
 * session log, records or the trace; adapters read it at call time.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export interface KeyBackend {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
}

export interface KeyStore {
  get(profile: string): Promise<string | null>;
  set(profile: string, key: string): Promise<void>;
  clear(profile: string): Promise<void>;
  /** Whether a saved key survives a restart (false on web). */
  readonly persistent: boolean;
  /** Called after every change, for screens that show the key's state. */
  subscribe(listener: () => void): () => void;
}

/** SecureStore keys may hold letters, digits, `.`, `-` and `_`. */
const slot = (profile: string) => `berrycubby.key.${profile.replace(/[^A-Za-z0-9._-]/g, '_')}`;

export function createKeyStore(backend: KeyBackend, persistent: boolean): KeyStore {
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  return {
    persistent,
    get: (profile) => backend.get(slot(profile)),
    async set(profile, key) {
      const trimmed = key.trim();
      if (!trimmed) throw new Error('Empty key');
      await backend.set(slot(profile), trimmed);
      changed();
    },
    async clear(profile) {
      await backend.remove(slot(profile));
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function memoryBackend(): KeyBackend {
  const values = new Map<string, string>();
  return {
    get: async (name) => values.get(name) ?? null,
    set: async (name, value) => void values.set(name, value),
    remove: async (name) => void values.delete(name),
  };
}

const secureBackend: KeyBackend = {
  get: (name) => SecureStore.getItemAsync(name),
  set: (name, value) => SecureStore.setItemAsync(name, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  remove: (name) => SecureStore.deleteItemAsync(name),
};

/** The tab's own storage. Without it (tests, a blocked browser) the key stays in memory. */
export function tabBackend(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): KeyBackend {
  const memory = memoryBackend();
  const tried = <T>(work: () => T): T | null => {
    try {
      return work();
    } catch {
      return null;
    }
  };
  return {
    get: async (name) => tried(() => storage.getItem(name)) ?? memory.get(name),
    async set(name, value) {
      await memory.set(name, value);
      tried(() => storage.setItem(name, value));
    },
    async remove(name) {
      await memory.remove(name);
      tried(() => storage.removeItem(name));
    },
  };
}

function tabStorage(): Storage | null {
  try {
    return __DEV__ && Platform.OS === 'web' ? globalThis.sessionStorage ?? null : null;
  } catch {
    return null;
  }
}

const native = Platform.OS === 'android' || Platform.OS === 'ios';

const tab = tabStorage();

/** The app's key store. */
export const keyStore: KeyStore = native ? createKeyStore(secureBackend, true) : createKeyStore(tab ? tabBackend(tab) : memoryBackend(), false);

/** Where the key is kept, for the settings' note. */
export const keyPlace: 'device' | 'tab' | 'memory' = native ? 'device' : tab ? 'tab' : 'memory';

/** The last four characters, for showing which key is saved. */
export function keyHint(key: string): string {
  return key.length > 8 ? key.slice(-4) : '';
}
