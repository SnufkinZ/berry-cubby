import { useState } from 'react';
import { Animated, Pressable } from 'react-native';

import { mixColor, useTransition } from '../motion';
import { useTheme } from '../theme';
import { limits, radius, space, type SemanticToken } from '../tokens';
import { Text } from './Text';

export interface ButtonProps {
  tone?: 'primary' | 'soft' | 'ghost';
  size?: 'default' | 'small';
  disabled?: boolean;
  checked?: boolean;
  onPress?: () => void;
  children: string;
}

const TONES: Record<NonNullable<ButtonProps['tone']>, { bg: SemanticToken | null; pressed: SemanticToken; ink: SemanticToken }> = {
  primary: { bg: 'action-primary', pressed: 'action-primary-pressed', ink: 'ink-on-accent' },
  soft: { bg: 'action-soft', pressed: 'action-soft-pressed', ink: 'action-soft-ink' },
  ghost: { bg: null, pressed: 'action-soft', ink: 'action-soft-ink' },
};

export function Button({ tone = 'soft', size = 'default', disabled = false, checked, onPress, children }: ButtonProps) {
  const s = useTheme().semantic;
  const spec = TONES[tone];
  const minHeight = size === 'small' ? limits.minTouch : 48;
  const [pressed, setPressed] = useState(false);
  const down = pressed && !disabled;
  // Press in quickly, spring back out.
  const scale = useTransition(down ? 1 : 0, 'quick', down ? 'easeOut' : 'spring', true);
  // Ghost buttons have no background at rest; pressing raises a faint glow
  // (60% of action-soft) slowly and lets it fade out even more slowly.
  const ghost = tone === 'ghost';
  const tint = useTransition(down ? (ghost ? 0.6 : 1) : 0, ghost ? (down ? 'base' : 'gentle') : 'quick');
  const rest = spec.bg ? s[spec.bg] : 'rgba(255,255,255,0)';
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      disabled={disabled}
      role={checked === undefined ? 'button' : 'radio'}
      aria-checked={checked}
      aria-disabled={disabled}
      // Never wider than its container: long labels wrap instead of overflowing.
      style={{ minHeight, minWidth: limits.minTouch, maxWidth: '100%', flexShrink: 1, alignSelf: 'flex-start' }}
    >
      <Animated.View style={{ maxWidth: '100%', transform: [{ scale: scale.interpolate({ inputRange: [0, 1], outputRange: [1, 0.97] }) }] }}>
        <Animated.View
          style={{
            minHeight,
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: size === 'small' ? space.m : space.l,
            paddingVertical: space.s,
            borderRadius: radius.full,
            backgroundColor: disabled ? s['surface-sunken'] : mixColor(tint, rest, s[spec.pressed]),
          }}
        >
          <Text role="label" align="center" style={{ color: disabled ? s['ink-disabled'] : s[spec.ink] }}>
            {children}
          </Text>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}
