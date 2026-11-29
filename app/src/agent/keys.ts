/**
 * The API key (design_agent §5.7): kept in the OS secure store on
 * Android and iOS. On web, where there is no secure store, it lives in
 * memory for the session only. The key never enters the database, the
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

const native = Platform.OS === 'android' || Platform.OS === 'ios';

/** The app's key store. */
export const keyStore: KeyStore = native ? createKeyStore(secureBackend, true) : createKeyStore(memoryBackend(), false);

/** The last four characters, for showing which key is saved. */
export function keyHint(key: string): string {
  return key.length > 8 ? key.slice(-4) : '';
}
