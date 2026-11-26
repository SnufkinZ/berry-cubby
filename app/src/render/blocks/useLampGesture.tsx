import { useCallback, useLayoutEffect, useMemo, useRef, type ReactElement } from 'react';
import {
  GestureDetector,
  GestureHandlerRootView,
  GestureStateManager,
  useManualGesture,
  type ManualGesture,
  type TouchData,
} from 'react-native-gesture-handler';
import { useAnimatedReaction, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { frameCellCommit } from './frameCellCommit';
import { covers } from '../../blocks/hit';
import type { makeSceneBuilder, Tick } from '../../blocks/playback';
import type { DraggedPiece } from '../../blocks/shaderBuffers';
import type { BlockCanvasProps, CanvasPiece } from './BlockCanvas';

type Drag = NonNullable<BlockCanvasProps['drag']>;
type Builder = ReturnType<typeof makeSceneBuilder>;

/** Only the lamp footprint travels to the UI runtime. Later opaque or glass art can cover its grip. */
function gripMasks(pieces: readonly CanvasPiece[], builder: Builder, steps: Tick[], id?: string) {
  const index = pieces.findIndex((p) => p.id === id);
  if (index < 0) return [];
  const lamp = pieces[index];
  const later = pieces.slice(index + 1);
  const shapes = new Map<string, { x: number; y: number; w: number; h: number; cells: number[] }>();
  const framed = pieces.slice(index).filter((p) => p.art.frames?.sheets.length);
  return steps.map((step) => {
    const key = framed.map((p) => step.frames[p.id] ?? 0).join(',');
    const cached = shapes.get(key);
    if (cached) return cached;
    const shapeStep = { ...step, phase: 0, ripple: 0 };
    const raster = builder.raster(lamp, shapeStep);
    const x = lamp.x + raster.offset.x,
      y = lamp.y + raster.offset.y;
    const ahead = later
      .map((p) => ({ ...p, kind: p.kind ?? ('art' as const), raster: builder.raster(p, shapeStep) }))
      .filter((p) => {
        const left = p.x + p.raster.offset.x,
          top = p.y + p.raster.offset.y;
        return left < x + raster.w && top < y + raster.h && x < left + p.raster.w && y < top + p.raster.h;
      });
    const cells = raster.cells.map((c, i) =>
      Number(!!c && !ahead.some((p) => covers(p, x + (i % raster.w), y + Math.floor(i / raster.w)))),
    );
    const grip = { x, y, w: raster.w, h: raster.h, cells };
    shapes.set(key, grip);
    return grip;
  });
}
type Contact = {
  finger: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  id: string;
  cellX: number;
  cellY: number;
};

export function useLampGesture(
  drag: Drag | undefined,
  pieces: readonly CanvasPiece[],
  builder: Builder,
  steps: Tick[],
  tick: SharedValue<number>,
  pointerLight: SharedValue<DraggedPiece | null>,
  B: number,
  onHold: (held: boolean) => void,
  observeCell?: (x: number, y: number, started: number) => void,
) {
  const id = drag?.id;
  const masks = useMemo(() => gripMasks(pieces, builder, steps, id), [pieces, builder, steps, id]);
  const lamp = pieces.find((p) => p.id === id);
  const originX = lamp?.x ?? 0,
    originY = lamp?.y ?? 0;
  const minX = drag?.bounds?.minX ?? -Infinity,
    maxX = drag?.bounds?.maxX ?? Infinity;
  const minY = drag?.bounds?.minY ?? -Infinity,
    maxY = drag?.bounds?.maxY ?? Infinity;
  const owner = useRef(drag);
  const commits = useRef<ReturnType<typeof frameCellCommit> | null>(null);
  useLayoutEffect(() => {
    owner.current = drag;
  }, [drag]);
  useLayoutEffect(() => {
    if (!id) return;
    const queue = frameCellCommit((x, y) => owner.current?.move(x, y));
    commits.current = queue;
    return () => {
      queue.cancel();
      commits.current = null;
    };
  }, [id]);
  const enqueue = useCallback(
    (sourceId: string, x: number, y: number, started: number) => {
      const queue = commits.current;
      if (!queue || owner.current?.id !== sourceId) return;
      observeCell?.(x, y, started);
      queue.push(x, y);
    },
    [observeCell],
  );
  const contact = useSharedValue<Contact | null>(null);
  useAnimatedReaction(
    () => !!contact.get(),
    (held, previous) => {
      if (held !== (previous ?? false)) scheduleOnRN(onHold, held);
    },
  );
  const pending = useSharedValue<DraggedPiece | null>(null);
  // Keep the final snapped uniform until React has installed the matching geometry.
  useAnimatedReaction(
    () => ({ end: pending.get(), x: originX, y: originY, id }),
    (s) => {
      const held = contact.get();
      if (held && held.id !== s.id) {
        contact.set(null);
        pointerLight.set(null);
        pending.set(null);
      }
      if (s.end && (s.id !== s.end.id || (s.x === s.end.x && s.y === s.end.y))) {
        pointerLight.set(null);
        pending.set(null);
      }
    },
  );
  function track(t: TouchData, release: boolean) {
    'worklet';
    const g = contact.get();
    if (!g || g.finger !== t.id || g.id !== id) return;
    const at = __DEV__ ? Date.now() : 0;
    const x = Math.min(maxX, Math.max(minX, g.originX + (t.absoluteX - g.startX) / B));
    const y = Math.min(maxY, Math.max(minY, g.originY + (t.absoluteY - g.startY) / B));
    const cellX = Math.round(x),
      cellY = Math.round(y);
    pointerLight.set({ id: g.id, x: release ? cellX : x, y: release ? cellY : y });
    if (cellX !== g.cellX || cellY !== g.cellY) {
      contact.set({ ...g, cellX, cellY });
      scheduleOnRN(enqueue, g.id, cellX, cellY, at);
    }
    if (release) {
      pending.set({ id: g.id, x: cellX, y: cellY });
      contact.set(null);
    }
  }
  return useManualGesture({
    enabled: !!drag,
    shouldCancelWhenOutside: false,
    cancelsJSResponder: false,
    cancelsTouchesInView: false,
    onTouchesDown: (e) => {
      'worklet';
      if (contact.get()) return;
      const t = e.changedTouches[0];
      const i = tick.get(),
        m = masks[i];
      if (!id || !t || !m) {
        GestureStateManager.fail(e.handlerTag);
        return;
      }
      const x = Math.floor(t.x / B) - m.x,
        y = Math.floor(t.y / B) - m.y;
      if (x < 0 || y < 0 || x >= m.w || y >= m.h || !m.cells[y * m.w + x]) {
        GestureStateManager.fail(e.handlerTag);
        return;
      }
      pending.set(null);
      contact.set({
        finger: t.id,
        startX: t.absoluteX,
        startY: t.absoluteY,
        originX,
        originY,
        id,
        cellX: originX,
        cellY: originY,
      });
      GestureStateManager.activate(e.handlerTag);
    },
    onTouchesMove: (e) => {
      'worklet';
      const t = e.changedTouches.find((t) => t.id === contact.get()?.finger);
      if (t) track(t, false);
    },
    onTouchesUp: (e) => {
      'worklet';
      const t = e.changedTouches.find((t) => t.id === contact.get()?.finger);
      if (t) {
        track(t, true);
        GestureStateManager.deactivate(e.handlerTag);
      }
    },
    onFinalize: () => {
      'worklet';
      if (contact.get()) {
        contact.set(null);
        pending.set(null);
        pointerLight.set(null);
      }
    },
  });
}

export function LampGestureSurface({
  gesture,
  enabled,
  width,
  height,
  children,
}: {
  gesture: ManualGesture;
  enabled: boolean;
  width: number;
  height: number;
  children: ReactElement;
}) {
  if (!enabled) return children;
  return (
    <GestureHandlerRootView style={{ width, height }}>
      <GestureDetector gesture={gesture}>{children}</GestureDetector>
    </GestureHandlerRootView>
  );
}
