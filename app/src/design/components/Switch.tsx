import { Pressable, View } from 'react-native';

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

export function Switch({ label, on, disabled = false, onChange }: SwitchProps) {
  const s = useTheme().semantic;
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
      <View
        style={{
          width: TRACK_W,
          height: TRACK_H,
          borderRadius: TRACK_H / 2,
          backgroundColor: on ? s['action-primary'] : s['surface-sunken'],
          borderWidth: on ? 0 : 1.5,
          borderColor: s['control-border'],
          justifyContent: 'center',
          paddingHorizontal: on ? 3 : 1.5,
          alignItems: on ? 'flex-end' : 'flex-start',
        }}
      >
        <View style={{ width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: s['surface-raised'], boxShadow: '0 1px 3px rgba(59,42,71,0.25)' }} />
      </View>
    </Pressable>
  );
}
