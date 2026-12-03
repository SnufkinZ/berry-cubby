/** The daily greeting setting (design_agent §5.7), on by default. */
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'berrycubby.greeting';
const listeners = new Set<() => void>();
let on = true;
let loaded: Promise<void> | null = null;

export const greetingOn = () => on;

export function loadGreeting(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY)
    .then((saved) => {
      if (saved !== 'off') return;
      on = false;
      listeners.forEach((l) => l());
    })
    .catch(() => undefined);
  return loaded;
}

export async function setGreeting(next: boolean): Promise<void> {
  await loadGreeting();
  on = next;
  listeners.forEach((l) => l());
  await AsyncStorage.setItem(KEY, next ? 'on' : 'off').catch(() => undefined);
}

export function subscribeGreeting(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
