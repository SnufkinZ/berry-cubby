import { AlphaType, ColorType, Skia, type SkPicture, type SkSurface } from '@shopify/react-native-skia';

import { centreLighting, frameInks } from '../../blocks/centreLight.ts';
import { coverCells } from '../../blocks/hit.ts';
import type { Piece, Tick } from '../../blocks/playback';
import { contrastFindings, worstFrameContrast, type ContentSource, type Exposure } from '../../blocks/shaderContrast.ts';
import { makeShaderBuilder, skyAt } from '../../blocks/shaderBuffers.ts';
import type { ShaderPack, StylePack } from '../../blocks/types';
import type { TextFrame } from './BlockCanvas';
import { lightingSnapshot } from './lightingSnapshot.ts';
import { makePageTextures } from './shaderPicture.ts';

const rest: Tick = { at: 0, phase: 0, frames: {}, ripple: 0 };

export interface ContrastPage {
  pieces: Piece[];
  texts: TextFrame[];
  w: number;
  h: number;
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
  const snapshots = new Map<number, { picture: SkPicture; dispose(): void }>();
  try {
    // First the light each frame gets at every keyframe; the light alone is cheap.
    const lit = frames.map(() => [] as { hour: number; light: number; inks: string[] }[]);
    for (const hour of new Set([...pack.sky, ...pack.exterior].map(key => key.hour))) {
      const sky = skyAt(pack, hour);
      const snapshot = lightingSnapshot(scene, inputs, pack, hour, B, B);
      snapshots.set(hour, snapshot);
      frames.forEach(({ t, colour }, i) => {
        const x = t.x + t.w / 2;
        const y = t.y + t.h / 2;
        const incident = centreLighting(snapshot.sampleScene, pack, sky, x, y);
        const inks = frameInks(colour, t.outline, t.lit, x, y, [snapshot.sampleScene], pack, sky);
        lit[i].push({ hour, light: 0.2126 * incident[0] + 0.7152 * incident[1] + 0.0722 * incident[2],
          inks: [...inks.fill, ...inks.outline, ...(t.glow ? [t.glow] : [])] });
      });
    }
    // Only the brightest and darkest light are judged (contrastFindings), so only
    // those keyframes are drawn: each once, for the whole page, then read once.
    const wanted = lit.map(ls => {
      const lights = ls.map(l => l.light);
      const extremes = [Math.max(...lights), Math.min(...lights)];
      return ls.filter(l => extremes.includes(l.light));
    });
    for (const hour of new Set(wanted.flat().map(l => l.hour))) {
      const pixels = readPage(snapshots.get(hour)!.picture, page.w * B, page.h * B);
      wanted.forEach((ls, i) => {
        for (const l of ls.filter(l => l.hour === hour))
          frames[i].samples.push({ hour, light: l.light, ratio: worstFrameContrast(backgroundsIn(pixels, frames[i].t, B, page.w, page.h, frames[i].hidden), l.inks) });
      });
    }
  } finally {
    snapshots.forEach(snapshot => snapshot.dispose());
    inputs.forEach(input => input.dispose());
    textures.keep(new Set());
  }
  return frames.flatMap(({ t, samples }) => {
    const bold = t.weight === 'bold' || Number(t.weight) >= 700;
    const large = (t.size ?? 16) * fontScale >= (bold ? 18.67 : 24);
    return contrastFindings(t.node, large, source, samples).map(f => ({ ...f, colour: t.colour }));
  });
}

/**
 * One offscreen surface, kept for the checks: on the web every new GPU surface
 * opens a WebGL context, and a page has only a few before the oldest is lost.
 */
let kept: { surface: SkSurface; w: number; h: number } | undefined;

/** The page's lit pixels, unpremultiplied RGBA, drawn and read once. */
function readPage(picture: SkPicture, w: number, h: number): { bytes: Uint8Array; w: number; h: number } {
  if (!kept || kept.w < w || kept.h < h) {
    kept?.surface.dispose();
    const surface = Skia.Surface.MakeOffscreen(Math.max(w, kept?.w ?? 0), Math.max(h, kept?.h ?? 0));
    if (!surface) throw Error('Could not allocate the shader contrast surface');
    kept = { surface, w: Math.max(w, kept?.w ?? 0), h: Math.max(h, kept?.h ?? 0) };
  }
  const canvas = kept.surface.getCanvas();
  canvas.clear(Skia.Color('transparent'));
  canvas.drawPicture(picture);
  kept.surface.flush();
  const image = kept.surface.makeImageSnapshot();
  try {
    const bytes = image.readPixels(0, 0, { width: w, height: h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
    if (!bytes) throw Error('Could not read the shader contrast surface');
    return { bytes: bytes as Uint8Array, w, h };
  } finally {
    image.dispose();
  }
}

/** The colours beneath a frame, as backgroundsOf reads them, from pixels already read. */
function backgroundsIn(page: { bytes: Uint8Array; w: number }, t: Pick<TextFrame, 'x' | 'y' | 'w' | 'h' | 'clip'>, B: number,
  pageWidth: number, pageHeight: number, hidden: Set<number>): Set<string> {
  const left = Math.max(0, t.x, t.clip?.x ?? t.x);
  const top = Math.max(0, t.y, t.clip?.y ?? t.y);
  const right = Math.min(pageWidth, t.x + t.w, t.clip ? t.clip.x + t.clip.w : pageWidth);
  const bottom = Math.min(pageHeight, t.y + t.h, t.clip ? t.clip.y + t.clip.h : pageHeight);
  const backgrounds = new Set<string>();
  for (let py = top * B; py < bottom * B; py++)
    for (let px = left * B; px < right * B; px++) {
      const i = 4 * (py * page.w + px);
      const cell = Math.floor(py / B) * pageWidth + Math.floor(px / B);
      if (!page.bytes[i + 3] || hidden.has(cell)) continue;
      const rgb = (page.bytes[i] << 16) | (page.bytes[i + 1] << 8) | page.bytes[i + 2];
      backgrounds.add('#' + rgb.toString(16).padStart(6, '0'));
    }
  return backgrounds;
}
