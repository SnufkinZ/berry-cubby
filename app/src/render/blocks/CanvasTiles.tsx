import {
  AlphaType,
  Canvas,
  ColorType,
  createPicture,
  FilterMode,
  MipmapMode,
  Group,
  Picture,
  Skia,
  type SkImage,
  type SkPicture,
} from '@shopify/react-native-skia';
import type { ReactNode } from 'react';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { TILE, type TileData } from '../../blocks/playback';

export function makeImage(d: Pick<TileData, 'w' | 'h' | 'bytes'>): SkImage | null {
  const data = Skia.Data.fromBytes(d.bytes);
  try {
    return Skia.Image.MakeImage(
      { width: d.w, height: d.h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul },
      data,
      d.w * 4,
    );
  } finally {
    data.dispose();
  }
}

/**
 * Uploaded tiles by content key, shared by every canvas: a tile that looks
 * the same is uploaded once. Oldest entries go first beyond the cap.
 */
const TILE_IMAGES = new Map<string, SkImage | null>();
const TILE_IMAGE_CAP = 4096;
export function tileImage(key: string, d: TileData): SkImage | null {
  let img = TILE_IMAGES.get(key);
  if (img === undefined) {
    img = makeImage(d);
    if (TILE_IMAGES.size >= TILE_IMAGE_CAP) TILE_IMAGES.delete(TILE_IMAGES.keys().next().value!);
  } else TILE_IMAGES.delete(key);
  TILE_IMAGES.set(key, img);
  return img;
}

export type TileImages = { tx: number; ty: number; w: number; h: number; images: (SkImage | null)[] }[];

export function CoverCanvas({
  tiles,
  tick,
  masks,
  window,
  w,
  h,
  B,
  children,
}: {
  tiles: TileImages;
  tick: SharedValue<number>;
  masks: number[][];
  window?: { start: number; end: number };
  w: number;
  h: number;
  B: number;
  children?: ReactNode;
}) {
  const cols = Math.ceil(w / TILE);
  const picture = useDerivedValue(() => {
    const frame = tick.value;
    const cells = masks.length > 1 ? masks[frame] : masks[0];
    return createPicture((canvas) => {
      if (!cells) return;
      for (const cell of cells) {
        const x = cell % w;
        const y = Math.floor(cell / w);
        if (window && (y < window.start || y >= window.end)) continue;
        const t = tiles[Math.floor(y / TILE) * cols + Math.floor(x / TILE)];
        const img = t.images.length > 1 ? t.images[frame] : t.images[0];
        if (img)
          canvas.drawImageRectOptions(
            img,
            Skia.XYWHRect(x - t.tx, y - t.ty, 1, 1),
            Skia.XYWHRect(x * B, y * B, B, B),
            FilterMode.Nearest,
            MipmapMode.None,
            null,
          );
      }
    });
  });
  return (
    <Canvas
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, top: (window?.start ?? 0) * B, width: w * B, height: (window ? window.end - window.start : h) * B }}
    >
      {window ? <Group transform={[{ translateY: -window.start * B }]}><Picture picture={picture} />{children}</Group>
        : <><Picture picture={picture} />{children}</>}
    </Canvas>
  );
}

/** The tiled scene beneath the native text. */
export function recordScene(tiles: TileImages, tick: number, B: number): SkPicture {
  'worklet';
  const imageAt = (i: number) => {
    const t = tiles[i];
    return t.images.length > 1 ? t.images[tick] : t.images[0];
  };
  return createPicture((canvas) => {
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      const img = imageAt(i);
      if (!img) continue;
      canvas.drawImageRectOptions(
        img,
        Skia.XYWHRect(0, 0, t.w, t.h),
        Skia.XYWHRect(t.tx * B, t.ty * B, t.w * B, t.h * B),
        FilterMode.Nearest,
        MipmapMode.None,
        null,
      );
    }
  });
}
