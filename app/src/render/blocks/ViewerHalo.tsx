import { Group, Picture, Skia } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef } from 'react';
import { Platform } from 'react-native';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import type { DraggedPiece } from '../../blocks/shaderBuffers';
import type { LightingFrame } from './shaderPicture';
import type { HaloLayer } from './viewerHaloTextures';

function emptyHalo() {
  const recorder = Skia.PictureRecorder();
  recorder.beginRecording(Skia.XYWHRect(0, 0, 1, 1));
  const picture = recorder.finishRecordingAsPicture();
  recorder.dispose();
  return picture;
}
let empty: ReturnType<typeof emptyHalo> | undefined;

type Clock = SharedValue<number>;
type Pointer = SharedValue<DraggedPiece | null>;

function AnimatedPicture({ layers, tick }: { layers: (HaloLayer | null)[]; tick: Clock }) {
  const blank = empty ??= emptyHalo();
  const picture = useDerivedValue(() => layers[tick.value]?.picture ?? blank);
  return <Picture picture={picture} />;
}

function HaloSlot({ layers, tick, pointer }: { layers: (HaloLayer | null)[]; tick: Clock; pointer?: Pointer }) {
  const first = layers[0];
  const fixed = first && layers.every(layer => layer?.picture === first.picture);
  const transform = useDerivedValue(() => {
    const layer = layers[tick.value];
    const drag = pointer?.value;
    let x = layer?.x ?? 0, y = layer?.y ?? 0;
    if (layer?.anchor && drag && layer.anchor.id === drag.id) {
      x += drag.x - layer.anchor.x;
      y += drag.y - layer.anchor.y;
    }
    return [{ translateX: x }, { translateY: y }];
  });
  return <Group transform={transform}>{fixed ? <Picture picture={first.picture} /> : <AnimatedPicture layers={layers} tick={tick} />}</Group>;
}

export function ViewerHalo({ frames, B, tick, pointer }: { frames: LightingFrame[]; B: number; tick: Clock; pointer: Pointer }) {
  const slots = useMemo(() => {
    const count = frames.reduce((max, frame) => Math.max(max, frame.viewerHalo?.lamps.length ?? 0), 0);
    return [
      frames.map(frame => frame.viewerHalo?.field ?? null),
      ...Array.from({ length: count }, (_, index) => frames.map(frame => frame.viewerHalo?.lamps[index] ?? null)),
    ];
  }, [frames]);
  // Canvas is a separate React root. Its preceding scene can still be drawn after
  // the outer BlockCanvas has committed. Release only after this Skia subtree detaches.
  const active = useRef<typeof slots | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    active.current = slots;
    return () => {
      active.current = null;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (active.current === slots) return;
        const pictures = new Set(slots.flat().flatMap(layer => layer ? [layer.picture] : []));
        for (const picture of pictures) picture.dispose();
      }));
    };
  }, [slots]);
  // A new texture set must create new Skia nodes and mappers before the old set is released.
  const generation = frames[0]?.viewerHalo?.generation;
  return <Group transform={[{ scale: B }]}>
    {slots.map((layers, i) => layers.some(Boolean)
      ? <HaloSlot key={String(generation) + ':' + i} layers={layers} tick={tick} pointer={i > 0 ? pointer : undefined} /> : null)}
  </Group>;
}
