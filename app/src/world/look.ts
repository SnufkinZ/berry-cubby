/** How her home moves, as the user likes it (docs/ui/design_world_engine.md §4.2, §4.4): kept on the device. */
import { useSyncExternalStore } from 'react';

import AsyncStorage from '../profile/storage';

/** How far near and far come apart while the camera moves, as a part of the way. */
export const DEPTHS = { none: 0, slight: 0.04, medium: 0.08, strong: 0.14 } as const;
export type DepthName = keyof typeof DEPTHS;
export interface HomeLook {
  depth: DepthName;
  /** The drop of water stands out of the bar; otherwise it lies in it. */
  raised: boolean;
}

const KEY = 'berrycubby.home.look';
let look: HomeLook = { depth: 'medium', raised: true };
const listeners = new Set<() => void>();
const set = (next: HomeLook) => {
  look = next;
  listeners.forEach((l) => l());
};

let loaded: Promise<void> | null = null;
export function loadHomeLook(): Promise<void> {
  loaded ??= AsyncStorage.getItem(KEY).then((text) => {
    const kept = (text ? JSON.parse(text) : null) as Partial<HomeLook> | null;
    set({
      depth: kept?.depth !== undefined && Object.hasOwn(DEPTHS, kept.depth) ? kept.depth : look.depth,
      raised: typeof kept?.raised === 'boolean' ? kept.raised : look.raised,
    });
  }).catch(() => undefined);
  return loaded;
}
export function changeHomeLook(change: Partial<HomeLook>) {
  set({ ...look, ...change });
  AsyncStorage.setItem(KEY, JSON.stringify(look)).catch(() => undefined);
}
const read = () => look;
export const useHomeLook = (): HomeLook => useSyncExternalStore((l) => {
  listeners.add(l);
  return () => void listeners.delete(l);
}, read, read);
