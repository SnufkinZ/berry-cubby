import type { ReactNode } from 'react';
import { PixelRatio, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { popScale, squash, TIMING } from '../../blocks/transitions';
import type { TextFrame } from './BlockCanvas';
import { offsetAt, type Motion } from './motion';

function FrameActor({ motion, clock, B, frame, reduced, ghost, children }: {
  motion: Motion;
  clock: SharedValue<number>;
  B: number;
  frame: TextFrame;
  reduced: boolean;
  ghost?: boolean;
  children: ReactNode;
}) {
  const density = PixelRatio.get();
  const style = useAnimatedStyle(() => {
    const age = clock.value - motion.start;
    const fade = Math.max(0, Math.min(1, age / TIMING.fade));
    if (reduced) return {
      opacity: ghost || motion.change === 'remove' ? 1 - fade : fade,
      transform: [{ translateX: ghost ? motion.fromX * B : 0 }, { translateY: ghost ? motion.fromY * B : 0 }],
    };
    if (motion.change === 'add') {
      return { opacity: 1, transform: [{ scale: popScale(age / TIMING.pop) }] };
    }
    if (motion.change === 'remove') {
      const scale = squash(age / TIMING.squash);
      return { opacity: age >= TIMING.squash ? 0 : 1, transform: [{ scaleX: scale.sx }, { scaleY: scale.sy }] };
    }
    const offset = offsetAt(motion, clock.value);
    return {
      opacity: 1,
      transform: [
        { translateX: Math.round(offset.x * B * density) / density },
        { translateY: Math.round(offset.y * B * density) / density },
      ],
    };
  });
  return <Animated.View pointerEvents="none"
    aria-hidden={ghost || motion.change === 'remove'}
    importantForAccessibility={ghost || motion.change === 'remove' ? 'no-hide-descendants' : undefined}
    style={[StyleSheet.absoluteFill, {
      transformOrigin: [(frame.x + frame.w / 2) * B, (frame.y + (motion.change === 'remove' ? frame.h : frame.h / 2)) * B, 0],
    }, style]}>
    {children}
  </Animated.View>;
}

export function FrameMotion(props: Parameters<typeof FrameActor>[0]) {
  return <>
    {props.reduced && props.motion.change === 'move' && !props.motion.returning && <FrameActor {...props} ghost />}
    <FrameActor {...props} />
  </>;
}
