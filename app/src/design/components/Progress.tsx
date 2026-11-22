import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useTheme } from '../theme';
import { radius } from '../tokens';

export interface ProgressProps {
  kind?: 'bar' | 'ring';
  value: number;
  max: number;
  /** Ring diameter. */
  size?: number;
}

export function Progress({ kind = 'bar', value, max, size = 56 }: ProgressProps) {
  const s = useTheme().semantic;
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const a11y = { accessibilityRole: 'progressbar' as const, accessibilityValue: { min: 0, max, now: value } };
  if (kind === 'ring') {
    const stroke = 7;
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const mid = size / 2;
    return (
      <View {...a11y} style={{ width: size, height: size }}>
        <Svg width={size} height={size}>
          <Circle cx={mid} cy={mid} r={r} stroke={s['surface-sunken']} strokeWidth={stroke} fill="none" />
          <Circle
            cx={mid}
            cy={mid}
            r={r}
            stroke={s['action-primary']}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${c} ${c}`}
            strokeDashoffset={c * (1 - ratio)}
            transform={`rotate(-90 ${mid} ${mid})`}
          />
        </Svg>
      </View>
    );
  }
  return (
    <View {...a11y} style={{ height: 10, borderRadius: radius.full, backgroundColor: s['surface-sunken'], overflow: 'hidden' }}>
      <View style={{ width: `${ratio * 100}%`, height: '100%', borderRadius: radius.full, backgroundColor: s['action-primary'] }} />
    </View>
  );
}
