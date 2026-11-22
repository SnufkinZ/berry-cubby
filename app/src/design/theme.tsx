/**
 * Theme and text context for base components (docs/ui/design_visual_system.md §1, §4.3).
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react';

import { useDirection, useLocale } from '../i18n';
import { fontFor } from './typography';
import { limits, resolveTheme, themes, type as typeTokens, type TextRole, type Theme, type ThemeName, type Tint } from './tokens';

interface DesignContextValue {
  name: ThemeName;
  theme: Theme;
  /** Development-only text-size multiplier (gallery); the OS text size applies on top up to fontScaleMax. */
  devFontScale: number;
}

const resolvedThemes = Object.fromEntries(
  Object.entries(themes).map(([name, src]) => [name, resolveTheme(src)]),
) as Record<ThemeName, Theme>;

const DesignContext = createContext<DesignContextValue>({
  name: 'default',
  theme: resolvedThemes.default,
  devFontScale: 1,
});

/** Nearest tinted card, for text color inheritance. */
const TintContext = createContext<Tint | null>(null);

export function DesignProvider({
  theme = 'default',
  devFontScale = 1,
  children,
}: {
  theme?: ThemeName;
  devFontScale?: number;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ name: theme, theme: resolvedThemes[theme], devFontScale }), [theme, devFontScale]);
  return <DesignContext.Provider value={value}>{children}</DesignContext.Provider>;
}

export const useDesign = () => useContext(DesignContext);
export const useTheme = (): Theme => useContext(DesignContext).theme;

export function TintScope({ tint, children }: { tint: Tint | null; children: ReactNode }) {
  return <TintContext.Provider value={tint}>{children}</TintContext.Provider>;
}
export const useInheritedTint = () => useContext(TintContext);

/** Typography for a role in the current script (line height keyed by script; 'other' uses latin). */
export function useTypography(role: TextRole) {
  const { script } = useLocale();
  const { devFontScale } = useDesign();
  const direction = useDirection();
  const spec = typeTokens[role];
  const lh = script === 'cjk' ? spec.lineHeight.cjk : spec.lineHeight.latin;
  return {
    fontSize: spec.size * devFontScale,
    lineHeight: lh * devFontScale,
    ...fontFor(spec, script),
    writingDirection: direction,
  } as const;
}

export const maxFontSizeMultiplier = limits.fontScaleMax;
