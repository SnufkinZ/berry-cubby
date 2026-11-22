import { useState, type ReactNode } from 'react';
import { Pressable, Text as RNText, type TextStyle } from 'react-native';

import { useT } from '../../i18n';
import { maxFontSizeMultiplier, useInheritedTint, useTheme, useTypography } from '../theme';
import { limits, type TextRole, type Theme, type Tint } from '../tokens';

export type InkColor = 'ink' | 'muted' | 'highlight' | 'success' | 'warning' | 'danger' | Tint;

export interface TextProps {
  role?: TextRole;
  /** Without a color, text uses the nearest tinted card's ink, else `ink` (§4.3). */
  color?: InkColor;
  /** Beyond this many lines the text truncates with an ellipsis; pressing shows the full text. */
  maxLines?: number;
  /** Exempt from contrast; her room only, static text only (§6.1.4). Enforced by the checker, not here. */
  decorative?: boolean;
  align?: 'start' | 'center' | 'end';
  children: ReactNode;
  style?: TextStyle;
}

const SEMANTIC_INK = {
  ink: 'ink',
  muted: 'ink-muted',
  highlight: 'accent-highlight',
  success: 'status-success',
  warning: 'status-warning',
  danger: 'status-danger',
} as const;

export function inkColor(theme: Theme, color: InkColor | undefined, inherited: Tint | null): string {
  if (color && color in SEMANTIC_INK) return theme.semantic[SEMANTIC_INK[color as keyof typeof SEMANTIC_INK]];
  if (color) return theme.tint[color as Tint].ink;
  return inherited ? theme.tint[inherited].ink : theme.semantic.ink;
}

export function Text({ role = 'body', color, maxLines, align = 'start', children, style }: TextProps) {
  const theme = useTheme();
  const inherited = useInheritedTint();
  const typo = useTypography(role);
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  // Logical alignment: 'auto' follows the writing direction; 'end' is its opposite.
  const end = typo.writingDirection === 'rtl' ? 'left' : 'right';
  const textAlign: TextStyle['textAlign'] = align === 'center' ? 'center' : align === 'end' ? end : 'auto';
  const node = (
    <RNText
      style={{ ...typo, color: inkColor(theme, color, inherited), textAlign, ...style }}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      numberOfLines={maxLines && !expanded ? maxLines : undefined}
      ellipsizeMode="tail"
      role={role === 'display' || role === 'title' || role === 'headline' ? 'heading' : undefined}
    >
      {children}
    </RNText>
  );
  if (!maxLines) return node;
  return (
    <Pressable
      onPress={() => setExpanded((e) => !e)}
      role="button"
      aria-expanded={expanded}
      accessibilityHint={t('common.full_text')}
      // The whole text is the tap target; it is at least 44 tall (§6.1.6).
      style={{ minHeight: limits.minTouch, justifyContent: 'center' }}
    >
      {node}
    </Pressable>
  );
}
