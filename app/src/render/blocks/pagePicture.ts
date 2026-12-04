/**
 * Draws measured pages offscreen into one image (docs/design_her_view.md
 * §4.3.1), with the light of the displayed page. It shares nothing with the
 * canvas on screen.
 */
import { ClipOp, FilterMode, MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia';
import { Platform } from 'react-native';
import { frameInks } from '../../blocks/centreLight';
import { coverCells } from '../../blocks/hit';
import { LOOP_MS, makeSceneBuilder, rates, sceneTiles, schedule, tickAt, type Piece } from '../../blocks/playback';
import { makeShaderBuilder, skyAt, type ShaderScene } from '../../blocks/shaderBuffers';
import type { ShaderPack, StylePack } from '../../blocks/types';
import { flatWindowSky } from '../../blocks/windowLightSky';
import type { TextFrame } from './BlockCanvas';
import { makeImage } from './CanvasTiles';
import { lightingSnapshot } from './lightingSnapshot';
import type { Box } from './pageLayout';
import type { PlacedText } from './pictureText.types';
import { finishPicture } from './pictureText';
import { canLight, makePageTextures } from './shaderPicture';

export interface PictureMoment {
  pieces: readonly (Piece & { node?: string })[];
  texts: readonly TextFrame[];
  w: number;
  h: number;
  /** Milliseconds into the page's animation. */
  at: number;
  /** Where its cell begins in the picture, in pixels. */
  left: number;
  top: number;
}
export interface PictureRequest {
  moments: readonly PictureMoment[];
  /** The part of the page every cell shows, in blocks. */
  crop: Box;
  /** The size of a block in points, and in the picture's pixels. */
  B: number;
  px: number;
  w: number;
  h: number;
  pack: StylePack;
  shader: boolean;
  shaderPack: ShaderPack;
  hour: number;
  fontScale: number;
}

/** A JPEG data URL. */
export async function drawPicture(r: PictureRequest): Promise<string> {
  const { crop, B, px, pack, shaderPack, hour } = r;
  const lighting = r.shader && canLight;
  // On web the surface has a context of its own. On a phone it must not flush the live canvas's GPU context.
  const surface = (Platform.OS === 'web' ? Skia.Surface.MakeOffscreen(r.w, r.h) : null) ?? Skia.Surface.Make(r.w, r.h);
  if (!surface) throw new Error('The picture is too large to draw here');
  const texts: PlacedText[] = [];
  let image: SkImage | undefined;
  try {
    const canvas = surface.getCanvas();
    const shaderBuilder = lighting ? makeShaderBuilder(pack) : undefined;
    const flat = lighting ? undefined : makeSceneBuilder(pack);
    const sky = skyAt(shaderPack, hour);
    for (const m of r.moments) {
      const ticks = schedule(rates(m.pieces, pack));
      const at = m.at % LOOP_MS;
      const tick = ticks[tickAt(ticks.map(t => t.at), LOOP_MS, at)];
      const raster = (shaderBuilder ?? flat!).raster;
      const hits = m.pieces.map(p => ({ id: p.node ?? p.id, kind: 'art' as const, x: p.x, y: p.y, clip: p.clip, raster: raster(p, tick) }));
      const order = new Map(hits.map((p, i) => [p.id, i]));
      canvas.save();
      canvas.translate(m.left, m.top);
      canvas.clipRect(Skia.XYWHRect(0, 0, crop.w * px, crop.h * px), ClipOp.Intersect, false);
      canvas.translate(-crop.x * px, -crop.y * px);
      const lit: ShaderScene[] = [];
      if (shaderBuilder) {
        const scene = shaderBuilder.build(m.pieces, m.w, m.h, tick);
        const textures = makePageTextures();
        const inputs = textures.page(scene);
        try {
          const shot = lightingSnapshot(scene, inputs, shaderPack, hour, B, px, m.at);
          try {
            canvas.save();
            canvas.scale(px / B, px / B);
            canvas.drawPicture(shot.picture);
            canvas.restore();
            surface.flush();
            lit.push(shot.sampleScene);
          } finally {
            shot.dispose();
          }
        } finally {
          inputs.forEach(i => i.dispose());
          textures.keep(new Set());
        }
      } else {
        const scene = flat!.scene(m.pieces, m.w, m.h, tick, flatWindowSky(shaderPack, hour));
        for (const tile of sceneTiles(scene)) {
          const img = makeImage(tile);
          if (!img) continue;
          canvas.drawImageRectOptions(img, Skia.XYWHRect(0, 0, tile.w, tile.h),
            Skia.XYWHRect(tile.tx * px, tile.ty * px, tile.w * px, tile.h * px), FilterMode.Nearest, MipmapMode.None, null);
          img.dispose();
        }
        surface.flush();
      }
      canvas.restore();
      for (const t of m.texts) {
        const colour = pack.text[t.colour] ?? pack.text[pack.page.text];
        const inks = frameInks(colour, t.outline, t.lit, t.x + t.w / 2, t.y + t.h / 2, lit, shaderPack, sky);
        const covered = coverCells({ ...t, photo: !!t.photo, colour, order: order.get(t.node) ?? -1 }, hits, m.w, m.h);
        const bounds = intersect(crop, t.clip ? intersect(t, t.clip) : t);
        if (bounds.w <= 0 || bounds.h <= 0) continue;
        const place = (b: Box): Box => ({ x: m.left + (b.x - crop.x) * px, y: m.top + (b.y - crop.y) * px, w: b.w * px, h: b.h * px });
        const scale = px / B;
        texts.push({
          text: t.text, box: place(t), clip: place(bounds), photo: !!t.photo,
          covered: covered.map(i => place({ x: i % m.w, y: Math.floor(i / m.w), w: 1, h: 1 })),
          colour: inks.fill[0] ?? colour, outline: t.outline ? inks.outline[0] : undefined, scale,
          size: (t.size ?? 16) * r.fontScale * scale, family: t.family, weight: String(t.weight ?? 'normal'),
          align: t.align === 'left' || t.align === 'right' ? t.align : 'center', maxLines: t.maxLines,
        });
      }
    }
    surface.flush();
    image = surface.makeImageSnapshot();
    return await finishPicture(image, texts, r.w, r.h);
  } finally {
    image?.dispose();
    surface.dispose();
  }
}

const intersect = (a: Box, b: Box): Box => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
};
