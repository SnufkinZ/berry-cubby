import { useMemo } from 'react';
import { View } from 'react-native';
import { resolveArt } from '../blocks/stageA';
import type { Art, RGB, StylePack } from '../blocks/types';

/** Stage A's block raster, drawn at rest above the room's lighting layer. */
export function ChromeArt({ art, pack, w, h, unit: given, fit, ink, mirror }: {
  art: Art;
  pack: StylePack;
  w?: number;
  h?: number;
  unit?: number;
  /** Instead of a unit: the side, in points, the art's longer side fills. */
  fit?: number;
  ink?: RGB;
  mirror?: boolean;
}) {
  const raster = useMemo(() => resolveArt(art, pack, {}, w === undefined || h === undefined ? undefined : { w, h }), [art, pack, w, h]);
  const unit = given ?? (fit ?? 24) / Math.max(1, raster.w, raster.h);
  const runs = useMemo(() => {
    const out: { x: number; y: number; w: number; colour: RGB }[] = [];
    for (let y = 0; y < raster.h; y++) {
      let start = 0;
      let colour: RGB | undefined;
      for (let x = 0; x <= raster.w; x++) {
        const cell = x < raster.w ? raster.cells[y * raster.w + x] : null;
        const next = cell ? ink ?? cell.colour : undefined;
        if (colour === next) continue;
        if (colour) out.push({ x: start, y, w: x - start, colour });
        start = x;
        colour = next;
      }
    }
    return out;
  }, [raster, ink]);
  return <View pointerEvents="none" aria-hidden style={{
    width: raster.w * unit, height: raster.h * unit,
    transform: mirror ? [{ scaleX: -1 }] : undefined,
  }}>
    {runs.map(({ x, y, w, colour }) => <View key={y + ':' + x} style={{
      position: 'absolute', left: x * unit, top: y * unit, width: w * unit, height: unit, backgroundColor: colour,
    }} />)}
  </View>;
}
