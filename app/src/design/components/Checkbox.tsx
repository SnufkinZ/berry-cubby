import { Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useTheme } from '../theme';
import { limits, space } from '../tokens';
import { Text } from './Text';

export interface CheckboxProps {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
}

export function Checkbox({ label, checked, disabled = false, onChange }: CheckboxProps) {
  const s = useTheme().semantic;
  return (
    <Pressable
      onPress={() => onChange?.(!checked)}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      style={{ minHeight: limits.minTouch, flexDirection: 'row', alignItems: 'center', gap: space.s, opacity: disabled ? 0.5 : 1 }}
    >
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 8,
          borderWidth: checked ? 0 : 2,
          borderColor: s['control-border'],
          backgroundColor: checked ? s['action-primary'] : s['surface-raised'],
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? (
          <Svg width={16} height={16} viewBox="0 0 16 16">
            <Path d="M3 8.5l3.2 3L13 4.5" stroke={s['ink-on-accent']} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        ) : null}
      </View>
      <View style={{ flexShrink: 1 }}>
        <Text>{label}</Text>
      </View>
    </Pressable>
  );
}
