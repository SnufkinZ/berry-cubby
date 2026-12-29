/** A part of a page as strips of pixels, from the top: drawn on one thread, put together on the other. */
import type { SkImage } from '@shopify/react-native-skia';

import type { Rect } from './painter';

/** `id`: which one it is, on either thread. */
export interface Cast { id: number; at: Rect; px: number; strips: { y: number; rows: number; image: SkImage }[] }
let nextId = 1;
export const newCast = (at: Rect, px: number): Cast => ({ id: nextId++, at, px, strips: [] });

/** Its strips are not needed any more. They go at once: a screen of them is ten megabytes, and the garbage collector does not hurry. */
export function dropCast(cast: Cast) {
  'worklet';
  for (const { image } of cast.strips) image.dispose();
}
