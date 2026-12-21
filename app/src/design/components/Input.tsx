import { useState } from 'react';
import { Animated, TextInput, View } from 'react-native';

import { mixColor, usePop, useTransition } from '../motion';
import { maxFontSizeMultiplier, useTheme, useTypography } from '../theme';
import { radius, space } from '../tokens';
import { Text } from './Text';

export interface InputProps {
  label: string;
  placeholder?: string;
  error?: string;
  /** `secret`: masked, no autocorrect or autofill (API keys). */
  kind?: 'text' | 'number' | 'money' | 'secret';
  disabled?: boolean;
  value?: string;
  onChangeText?: (v: string) => void;
  /** A long text: a field this high that scrolls inside. Return breaks the line. */
  height?: number;
  /** The keyboard's submit key was pressed. */
  onSubmit?: () => void;
}

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);

function ErrorMessage({ text }: { text: string }) {
  const appear = usePop(text);
  return (
    <Animated.View
      style={{
        opacity: appear,
        transform: [{ translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [-4, 0] }) }],
      }}
    >
      <Text role="caption" color="danger">
        {text}
      </Text>
    </Animated.View>
  );
}

export function Input({ label, placeholder, error, kind = 'text', disabled = false, value, onChangeText, height, onSubmit }: InputProps) {
  const s = useTheme().semantic;
  const typo = useTypography('body');
  const [focused, setFocused] = useState(false);
  const focus = useTransition(focused ? 1 : 0, 'quick');
  const borderColor = error ? s['status-danger'] : mixColor(focus, s['control-border'], s.focus);
  const backgroundColor = error ? s['status-danger-soft'] : mixColor(focus, s['surface-sunken'], s['surface-raised']);
  return (
    <View style={{ gap: space.xs }}>
      <Text role="label" color="muted">
        {label}
      </Text>
      <AnimatedTextInput
        aria-label={label}
        aria-invalid={!!error}
        placeholder={placeholder}
        placeholderTextColor={s['ink-muted']}
        editable={!disabled}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        multiline={height !== undefined}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType={kind === 'text' || kind === 'secret' ? 'default' : 'decimal-pad'}
        secureTextEntry={kind === 'secret'}
        autoCapitalize={kind === 'secret' ? 'none' : undefined}
        autoCorrect={kind === 'secret' ? false : undefined}
        autoComplete={kind === 'secret' ? 'off' : undefined}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        style={{
          ...typo,
          color: disabled ? s['ink-disabled'] : s.ink,
          minHeight: 48,
          ...(height !== undefined && { height, textAlignVertical: 'top' as const }),
          paddingHorizontal: space.m,
          paddingVertical: space.s,
          borderRadius: radius.m,
          borderWidth: focused && !error ? 2 : 1.5,
          borderColor,
          backgroundColor,
        }}
      />
      {error ? <ErrorMessage text={error} /> : null}
    </View>
  );
}
