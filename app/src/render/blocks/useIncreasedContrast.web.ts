import { useSyncExternalStore } from 'react';

const queries = ['(prefers-contrast: more)', '(forced-colors: active)'];
function media() {
  return typeof window !== 'undefined' && window.matchMedia
    ? queries.map(query => window.matchMedia(query)) : [];
}
function subscribe(notify: () => void) {
  const lists = media();
  lists.forEach(list => list.addListener(notify));
  return () => lists.forEach(list => list.removeListener(notify));
}
const snapshot = () => media().some(list => list.matches);

export function useIncreasedContrast() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
