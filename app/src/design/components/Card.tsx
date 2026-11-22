import type { ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';

import { TintScope, useTheme } from '../theme';
import { radius as radii, shadow as shadows, space, type Radius, type Shadow, type Space, type Tint } from '../tokens';

export interface CardProps {
  color?: Tint;
  radius?: Radius;
  padding?: Space;
  /** Default `s`; tinted cards default to none. */
  shadow?: Shadow;
  gap?: Space;
  children?: ReactNode;
  style?: ViewStyle;
}

export function Card({ color, radius = 'l', padding = 'm', shadow, gap = 's', children, style }: CardProps) {
  const theme = useTheme();
  const sh = shadow ?? (color ? 'none' : 's');
  return (
    <View
      style={{
        backgroundColor: color ? theme.tint[color].bg : theme.semantic['surface-raised'],
        borderRadius: radii[radius],
        padding: space[padding],
        gap: space[gap],
        boxShadow: sh === 'none' ? undefined : shadows[sh],
        ...style,
      }}
    >
      <TintScope tint={color ?? null}>{children}</TintScope>
    </View>
  );
}
