import { Pressable, View } from 'react-native';

import { useTheme } from '../theme';
import { limits, radius, space, type SemanticToken } from '../tokens';
import { Text } from './Text';

export interface ButtonProps {
  tone?: 'primary' | 'soft' | 'ghost';
  size?: 'default' | 'small';
  disabled?: boolean;
  onPress?: () => void;
  children: string;
}

const TONES: Record<NonNullable<ButtonProps['tone']>, { bg: SemanticToken | null; pressed: SemanticToken; ink: SemanticToken }> = {
  primary: { bg: 'action-primary', pressed: 'action-primary-pressed', ink: 'ink-on-accent' },
  soft: { bg: 'action-soft', pressed: 'action-soft-pressed', ink: 'action-soft-ink' },
  ghost: { bg: null, pressed: 'action-soft', ink: 'action-soft-ink' },
};

export function Button({ tone = 'soft', size = 'default', disabled = false, onPress, children }: ButtonProps) {
  const s = useTheme().semantic;
  const spec = TONES[tone];
  const minHeight = size === 'small' ? limits.minTouch : 48;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={{ minHeight, minWidth: limits.minTouch, alignSelf: 'flex-start' }}
    >
      {({ pressed }) => (
        <View
          style={{
            minHeight,
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: size === 'small' ? space.m : space.l,
            paddingVertical: space.s,
            borderRadius: radius.full,
            backgroundColor: disabled ? s['surface-sunken'] : pressed ? s[spec.pressed] : spec.bg ? s[spec.bg] : 'transparent',
            transform: [{ scale: pressed && !disabled ? 0.97 : 1 }],
          }}
        >
          <Text role="label" align="center" style={{ color: disabled ? s['ink-disabled'] : s[spec.ink] }}>
            {children}
          </Text>
        </View>
      )}
    </Pressable>
  );
}
