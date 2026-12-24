/** A surface to draw an image on. Each thread of the phone has one graphics context for all of its surfaces. */
import { Skia, type SkImage, type SkSurface } from '@shopify/react-native-skia';

/** An image can be made over several frames, while others are drawn. */
export const STRIPS = true;
export interface Offscreen {
  surface: SkSurface;
  /** What is on it, for the thread it was made on. */
  image(): SkImage;
  /** The rows from `y` on, for any thread. */
  rows(y: number, h: number): SkImage | null;
  /** The surface is not needed any more; its images stay. */
  done(): void;
}

export function offscreen(w: number, h: number): Offscreen | null {
  'worklet';
  const surface = Skia.Surface.MakeOffscreen(w, h);
  return surface && {
    surface, image: () => surface.makeImageSnapshot(), done: () => surface.dispose(),
    rows: (y, rows) => {
      const there = surface.makeImageSnapshot(Skia.XYWHRect(0, y, w, rows)), out = there.makeNonTextureImage();
      there.dispose();
      return out;
    },
  };
}
