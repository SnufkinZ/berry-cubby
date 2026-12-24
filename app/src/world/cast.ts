/**
 * Drawing the images of the places (docs/ui/design_world_engine.md §5.2) on the JS thread, which has
 * a graphics context of its own. The finger's thread gets them drawn: strips of plain pixels, which
 * it only puts together. So what is slow about a picture, its light, never holds up a finger.
 */
import { AlphaType, ClipOp, ColorType, FilterMode, MipmapMode, Skia, type SkCanvas, type SkImage, type SkPicture } from '@shopify/react-native-skia';

import { offscreen, STRIPS, type Offscreen } from './offscreen';
import { breathe, type Rect } from './painter';
import { lump } from './products';

/** Blocks a strip has at most: 16 rows of a phone's screen. */
const STRIP = 2100;

/** A part of a page as strips of pixels, from the top. */
export interface Cast { at: Rect; px: number; strips: { y: number; rows: number; image: SkImage }[] }
type Stopped = () => boolean;

const rowsOf = (at: Rect) => (STRIPS ? Math.max(1, Math.min(at.h, Math.floor(STRIP / at.w))) : at.h);
function strip(target: Offscreen, picture: SkPicture, at: Rect, y: number, rows: number, top: number, B: number, px: number) {
  const canvas = target.surface.getCanvas();
  canvas.save();
  canvas.translate(0, -top * px);
  canvas.clipRect(Skia.XYWHRect(0, y * px, at.w * px, rows * px), ClipOp.Intersect, false);
  canvas.clear(Skia.Color('transparent'));
  canvas.scale(px / B, px / B);
  canvas.translate(-at.x * B, -at.y * B);
  canvas.drawPicture(picture);
  canvas.restore();
  target.surface.flush();
}
const letGo = (cast: Cast) => cast.strips.forEach((s) => s.image.dispose());

/** A part of a picture, with a pause after each strip. Null when there is no memory for it, or nobody wants it any more. */
export async function castOf(picture: SkPicture, at: Rect, B: number, px: number, stopped: Stopped): Promise<Cast | null> {
  const each = rowsOf(at), out: Cast = { at, px, strips: [] };
  const target = offscreen(at.w * px, each * px);
  if (!target) return null;
  try {
    for (let y = 0; y < at.h; y += each) {
      const rows = Math.min(each, at.h - y);
      const image = lump('cast', () => {
        strip(target, picture, at, y, rows, y, B, px);
        return target.rows(0, rows * px);
      });
      if (!image) {
        letGo(out);
        return null;
      }
      out.strips.push({ y, rows, image });
      await breathe();
      if (stopped()) {
        letGo(out);
        return null;
      }
    }
    return out;
  } finally {
    target.done();
  }
}

/** The same as one image, for this thread to draw with. */
export async function snap(picture: SkPicture, at: Rect, B: number, px: number, stopped: Stopped): Promise<SkImage | null> {
  const each = rowsOf(at), target = offscreen(at.w * px, at.h * px);
  if (!target) return null;
  try {
    for (let y = 0; y < at.h; y += each) {
      lump('cast', () => strip(target, picture, at, y, Math.min(each, at.h - y), 0, B, px));
      // The one surface of a browser is anybody's after a pause.
      if (!STRIPS) break;
      await breathe();
      if (stopped()) return null;
    }
    return target.image();
  } finally {
    target.done();
  }
}

/** What `draw` puts on a canvas for this part of the page, in one go. */
export function drawn(at: Rect, px: number, draw: (canvas: SkCanvas) => boolean | void): { image: () => SkImage; cast: () => Cast | null; done: () => void } | null {
  const target = offscreen(at.w * px, at.h * px);
  if (!target) return null;
  if (lump('cast', () => { const ok = draw(target.surface.getCanvas()); target.surface.flush(); return ok; }) === false) {
    target.done();
    return null;
  }
  return {
    image: target.image, done: target.done,
    cast: () => {
      const each = rowsOf(at), out: Cast = { at, px, strips: [] };
      for (let y = 0; y < at.h; y += each) {
        const rows = Math.min(each, at.h - y), image = lump('cast', () => target.rows(y * px, rows * px));
        if (!image) {
          letGo(out);
          return null;
        }
        out.strips.push({ y, rows, image });
      }
      return out;
    },
  };
}

/** Blocks a sample of the wall's colour stands for. */
const SAMPLE = 4;
/** Colours this close to the commonest are the same wall: its other planks and its seams. */
const NEAR = 36;
/** The colour most of a place has: its wall's, or whatever stands for one there. */
export function mainColour({ at, px, strips }: Cast): string | null {
  const w = Math.ceil(at.w / SAMPLE), h = Math.ceil(at.h / SAMPLE), surface = Skia.Surface.Make(w, h);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  canvas.scale(1 / (SAMPLE * px), 1 / (SAMPLE * px));
  for (const { y, image } of strips) canvas.drawImageOptions(image, 0, y * px, FilterMode.Nearest, MipmapMode.None);
  surface.flush();
  const image = surface.makeImageSnapshot(), bytes = image.readPixels(0, 0, { width: w, height: h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
  image.dispose();
  surface.dispose();
  if (!bytes) return null;
  // The commonest of coarse colours, and then the middle of what is near it.
  const seen = new Map<number, [count: number, r: number, g: number, b: number]>();
  for (let i = 0; i < bytes.length; i += 4) {
    const [r, g, b] = [bytes[i], bytes[i + 1], bytes[i + 2]], key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const s = seen.get(key);
    if (s) { s[0]++; s[1] += r; s[2] += g; s[3] += b; } else seen.set(key, [1, r, g, b]);
  }
  if (!seen.size) return null;
  const [count, ...sum] = [...seen.values()].reduce((a, b) => (b[0] > a[0] ? b : a)), main = sum.map((v) => v / count), near = [0, 0, 0, 0];
  for (let i = 0; i < bytes.length; i += 4) {
    if (main.some((v, c) => Math.abs(v - bytes[i + c]) > NEAR)) continue;
    near[3]++;
    for (let c = 0; c < 3; c++) near[c] += bytes[i + c];
  }
  return '#' + near.slice(0, 3).map((v) => Math.round(v / near[3]).toString(16).padStart(2, '0')).join('');
}
