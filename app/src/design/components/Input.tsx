import { useState } from 'react';
import { TextInput, View } from 'react-native';

import { maxFontSizeMultiplier, useTheme, useTypography } from '../theme';
import { radius, space } from '../tokens';
import { Text } from './Text';

export interface InputProps {
  label: string;
  placeholder?: string;
  error?: string;
  kind?: 'text' | 'number' | 'money';
  disabled?: boolean;
  value?: string;
  onChangeText?: (v: string) => void;
}

export function Input({ label, placeholder, error, kind = 'text', disabled = false, value, onChangeText }: InputProps) {
  const s = useTheme().semantic;
  const typo = useTypography('body');
  const [focused, setFocused] = useState(false);
  const borderColor = error ? s['status-danger'] : focused ? s.focus : s['control-border'];
  const backgroundColor = error ? s['status-danger-soft'] : focused ? s['surface-raised'] : s['surface-sunken'];
  return (
    <View style={{ gap: space.xs }}>
      <Text role="label" color="muted">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={s['ink-muted']}
        editable={!disabled}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType={kind === 'text' ? 'default' : 'decimal-pad'}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        style={{
          ...typo,
          color: disabled ? s['ink-disabled'] : s.ink,
          minHeight: 48,
          paddingHorizontal: space.m,
          paddingVertical: space.s,
          borderRadius: radius.m,
          borderWidth: focused && !error ? 2 : 1.5,
          borderColor,
          backgroundColor,
        }}
      />
      {error ? (
        <Text role="caption" color="danger">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
