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

/** The stack entry whose page has her on it: there is one of her, so her figure does not peek in there as well. */
export const herOnPage = told<string | null>(null);
