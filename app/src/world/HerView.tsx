/** Her one figure for the whole home (docs/ui/design_world_engine.md §5.6), in front of the places and in their light. */
import { Canvas, FilterMode, Image, MipmapMode } from '@shopify/react-native-skia';
import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { bareLight, tinted } from '../blocks/centreLight';
import type { TileData } from '../blocks/playback';
import { skyAt } from '../blocks/shaderBuffers';
import { resolveArt } from '../blocks/stageA';
import type { ShaderPack, StylePack } from '../blocks/types';
import { makeImage } from '../render/blocks/CanvasTiles';
import { roomCharacter } from '../render/blocks/character';
import { whereSheIs, type Stage } from './stage';

/** Rows of blocks of her shadow, half of them under her. */
const SHADOW = 4;
/** So far she slips back at an edge: a sliver of her stays. */
const DUCK_PT = 36;
type Cells = Pick<TileData, 'w' | 'h' | 'bytes'>;

function body(hour: number | null, pack: StylePack, shader: ShaderPack): Cells {
  const raster = resolveArt(roomCharacter, pack);
  const light = hour === null ? null : bareLight(skyAt(shader, hour), shader);
  const { w, h } = raster, bytes = new Uint8Array(w * h * 4);
  raster.cells.forEach((cell, i) => {
    if (!cell) return;
    const colour = light ? tinted(cell.colour, light, 1, shader.grade.shoulder) : cell.colour;
    bytes.set([...[1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)), 255], 4 * i);
  });
  return { w, h, bytes };
}
function shadow(w: number): Cells {
  const bytes = new Uint8Array(w * SHADOW * 4);
  for (let y = 0; y < SHADOW; y++)
    for (let x = 0; x < w; x++) if (((x + 0.5 - w / 2) / 7) ** 2 + ((y + 0.5 - SHADOW / 2) / 1.8) ** 2 < 1) bytes.set([70, 25, 35, 60], 4 * (y * w + x));
  return { w, h: SHADOW, bytes };
}

export function HerView({ stage, B, hour, saving, pack, shader, hidden, pins, pin }: {
  stage: Stage; B: number; hour: number; saving: boolean; pack: StylePack; shader: ShaderPack;
  /** She is somewhere else on the screen: in the dialog. */
  hidden?: boolean;
  /** The places she is pinned in, and the mark she then wears. */
  pins: readonly boolean[]; pin: ReactNode;
}) {
  const { data, image, under } = useMemo(() => {
    const cells = body(saving ? null : hour, pack, shader);
    return { data: cells, image: makeImage(cells), under: makeImage(shadow(cells.w)) };
  }, [hour, saving, pack, shader]);
  const width = data.w * B, height = data.h * B, low = SHADOW * B;
  const { her, at, spots, size, scrolls, grab, duck } = stage;
  const standing = useAnimatedStyle(() => {
    const { x, y, o } = whereSheIs({ her, at, spots, size, scrolls, grab });
    // While a page scrolls under her she gets out of the way: at an edge she slips back, elsewhere she fades.
    const d = duck.get(), left = x < 0, out = left || x + width > size.get().w;
    return { opacity: hidden ? 0 : o * (out ? 1 : 1 - 0.7 * d), transform: [{ translateX: x + (out ? (left ? -1 : 1) * d * DUCK_PT : 0) }, { translateY: y }] };
  }, [hidden, width]);
  const stepping = useAnimatedStyle(() => {
    const { z, squash, tilt } = whereSheIs({ her, at, spots, size, scrolls, grab });
    return { transform: [{ translateY: -z }, { rotate: `${tilt}deg` }, { scaleX: 1 + 0.7 * squash }, { scaleY: 1 - squash }] };
  });
  // The shadow stays on the ground, smaller and fainter the higher she is.
  const below = useAnimatedStyle(() => {
    const { z, squash } = her.get();
    return { opacity: 1 - z / 40, transform: [{ scaleX: (1 - z / 60) * (1 + 0.5 * squash) }] };
  });
  const pinned = useAnimatedStyle(() => {
    const { q } = her.get(), place = Math.round(q);
    return { opacity: pins[place] && Math.abs(q - place) < 0.1 ? 1 : 0 };
  }, [pins]);
  const cells = (w: number, h: number, of: typeof image) => (
    <Canvas android={{ surfaceType: 'TextureView' }} style={{ width: w, height: h }}>
      <Image image={of} x={0} y={0} width={w} height={h} sampling={{ filter: FilterMode.Nearest, mipmap: MipmapMode.None }} fit="fill" />
    </Canvas>
  );
  return (
    // As large as the screen: on Android the glass's container cuts everything off that its own children draw outside their bounds,
    // and a hop does. The children of an ordinary view may. Left is left here in every language, as in `whereSheIs`.
    <View collapsable={false} pointerEvents="none" style={[StyleSheet.absoluteFill, { direction: 'ltr' }]}>
      <Animated.View testID="world-her" style={[{ position: 'absolute', left: 0, top: 0, width, height }, standing]}>
        <Animated.View style={[{ position: 'absolute', left: 0, top: height - low / 2, width, height: low }, below]}>{cells(width, low, under)}</Animated.View>
        <Animated.View style={[{ width, height, transformOrigin: 'bottom' }, stepping]}>{cells(width, height, image)}</Animated.View>
        <Animated.View style={[{ position: 'absolute', left: 0, right: 0, top: height - 14, alignItems: 'center' }, pinned]}>{pin}</Animated.View>
      </Animated.View>
    </View>
  );
}
