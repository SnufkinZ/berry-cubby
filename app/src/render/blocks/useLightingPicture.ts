import type { SkPicture } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef } from 'react';
import { Platform } from 'react-native';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';

import { resolveDraggedLight, type DraggedPiece } from '../../blocks/shaderBuffers';
import { animatedLighting, type LightingFrame } from './shaderPicture';

export function useLightingPicture(
  frames: readonly LightingFrame[],
  tick: SharedValue<number>,
  clock: SharedValue<number>,
  pointer: SharedValue<DraggedPiece | null>,
  still: boolean,
  fallback: SharedValue<SkPicture>,
) {
  const mounted = useRef(false);
  const owned = useMemo(() => {
    if (Platform.OS !== 'web') return null;
    let last: SkPicture | null = null;
    return {
      replace(next: SkPicture | null) {
        if (last !== next) last?.dispose();
        last = next;
      },
    };
  }, []);
  useEffect(() => {
    if (!owned) return;
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!mounted.current) owned.replace(null);
        }),
      );
    };
  }, [owned]);
  // Leave CPU tile buffers and foreground textures on the JS side.
  const drawings = useMemo(() => frames.map(({ drawing, resting, regions, anchors, base }) =>
    ({ drawing, resting, regions, anchors, base })), [frames]);
  // A dry page and reduced motion don't advance ripple uniforms or record pictures.
  const rippleClock = !still && drawings.some((frame) => frame.regions.length) ? clock : undefined;
  const time = useDerivedValue(() => {
    const frame = drawings[tick.value];
    return rippleClock && frame?.regions.length ? (rippleClock.value / 1000) % 4096 : 0;
  });
  return useDerivedValue(() => {
    const frame = drawings[tick.value];
    const picture = frame
      ? animatedLighting(frame, time.value, resolveDraggedLight(frame.anchors, pointer.value))
      : fallback.value;
    // CanvasKit pictures passed to <Picture> remain caller-owned. The recorded
    // canvas retains its own native reference once this JS mapper advances.
    if (owned) owned.replace(frame && picture !== frame.resting ? picture : null);
    return picture;
  });
}
