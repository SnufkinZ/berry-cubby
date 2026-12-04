/** Paints a picture's texts with the browser's own fonts: CanvasKit has no fonts for most scripts. */
import { AlphaType, ColorType, type SkImage } from '@shopify/react-native-skia';
import { JPEG_QUALITY, PHOTO_GREY, type PlacedText } from './pictureText.types';

const SYSTEM = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

function wrap(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const words = new Intl.Segmenter(undefined, { granularity: 'word' });
  const letters = new Intl.Segmenter();
  const lines: string[] = [];
  const fits = (s: string) => g.measureText(s.trimEnd()).width <= width + 1;
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const { segment } of words.segment(paragraph)) {
      if (fits(line + segment)) { line += segment; continue; }
      if (line) lines.push(line.trimEnd());
      line = segment.trimStart();
      if (fits(line)) continue;
      const long = line;
      line = '';
      for (const { segment: letter } of letters.segment(long)) {
        if (line && !fits(line + letter)) { lines.push(line); line = ''; }
        line += letter;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export async function finishPicture(image: SkImage, texts: readonly PlacedText[], w: number, h: number): Promise<string> {
  const bytes = image.readPixels(0, 0, { width: w, height: h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
  if (!bytes) throw new Error('Could not read the picture');
  const drawn = document.createElement('canvas');
  drawn.width = w;
  drawn.height = h;
  drawn.getContext('2d')!.putImageData(new ImageData(Uint8ClampedArray.from(bytes as Uint8Array), w, h), 0, 0);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const g = out.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(drawn, 0, 0);
  for (const t of texts) {
    g.save();
    g.beginPath();
    g.rect(t.clip.x, t.clip.y, t.clip.w, t.clip.h);
    g.clip();
    if (t.photo) {
      g.fillStyle = PHOTO_GREY;
      g.fillRect(t.box.x, t.box.y, t.box.w, t.box.h);
    } else {
      g.font = `${t.weight} ${t.size}px ${t.family ? `"${t.family}", ` : ''}${SYSTEM}`;
      g.textAlign = t.align;
      g.textBaseline = 'alphabetic';
      let lines = wrap(g, t.text, t.box.w);
      if (t.maxLines && lines.length > t.maxLines) {
        lines = lines.slice(0, t.maxLines);
        lines[t.maxLines - 1] += '…';
      }
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = g.measureText('x');
      const line = up + down;
      const x = t.align === 'left' ? t.box.x : t.align === 'right' ? t.box.x + t.box.w : t.box.x + t.box.w / 2;
      let y = t.box.y + (t.box.h - line * lines.length) / 2 + up;
      for (const l of lines) {
        if (t.outline) {
          g.strokeStyle = t.outline;
          g.lineWidth = 2 * t.scale;
          g.lineJoin = 'round';
          g.strokeText(l, x, y);
        }
        g.fillStyle = t.colour;
        g.fillText(l, x, y);
        y += line;
      }
    }
    for (const c of t.covered) g.drawImage(drawn, c.x, c.y, c.w, c.h, c.x, c.y, c.w, c.h);
    g.restore();
  }
  return out.toDataURL('image/jpeg', JPEG_QUALITY / 100);
}
