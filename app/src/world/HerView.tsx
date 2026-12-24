/** Her one figure for the whole home (docs/ui/design_world_engine.md §5.6), in front of the places and in their light. */
import { Canvas, FilterMode, Image, MipmapMode } from '@shopify/react-native-skia';
import { useMemo } from 'react';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { bareLight, tinted } from '../blocks/centreLight';
import { CALM_CABIN, CALM_CABIN_SHADER } from '../blocks/packs/calmCabin';
import type { TileData } from '../blocks/playback';
import { skyAt } from '../blocks/shaderBuffers';
import { resolveArt } from '../blocks/stageA';
import { makeImage } from '../render/blocks/CanvasTiles';
import { roomCharacter } from '../render/blocks/character';
import { whereSheIs, type Stage } from './stage';

/** Blocks under her feet for her shadow. */
const SHADOW = 2;

function figure(hour: number | null): Pick<TileData, 'w' | 'h' | 'bytes'> {
  const raster = resolveArt(roomCharacter, CALM_CABIN);
  const light = hour === null ? null : bareLight(skyAt(CALM_CABIN_SHADER, hour), CALM_CABIN_SHADER);
  const w = raster.w, h = raster.h + SHADOW, bytes = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const cell = y < raster.h ? raster.cells[y * w + x] : null, i = 4 * (y * w + x);
      if (cell) {
        const colour = light ? tinted(cell.colour, light, 1, CALM_CABIN_SHADER.grade.shoulder) : cell.colour;
        bytes.set([1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)), i);
        bytes[i + 3] = 255;
      } else if (((x + 0.5 - w / 2) / 7) ** 2 + ((y + 0.5 - raster.h) / 1.8) ** 2 < 1) bytes.set([70, 25, 35, 60], i);
    }
  return { w, h, bytes };
}

export function HerView({ stage, B, hour, saving }: { stage: Stage; B: number; hour: number; saving: boolean }) {
  const image = useMemo(() => {
    const data = figure(saving ? null : hour);
    return { data, skia: makeImage(data) };
  }, [hour, saving]);
  const width = image.data.w * B, height = image.data.h * B;
  const { walk, at, spots, size, scrolls, feel } = stage;
  const walking = useAnimatedStyle(() => {
    const { x, y, o, hop } = whereSheIs({ walk, at, spots, size, scrolls, feel });
    const { rtl } = size.get();
    return {
      opacity: o,
      transform: [{ translateX: rtl ? -x : x }, { translateY: y - hop }, { scaleX: 1 + hop * 0.004 }, { scaleY: 1 - hop * 0.002 }],
    };
  });
  return (
    <Animated.View testID="world-her" pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width, height }, walking]}>
      <Canvas android={{ surfaceType: 'TextureView' }} style={{ width, height }}>
        <Image image={image.skia} x={0} y={0} width={width} height={height} sampling={{ filter: FilterMode.Nearest, mipmap: MipmapMode.None }} fit="fill" />
      </Canvas>
    </Animated.View>
  );
}
