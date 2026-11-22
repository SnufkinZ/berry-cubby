import type { ReactNode } from 'react';
import { View } from 'react-native';

import { useTheme } from '../theme';
import { radius, space } from '../tokens';

export interface BubbleProps {
  children: ReactNode;
}

/** Her speech bubble. Counts toward the one-appearance-per-page quota together with `Me` (§6.2). */
export function Bubble({ children }: BubbleProps) {
  const s = useTheme().semantic;
  return (
    <View
      style={{
        backgroundColor: s['surface-raised'],
        borderWidth: 2,
        borderColor: s['accent-her'],
        borderRadius: radius.l,
        borderTopStartRadius: radius.s,
        paddingHorizontal: space.m,
        paddingVertical: space.s + space.xs,
        flexShrink: 1,
      }}
    >
      {children}
    </View>
  );
}
