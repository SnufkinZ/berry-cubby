/**
 * What her home is covered with until all of it is there (docs/ui/design_world_engine.md §5.3): the
 * colour of the wall of the place in front. Then the place lights up from where she stands, cell by
 * cell. One small shader, so it costs next to nothing while the places are being made.
 */
import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue } from 'react-native-reanimated';

import { LIGHT_S, type Stage } from './stage';
import { WAVE } from './wave';

/** Blocks a side of a cell. */
const CELL = 3;
const effect = Skia.RuntimeEffect.Make(`
uniform float2 page;
uniform float2 her;
uniform float cell;
uniform float t;
uniform float shine;
uniform float3 wall;
half4 main(float2 p) {
  float2 c = floor(p / cell);
  float2 far = max(her, page - her);
  float d = distance((c + 0.5) * cell, her) / length(far);
  float2 n = fract(c * float2(0.1031, 0.1030));
  n += dot(n, n.yx + 33.33);
  float uneven = fract((n.x + n.y) * n.x);
  // Each cell comes on in a few clear steps, and is bright for a moment.
  float on = floor(clamp((t * ${WAVE.speed.toFixed(3)} - d - ${WAVE.uneven.toFixed(3)} * uneven) / ${WAVE.soft.toFixed(3)}, 0.0, 1.0) * 4.0 + 0.5) / 4.0;
  float glow = on > 0.0 && on < 1.0 ? 0.45 * shine : 0.0;
  float a = 1.0 - on;
  return half4(half3(mix(wall, float3(1.0, 0.957, 0.84), glow) * a), half(a));
}`);

export function Cover({ stage, place, colour, B, width, height }: { stage: Stage; place: number; colour: string; B: number; width: number; height: number }) {
  const { light, wave, at, size } = stage;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255);
  // At night a bright edge would be a flash.
  const shine = Math.max(0.35, Math.min(1, 1.6 * (r + g + b) / 3 - 0.2));
  const uniforms = useDerivedValue(() => {
    const { x, y } = wave.get(), t = light.get();
    return { page: [width, height], her: [x, y], cell: CELL * B, t: t < 0 ? -1 : t / LIGHT_S, shine, wall: [r, g, b] };
  }, [r, g, b, shine, B, width, height]);
  // It belongs to its place and goes with it: the next one needs no cover.
  const moved = useAnimatedStyle(() => {
    const { w, rtl } = size.get(), d = place - at.get();
    // The canvas draws its first picture a few frames late; until the light comes on the view itself covers.
    return { transform: [{ translateX: (rtl ? -d : d) * w }], backgroundColor: light.get() < 0 ? colour : 'transparent' };
  }, [place, colour]);
  if (!effect) return null;
  return (
    <Animated.View testID="world-cover" pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width, height }, moved]}>
      <Canvas android={{ surfaceType: 'TextureView' }} style={StyleSheet.absoluteFill}>
        <Fill><Shader source={effect} uniforms={uniforms} /></Fill>
      </Canvas>
    </Animated.View>
  );
}
