/** A value one part of a page tells another, without going through what lies between them. */
import { useSyncExternalStore } from 'react';

export interface Told<T> { get: () => T; set: (next: T) => void; subscribe: (l: () => void) => () => void }
export function told<T>(first: T): Told<T> {
  let value = first;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (JSON.stringify(next) === JSON.stringify(value)) return;
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}
export const useTold = <T,>(of: Told<T>): T => useSyncExternalStore(of.subscribe, of.get, of.get);

/** The stack entry whose page is a live one, which cannot draw her: her figure stands over it (her.tsx). Any other page draws her itself. */
export const herOver = told<string | null>(null);
/** A page is being made that a tap has asked for. */
export const pageComing = told(false);
/** Lets the sheet on top go down before its page leaves the stack; null while there is none. */
export const sheet: { close: (() => void) | null } = { close: null };
