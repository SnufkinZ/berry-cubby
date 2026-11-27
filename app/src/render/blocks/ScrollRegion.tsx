import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, View, type ScrollViewInstance } from 'react-native';
import Animated, { useAnimatedReaction, useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useWebScroll } from './useWebScroll';
import type { Box } from './pageLayout';

/** The native gesture translates the surface and its controls together. JS only
 * installs the next buffered window when its UI-thread offset changes band. */
export function ScrollRegion({ box, height, B, initial, children, onRest, onVisibleRow }: {
  box: Box;
  height: number;
  B: number;
  initial: number;
  children: (window: Box) => ReactNode;
  onRest: (row: number) => void;
  onVisibleRow?: (row: number) => void;
}) {
  const [first] = useState(initial);
  const offset = useSharedValue(first);
  const view = useRef<ScrollViewInstance>(null);
  const stride = Math.max(32, box.h);
  const [band, setBand] = useState(() => Math.floor(first / stride));
  const settled = useCallback((y: number) =>
    onRest(Math.min(height - box.h, Math.max(0, Math.round(y / B)))), [height, box.h, B, onRest]);
  useWebScroll(view, B, onRest);
  const handler = useAnimatedScrollHandler({
    onScroll(e) {
      offset.set(Math.max(0, e.contentOffset.y / B));
    },
    onEndDrag(e) { scheduleOnRN(settled, e.contentOffset.y); },
    onMomentumEnd(e) { scheduleOnRN(settled, e.contentOffset.y); },
  }, Platform.OS === 'web' ? [B, offset, settled] : undefined);
  useAnimatedReaction(() => Math.floor(offset.get() / stride), (next, previous) => {
    if (next !== previous) scheduleOnRN(setBand, next);
  }, Platform.OS === 'web' ? [offset, stride] : undefined);
  useAnimatedReaction(() => onVisibleRow ? Math.floor(offset.get()) : null, (next, previous) => {
    if (onVisibleRow && next !== null && next !== previous) scheduleOnRN(onVisibleRow, next);
  }, Platform.OS === 'web' ? [offset, onVisibleRow] : undefined);
  const window = useMemo(() => ({
    x: 0, y: Math.max(0, band - 1) * stride, w: box.w, h: box.h + 3 * stride,
  }), [band, stride, box.w, box.h]);
  const restored = useRef(false);
  return (
    <Animated.ScrollView ref={view} testID="block-scroll-region" nestedScrollEnabled bounces={false}
      overScrollMode="never" showsVerticalScrollIndicator={false} snapToInterval={B}
      decelerationRate="fast" scrollEventThrottle={16} onScroll={handler}
      onContentSizeChange={() => {
        if (!restored.current && first) view.current?.scrollTo({ y: first * B, animated: false });
        restored.current = true;
      }}
      style={{ position: 'absolute', left: box.x * B, top: box.y * B,
        width: box.w * B, height: box.h * B, overflow: Platform.OS === 'web' ? 'scroll' : 'hidden' }}
    >
      <View style={{ width: box.w * B, height: height * B }}>{children(window)}</View>
    </Animated.ScrollView>
  );
}
