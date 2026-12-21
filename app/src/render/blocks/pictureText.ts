/** Paints a picture's texts with the phone's fonts. */
import { ClipOp, FilterMode, ImageFormat, MipmapMode, PaintStyle, Skia, StrokeJoin, TextAlign, type SkImage } from '@shopify/react-native-skia';
import { JPEG_QUALITY, PHOTO_GREY, type PlacedText } from './pictureText.types';

const ALIGN = { left: TextAlign.Left, center: TextAlign.Center, right: TextAlign.Right };

export async function finishPicture(image: SkImage, texts: readonly PlacedText[], w: number, h: number): Promise<string> {
  const surface = Skia.Surface.Make(w, h);
  if (!surface) throw new Error('The picture is too large to draw here');
  let done: SkImage | undefined;
  try {
    const canvas = surface.getCanvas();
    canvas.drawColor(Skia.Color('#fff'));
    canvas.drawImage(image, 0, 0);
    for (const t of texts) {
      canvas.save();
      canvas.clipRect(Skia.XYWHRect(t.clip.x, t.clip.y, t.clip.w, t.clip.h), ClipOp.Intersect, false);
      const paint = Skia.Paint();
      paint.setColor(Skia.Color(t.photo ? PHOTO_GREY : t.colour));
      if (t.photo) canvas.drawRect(Skia.XYWHRect(t.box.x, t.box.y, t.box.w, t.box.h), paint);
      else {
        const bold = t.weight === 'bold' ? 700 : Number(t.weight) || 400;
        const edge = Skia.Paint();
        edge.setStyle(PaintStyle.Stroke);
        edge.setStrokeWidth(2 * t.scale);
        edge.setStrokeJoin(StrokeJoin.Round);
        edge.setColor(Skia.Color(t.outline ?? t.colour));
        for (const ink of t.outline ? [edge, paint] : [paint]) {
          const builder = Skia.ParagraphBuilder.Make({ textAlign: ALIGN[t.align], ...(t.maxLines && { maxLines: t.maxLines, ellipsis: '…' }) });
          builder.pushStyle({ fontSize: t.size, fontStyle: { weight: bold }, ...(t.family && { fontFamilies: [t.family] }) }, ink);
          builder.addText(t.text);
          const paragraph = builder.build();
          paragraph.layout(t.box.w);
          paragraph.paint(canvas, t.box.x, t.box.y + (t.box.h - paragraph.getHeight()) / 2);
          paragraph.dispose();
          // The phone's builder has no dispose(), whatever its type says; it goes with the garbage.
        }
        edge.dispose();
      }
      paint.dispose();
      for (const c of t.covered) {
        const r = Skia.XYWHRect(c.x, c.y, c.w, c.h);
        canvas.drawImageRectOptions(image, r, r, FilterMode.Nearest, MipmapMode.None, null);
      }
      canvas.restore();
    }
    surface.flush();
    done = surface.makeImageSnapshot();
    return `data:image/jpeg;base64,${done.encodeToBase64(ImageFormat.JPEG, JPEG_QUALITY)}`;
  } finally {
    done?.dispose();
    surface.dispose();
  }
}
