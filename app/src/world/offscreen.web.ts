/**
 * One surface for everything: in a browser every surface opens a graphics
 * context of its own, and a page has only a few before the oldest canvas goes
 * blank. An image of one is unknown to the others, so it is copied out.
 */
import { Skia, type SkImage, type SkSurface } from '@shopify/react-native-skia';

/** The one surface is used by everyone in turn, so each image is made in one go. */
export const STRIPS = false;
export interface Offscreen { surface: SkSurface; image(): SkImage; rows(y: number, h: number): SkImage | null; done(): void }

/** Every larger one would be a context more, and the old one is only given back some time later: large enough at once. */
const LEAST = { w: 1440, h: 3200 };
let kept: { surface: SkSurface; w: number; h: number } | undefined;

export function offscreen(w: number, h: number): Offscreen | null {
  if (!kept || kept.w < w || kept.h < h) {
    kept?.surface.dispose();
    const size = { w: Math.max(w, kept?.w ?? LEAST.w), h: Math.max(h, kept?.h ?? LEAST.h) };
    const surface = Skia.Surface.MakeOffscreen(size.w, size.h);
    kept = surface ? { surface, ...size } : undefined;
  }
  if (!kept) return null;
  const { surface } = kept, canvas = surface.getCanvas();
  // Everything is drawn above the first save, so this leaves it as it was made.
  canvas.restoreToCount(1);
  canvas.clear(Skia.Color('transparent'));
  canvas.save();
  const rows = (y: number, rows: number) => surface.makeImageSnapshot(Skia.XYWHRect(0, y, w, rows)).makeNonTextureImage()!;
  return { surface, rows, image: () => rows(0, h), done: () => undefined };
}
