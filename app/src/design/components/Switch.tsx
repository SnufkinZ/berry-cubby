import { Animated, Pressable, View } from 'react-native';

import { useDirection } from '../../i18n';
import { mixColor, useTransition } from '../motion';
import { useTheme } from '../theme';
import { limits, space } from '../tokens';
import { Text } from './Text';

export interface SwitchProps {
  label: string;
  on: boolean;
  disabled?: boolean;
  onChange?: (on: boolean) => void;
}

const TRACK_W = 50;
const TRACK_H = 30;
const KNOB = 24;
const INSET = 3;
const TRAVEL = TRACK_W - KNOB - INSET * 2;

export function Switch({ label, on, disabled = false, onChange }: SwitchProps) {
  const s = useTheme().semantic;
  const slide = useTransition(on ? 1 : 0, 'base', 'spring', true);
  const fill = useTransition(on ? 1 : 0, 'base');
  // The knob starts at the logical start and travels toward the end.
  const travel = useDirection() === 'rtl' ? -TRAVEL : TRAVEL;
  return (
    <Pressable
      onPress={() => onChange?.(!on)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled }}
      style={{ minHeight: limits.minTouch, flexDirection: 'row', alignItems: 'center', gap: space.m, opacity: disabled ? 0.5 : 1 }}
    >
      <View style={{ flex: 1 }}>
        <Text>{label}</Text>
      </View>
      <View style={{ width: TRACK_W, height: TRACK_H }}>
        {/* Off track with its control-border outline; the on fill fades in over it. */}
        <View
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: TRACK_H / 2,
            backgroundColor: s['surface-sunken'],
            borderWidth: 1.5,
            borderColor: s['control-border'],
          }}
        />
        <Animated.View
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: TRACK_H / 2,
            backgroundColor: mixColor(fill, 'rgba(255,255,255,0)', s['action-primary']),
          }}
        />
        <Animated.View
          style={{
            position: 'absolute',
            top: (TRACK_H - KNOB) / 2,
            start: INSET,
            width: KNOB,
            height: KNOB,
            borderRadius: KNOB / 2,
            backgroundColor: s['surface-raised'],
            boxShadow: '0 1px 3px rgba(59,42,71,0.25)',
            transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, travel] }) }],
          }}
        />
      </View>
    </Pressable>
  );
}
