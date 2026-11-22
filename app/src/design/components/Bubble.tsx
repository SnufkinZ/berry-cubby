import type { ReactNode } from 'react';
import { Animated } from 'react-native';

import { useDirection } from '../../i18n';
import { usePop } from '../motion';
import { useTheme } from '../theme';
import { radius, space } from '../tokens';

export interface BubbleProps {
  children: ReactNode;
}

/** Her speech bubble; pops in when it appears. Counts toward the one-appearance-per-page quota with `Me` (§6.2). */
export function Bubble({ children }: BubbleProps) {
  const s = useTheme().semantic;
  const pop = usePop();
  // Pops out of the corner it points from: the top start corner.
  const origin = useDirection() === 'rtl' ? 'top right' : 'top left';
  return (
    <Animated.View
      style={{
        backgroundColor: s['surface-raised'],
        borderWidth: 2,
        borderColor: s['accent-her'],
        borderRadius: radius.l,
        borderTopStartRadius: radius.s,
        paddingHorizontal: space.m,
        paddingVertical: space.s + space.xs,
        flexShrink: 1,
        opacity: pop.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 1] }),
        transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
        transformOrigin: origin,
      }}
    >
      {children}
    </Animated.View>
  );
}
