/**
 * Debug mode (design_agent §4.9): shows what she remembers. The code keeps
 * it out of the way of ordinary users; it is in the source and protects
 * nothing.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';

import AsyncStorage from '../profile/storage';
import { isMemoryAct, useMessages, type Conversation, type Message } from './conversation';

const KEY = 'berrycubby.debug';
const CODE = '1221';
const listeners = new Set<() => void>();
let on = false;
let loaded: Promise<void> | null = null;

function set(next: boolean) {
  on = next;
  listeners.forEach((l) => l());
}

function load(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY).then((saved) => { if (saved === 'on') set(true); }).catch(() => undefined);
  return loaded;
}

/** False when the code is wrong. It stays on until it is turned off. */
export async function turnOnDebug(code: string): Promise<boolean> {
  if (code.trim() !== CODE) return false;
  await load();
  set(true);
  await AsyncStorage.setItem(KEY, 'on').catch(() => undefined);
  return true;
}

export async function turnOffDebug(): Promise<void> {
  await load();
  set(false);
  await AsyncStorage.removeItem(KEY).catch(() => undefined);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useDebugMode(): boolean {
  useEffect(() => void load(), []);
  return useSyncExternalStore(subscribe, () => on, () => on);
}

/** What the chat shows: her memory acts only in debug mode. */
export function useShownMessages(c: Pick<Conversation, 'messages' | 'subscribe'>): Message[] {
  const messages = useMessages(c);
  const debug = useDebugMode();
  return useMemo(() => (debug ? messages : messages.filter((m) => !isMemoryAct(m))), [messages, debug]);
}
