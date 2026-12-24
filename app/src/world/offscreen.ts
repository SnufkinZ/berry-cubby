/** A surface to fill an image on. Each thread of the phone has one graphics context for all of its surfaces. */
import { Skia, type SkImage, type SkSurface } from '@shopify/react-native-skia';

/** An image can be filled over several frames, while others are drawn. */
export const STRIPS = true;
export interface Offscreen { surface: SkSurface; image(): SkImage; /** The surface is not needed any more; its images stay. */ done(): void }

export function offscreen(w: number, h: number): Offscreen | null {
  'worklet';
  const surface = Skia.Surface.MakeOffscreen(w, h);
  return surface && { surface, image: () => surface.makeImageSnapshot(), done: () => surface.dispose() };
}
