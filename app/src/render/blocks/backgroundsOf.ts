import { AlphaType, ColorType, Skia, type SkPicture } from '@shopify/react-native-skia';
import type { TextFrame } from './BlockCanvas';

export function backgroundsOf(
  t: Pick<TextFrame, 'x' | 'y' | 'w' | 'h' | 'clip'>, picture: SkPicture, B: number, pageWidth: number, pageHeight: number, hidden: Set<number>, scale = 1,
  backing: 'gpu' | 'raster' = 'gpu',
) {
  const left = Math.max(0, t.x, t.clip?.x ?? t.x);
  const top = Math.max(0, t.y, t.clip?.y ?? t.y);
  const right = Math.min(pageWidth, t.x + t.w, t.clip ? t.clip.x + t.clip.w : pageWidth);
  const bottom = Math.min(pageHeight, t.y + t.h, t.clip ? t.clip.y + t.clip.h : pageHeight);
  const pixels = Math.round(B * scale);
  const width = (right - left) * pixels;
  const height = (bottom - top) * pixels;
  if (width <= 0 || height <= 0) return [];
  // Runtime sampling on the JS thread must not flush the live canvas's GPU context.
  const surface = backing === 'raster' ? Skia.Surface.Make(width, height) : Skia.Surface.MakeOffscreen(width, height);
  if (!surface) throw Error('Could not allocate the shader contrast surface');
  try {
    const canvas = surface.getCanvas();
    canvas.scale(scale, scale);
    canvas.translate(-left * B, -top * B);
    canvas.drawPicture(picture);
    if (backing === 'gpu') surface.flush();
    const image = surface.makeImageSnapshot();
    try {
      const bytes = image.readPixels(0, 0, {
        width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul,
      });
      if (!bytes) throw Error('Could not read the shader contrast surface');
      const backgrounds = new Set<string>();
      for (let py = 0; py < height; py++) {
        for (let px = 0; px < width; px++) {
          const i = 4 * (py * width + px);
          const cell = (top + Math.floor(py / pixels)) * pageWidth + left + Math.floor(px / pixels);
          if (!bytes[i + 3] || hidden.has(cell)) continue;
          const rgb = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
          backgrounds.add('#' + rgb.toString(16).padStart(6, '0'));
        }
      }
      return backgrounds;
    } finally {
      image.dispose();
    }
  } finally {
    surface.dispose();
  }
}
