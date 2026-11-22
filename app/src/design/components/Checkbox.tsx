import { Animated, Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useTransition } from '../motion';
import { useTheme } from '../theme';
import { limits, space } from '../tokens';
import { Text } from './Text';

export interface CheckboxProps {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
}

const BOX = 26;

export function Checkbox({ label, checked, disabled = false, onChange }: CheckboxProps) {
  const s = useTheme().semantic;
  // Checking pops the fill in with the spring curve; unchecking fades it out.
  const fill = useTransition(checked ? 1 : 0, checked ? 'base' : 'quick', checked ? 'spring' : 'easeOut', true);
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
          width: BOX,
          height: BOX,
          borderRadius: 8,
          borderWidth: 2,
          borderColor: s['control-border'],
          backgroundColor: s['surface-raised'],
        }}
      >
        <Animated.View
          style={{
            position: 'absolute',
            top: -2,
            start: -2,
            width: BOX,
            height: BOX,
            borderRadius: 8,
            backgroundColor: s['action-primary'],
            alignItems: 'center',
            justifyContent: 'center',
            opacity: fill.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
            transform: [{ scale: fill.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
          }}
        >
          <Svg width={16} height={16} viewBox="0 0 16 16">
            <Path d="M3 8.5l3.2 3L13 4.5" stroke={s['ink-on-accent']} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </Animated.View>
      </View>
      <View style={{ flexShrink: 1 }}>
        <Text>{label}</Text>
      </View>
    </Pressable>
  );
}
