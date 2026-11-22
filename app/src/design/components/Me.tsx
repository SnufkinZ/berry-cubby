import { View } from 'react-native';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';

import { useTheme } from '../theme';

export interface MeProps {
  size?: 's' | 'm' | 'l';
  /** No effect yet: the art is a placeholder (visual system §2, Non-Goals). */
  mood?: string;
}

const SIZES = { s: 40, m: 64, l: 96 } as const;

/** Placeholder art for her. */
export function Me({ size = 'm' }: MeProps) {
  const t = useTheme();
  const px = SIZES[size];
  return (
    <View accessibilityRole="image" style={{ width: px, height: px }}>
      <Svg width={px} height={px} viewBox="0 0 64 64">
        <Path d="M32 12c3-6 10-7 13-4-4 1-7 4-8 8z" fill={t.tint.leaf.ink} />
        <Circle cx={32} cy={37} r={24} fill={t.semantic['accent-her']} />
        <Circle cx={23} cy={35} r={3} fill={t.semantic.ink} />
        <Circle cx={41} cy={35} r={3} fill={t.semantic.ink} />
        <Ellipse cx={17} cy={43} rx={4} ry={2.5} fill={t.herPalette.sunny.b} />
        <Ellipse cx={47} cy={43} rx={4} ry={2.5} fill={t.herPalette.sunny.b} />
        <Path d="M27 44c3 3 7 3 10 0" stroke={t.semantic.ink} strokeWidth={2.4} fill="none" strokeLinecap="round" />
      </Svg>
    </View>
  );
}
