/**
 * Which Android view the rooms are drawn on, for the canvas comparison
 * (docs/in_process/plan_feel.md §0). A trial lasts until the app restarts.
 */
import { useSyncExternalStore } from 'react';

export type Surface = 'SurfaceView' | 'TextureView';

let surface: Surface = 'SurfaceView';
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const getRoomSurface = () => surface;

export function setRoomSurface(next: Surface) {
  surface = next;
  listeners.forEach((l) => l());
}

export const useRoomSurface = () => useSyncExternalStore(subscribe, getRoomSurface, getRoomSurface);
