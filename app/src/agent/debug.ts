/**
 * Whether debug mode is on (design_agent §4.9). The code keeps it out of the
 * way of ordinary users; it is in the source and protects nothing.
 */
import AsyncStorage from '../profile/storage';

const KEY = 'berrycubby.debug';
const CODE = '1221';
const listeners = new Set<() => void>();
let on = false;
let loaded: Promise<void> | null = null;

function set(next: boolean) {
  on = next;
  listeners.forEach((l) => l());
}

export const debugOn = () => on;

export function loadDebug(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY).then((saved) => { if (saved === 'on') set(true); }).catch(() => undefined);
  return loaded;
}

/** False when the code is wrong. It stays on until it is turned off. */
export async function turnOnDebug(code: string): Promise<boolean> {
  if (code.trim() !== CODE) return false;
  await loadDebug();
  set(true);
  await AsyncStorage.setItem(KEY, 'on').catch(() => undefined);
  return true;
}

export async function turnOffDebug(): Promise<void> {
  await loadDebug();
  set(false);
  await AsyncStorage.removeItem(KEY).catch(() => undefined);
}

export const subscribeDebug = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
