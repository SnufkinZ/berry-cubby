import { AlphaType, ColorType, Skia, type SkPicture } from '@shopify/react-native-skia';
import { centreLighting, frameInks } from '../../blocks/centreLight.ts';
import { coverCells } from '../../blocks/hit.ts';
import type { Piece, Tick } from '../../blocks/playback';
import { contrastFindings, worstFrameContrast, type ContentSource, type Exposure } from '../../blocks/shaderContrast.ts';
import { makeShaderBuilder, skyAt } from '../../blocks/shaderBuffers.ts';
import type { ShaderPack, StylePack } from '../../blocks/types';
import type { TextFrame } from './BlockCanvas';
import { animatedLighting, makePageTextures, prepareLighting } from './shaderPicture.ts';

const rest: Tick = { at: 0, phase: 0, frames: {}, ripple: 0 };

export interface ContrastPage {
  pieces: Piece[];
  texts: TextFrame[];
  w: number;
  h: number;
}

function backgroundsOf(
  t: TextFrame, picture: SkPicture, B: number, pageWidth: number, pageHeight: number, hidden: Set<number>,
) {
  const left = Math.max(0, t.x, t.clip?.x ?? t.x);
  const top = Math.max(0, t.y, t.clip?.y ?? t.y);
  const right = Math.min(pageWidth, t.x + t.w, t.clip ? t.clip.x + t.clip.w : pageWidth);
  const bottom = Math.min(pageHeight, t.y + t.h, t.clip ? t.clip.y + t.clip.h : pageHeight);
  const width = (right - left) * B;
  const height = (bottom - top) * B;
  if (width <= 0 || height <= 0) return [];
  const surface = Skia.Surface.MakeOffscreen(width, height);
  if (!surface) throw Error('Could not allocate the shader contrast surface');
  try {
    const canvas = surface.getCanvas();
    canvas.translate(-left * B, -top * B);
    canvas.drawPicture(picture);
    surface.flush();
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
          const cell = (top + Math.floor(py / B)) * pageWidth + left + Math.floor(px / B);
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

/** Audit a measured page offscreen. Use the same material buffers, lighting passes and
 * centre tint as the displayed page. No readback or keyframe sweep runs during drawing. */
export function checkShaderContrast(
  page: ContrastPage,
  style: StylePack,
  pack: ShaderPack,
  source: ContentSource,
  pixelsPerBlock: number,
  fontScale = 1,
  step = rest,
) {
  const builder = makeShaderBuilder(style);
  const scene = builder.build(page.pieces, page.w, page.h, step);
  const hits = page.pieces.map(p => ({ ...p, kind: 'art' as const, raster: builder.raster(p, step) }));
  const frames = page.texts.filter(t => !t.photo && t.w && t.h).map(t => {
    const colour = style.text[t.colour] ?? style.text[style.page.text];
    const order = hits.findIndex(p => p.id === t.node);
    const hidden = new Set(coverCells({ ...t, photo: false, colour, order }, hits, page.w, page.h));
    return { t, colour, hidden, samples: [] as Exposure[] };
  });
  const textures = makePageTextures();
  const inputs = textures.page(scene);
  const B = pixelsPerBlock;
  try {
    for (const { hour } of pack.sky) {
      const sky = skyAt(pack, hour);
      const lighting = prepareLighting(scene, inputs, pack, hour, B, B, undefined, false);
      const picture = animatedLighting(lighting, 0, null);
      try {
        for (const { t, colour, hidden, samples } of frames) {
          const x = t.x + t.w / 2;
          const y = t.y + t.h / 2;
          const incident = centreLighting(scene, pack, sky, x, y);
          const light = 0.2126 * incident[0] + 0.7152 * incident[1] + 0.0722 * incident[2];
          const inks = frameInks(colour, t.outline, t.lit, x, y, [scene], pack, sky);
          const backgrounds = backgroundsOf(t, picture, B, page.w, page.h, hidden);
          const edges = t.glow ? [...inks.outline, t.glow] : inks.outline;
          samples.push({ hour, light, ratio: worstFrameContrast(backgrounds, [...inks.fill, ...edges]) });
        }
      } finally {
        if (picture !== lighting.resting) picture.dispose();
        lighting.resting?.dispose();
      }
    }
  } finally {
    inputs.forEach(input => input.dispose());
    textures.keep(new Set());
  }
  return frames.flatMap(({ t, samples }) => {
    const bold = t.weight === 'bold' || Number(t.weight) >= 700;
    const large = (t.size ?? 16) * fontScale >= (bold ? 18.67 : 24);
    return contrastFindings(t.node, large, source, samples).map(f => ({ ...f, colour: t.colour }));
  });
}
