/**
 * Whether a place can be come upon (docs/ui/design_world_engine.md §5.1.1). While what it shows may
 * be outdated nobody sees it, and nobody touches it either: its picture, its text and its controls
 * all go by this one value. Worklets.
 */
import type { SharedValue } from 'react-native-reanimated';

/** `hide`: 0 it is right, 1 it goes as soon as it is out of view, 2 it is hidden. `turn`: which doubt it was. */
export interface Doubt { hide: 0 | 1 | 2; turn: number }
export const SURE: Doubt = { hide: 0, turn: 0 };

/** What of a place decides whether it is there to be seen and touched. */
export interface Veil { doubt: SharedValue<Doubt>; /** 1 once it has a picture at all. */ whole: SharedValue<number> }

export function hiddenBy(veil: Veil | undefined): boolean {
  'worklet';
  return !!veil && (veil.doubt.get().hide === 2 || !veil.whole.get());
}
/** What it shows may be outdated. In view it stays: what the user looks at changes before their eyes. */
export function beginDoubt(doubt: SharedValue<Doubt>, inView: boolean, turn: number) {
  'worklet';
  const { hide } = doubt.get();
  doubt.set({ hide: inView ? (hide || 1) : 2, turn });
}
/** Nobody sees it, and it is known to be right: it can be come upon at once. */
export function trust(doubt: SharedValue<Doubt>) {
  'worklet';
  doubt.set({ hide: 0, turn: doubt.get().turn });
}
/** That doubt is over. The picture of a canvas is on the screen a frame after it was drawn, so it is uncovered a little later. */
export function endDoubt(doubt: SharedValue<Doubt>, turn: number) {
  'worklet';
  if (!doubt.get().hide) return;
  doubt.set({ ...doubt.get(), turn });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    // Another has begun since.
    if (doubt.get().turn === turn) doubt.set({ hide: 0, turn });
  }));
}
