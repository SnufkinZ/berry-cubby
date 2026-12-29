/**
 * The wooden partition between two rooms (docs/ui/design_world_engine.md §5.4). Nobody sees it at rest:
 * it waits just outside the screen, and passes while the camera goes from one room to the next, a
 * little faster than they do, since it stands nearer. So it always covers the seam between them. One
 * is enough for the whole row: only one seam is ever in view.
 */
import { Canvas, FilterMode, Image, MipmapMode } from '@shopify/react-native-skia';
import { useMemo } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { art1, sheet } from '../blocks/build';
import { bareLight, tinted } from '../blocks/centreLight';
import { skyAt } from '../blocks/shaderBuffers';
import { resolveArt } from '../blocks/stageA';
import type { ShaderPack, StylePack } from '../blocks/types';
import { makeImage } from '../render/blocks/CanvasTiles';
import { clamp } from './springs';
import type { Stage } from './stage';

/** Blocks: how wide the post is, and how high one piece of its wood. */
const WIDE = 10, PIECE = 58;
/** Its roundness, column by column. */
const SHAPE = [0.62, 1.16, 1.12, 1.03, 1, 0.98, 0.94, 0.88, 0.78, 0.55];
/** What it throws on the walls beside it: blocks a step, and how dark each is. It comes on with the first part of the way. */
const SHADE = 2, SHADES = [0.24, 0.14, 0.06], SHADE_IN = 12;

export function Partition({ stage, B, height, hour, saving, pack, shader }: { stage: Stage; B: number; height: number; hour: number; saving: boolean; pack: StylePack; shader: ShaderPack }) {
  const rows = Math.ceil(height / B);
  const image = useMemo(() => {
    const { w, h, cells } = resolveArt(art1(sheet(WIDE, rows, () => 'planks:walnut')), pack), light = saving ? null : bareLight(skyAt(shader, hour), shader), bytes = new Uint8Array(4 * w * h);
    cells.forEach((cell, i) => {
      if (!cell) return;
      const x = i % w, y = (i - x) / w, joint = y % PIECE, k = SHAPE[x] * (joint === 0 ? 0.6 : joint === 1 ? 1.1 : 1);
      const colour = light ? tinted(cell.colour, light, 1, shader.grade.shoulder) : cell.colour;
      bytes.set([...[1, 3, 5].map((at) => Math.min(255, Math.round(k * parseInt(colour.slice(at, at + 2), 16)))), 255], 4 * i);
    });
    return makeImage({ w, h, bytes });
  }, [rows, hour, saving, pack, shader]);
  const { at, size, light } = stage, width = WIDE * B;
  /** How far the camera is from one place to the next, and whether there is a next. */
  const way = (x: number, count: number) => {
    'worklet';
    const f = x - Math.floor(x);
    return x > 0 && x < count - 1 && light.get() >= 0 ? f : 0;
  };
  const passes = useAnimatedStyle(() => {
    const { w, rtl, count } = size.get(), f = way(at.get(), count), left = rtl ? f * (w + width) - width : w - f * (w + width);
    return { opacity: f ? 1 : 0, transform: [{ translateX: left }] };
  }, [width]);
  const shaded = useAnimatedStyle(() => {
    const f = way(at.get(), size.get().count);
    return { opacity: clamp(SHADE_IN * Math.min(f, 1 - f), 0, 1) };
  });
  const shades = (side: 'left' | 'right') => SHADES.map((alpha, i) => (
    <View key={side + i} style={{ position: 'absolute', top: 0, bottom: 0, width: SHADE * B, [side]: -(i + 1) * SHADE * B, backgroundColor: `rgba(60,28,30,${alpha})` }} />
  ));
  return (
    <Animated.View testID="partition" pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width, height }, passes]}>
      <Animated.View style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }, shaded]}>{shades('left')}{shades('right')}</Animated.View>
      <Canvas android={{ surfaceType: 'TextureView' }} style={{ width, height }}>
        <Image image={image} x={0} y={0} width={width} height={rows * B} sampling={{ filter: FilterMode.Nearest, mipmap: MipmapMode.None }} fit="fill" />
      </Canvas>
    </Animated.View>
  );
}
