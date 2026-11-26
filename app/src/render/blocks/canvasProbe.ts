import { AlphaType, ColorType, type CanvasRef } from '@shopify/react-native-skia';
import { createContext, type RefObject } from 'react';

/** The development fixture observes this particular canvas. The application handle only plays effects. */
export const CanvasProbeContext = createContext<{
  canvas: RefObject<CanvasRef | null>;
  onCell: (x: number, y: number, started: number) => void;
} | null>(null);

export async function readProbePixels(
  canvas: CanvasRef | null,
  width: number,
  height: number,
  at?: { x: number; y: number },
) {
  const image = await canvas?.makeImageSnapshotAsync();
  if (!image) return null;
  try {
    const w = image.width(),
      h = image.height(),
      rw = at ? 1 : w,
      rh = at ? 1 : h;
    const bytes = image.readPixels(
      at ? Math.floor((at.x * w) / width) : 0,
      at ? Math.floor((at.y * h) / height) : 0,
      { width: rw, height: rh, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul },
    );
    return bytes ? { w: rw, h: rh, bytes } : null;
  } finally {
    image.dispose();
  }
}
