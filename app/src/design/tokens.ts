/**
 * The single source of design tokens (docs/ui/design_visual_system.md §4.1).
 *
 * Token NAMES are a stable interface: once shipped they may be added but never
 * renamed or removed (§6.3). Token VALUES belong to a theme.
 *
 * This file must stay plain, self-contained TypeScript (no imports, no enums):
 * scripts/generate-showcase-tokens.mjs loads it directly with Node.
 */

// ─── Base tokens: the palette (components never reference these) ───────────

export const palette = {
  cream: { 50: '#FFFCF7', 100: '#F7F1E6', 200: '#EEE3D1', 300: '#DFCDB2' },
  lavender: { 100: '#EFE4F5', 200: '#E0CDEC', 300: '#C7A9DD', 500: '#8A66AE', 600: '#7A52A3', 700: '#5F3D84' },
  berry: { 100: '#FFE4E8', 200: '#FFC5CE', 400: '#F2768C', 500: '#E5506D', 600: '#B8344F' },
  leaf: { 100: '#E0F2E4', 400: '#6DBE8A', 600: '#2A7347' },
  sky: { 100: '#E1EEFA', 400: '#7DAEE0', 600: '#2F6BA8' },
  honey: { 100: '#FFF1CF', 400: '#F2C14E', 600: '#8F6400' },
  tomato: { 100: '#FDE3DC', 600: '#B93A1F' },
  ink: { 400: '#93829F', 600: '#6E5B7A', 900: '#3B2A47' },
} as const;

type Palette = typeof palette;
/** A palette reference such as 'cream.100'. */
export type PaletteRef = { [F in keyof Palette]: `${F}.${keyof Palette[F] & number}` }[keyof Palette];
/** A palette reference or a literal CSS color ('#FFFFFF', 'rgba(...)'). */
export type ColorValue = PaletteRef | `#${string}` | `rgba(${string})` | 'transparent';

// ─── Token names (the stable interface) ────────────────────────────────────

export const SEMANTIC_TOKENS = [
  'surface-page', 'surface-raised', 'surface-sunken',
  'ink', 'ink-muted', 'ink-disabled', 'ink-on-accent',
  'line', 'control-border',
  'action-primary', 'action-primary-pressed',
  'action-soft', 'action-soft-pressed', 'action-soft-ink',
  'focus',
  'accent-highlight', 'accent-her',
  'status-success', 'status-warning', 'status-danger', 'status-danger-soft',
] as const;
export type SemanticToken = (typeof SEMANTIC_TOKENS)[number];

export const TINTS = ['lavender', 'berry', 'leaf', 'sky', 'honey', 'cream'] as const;
export type Tint = (typeof TINTS)[number];

export const HER_PALETTES = ['sunny', 'dreamy', 'fresh'] as const;
export type HerPalette = (typeof HER_PALETTES)[number];

export const SURFACES = ['surface-page', 'surface-raised', 'surface-sunken'] as const;
export type Surface = (typeof SURFACES)[number];

export const ROOM_COLORS = ['bg', 'wall', 'paper', 'ink', 'floor', 'glow'] as const;
export type RoomColor = (typeof ROOM_COLORS)[number];

// ─── Themes (skins) ────────────────────────────────────────────────────────

/** One complete set of values. Every theme defines every name (§6.3.3). */
export interface ThemeSource<C = ColorValue> {
  semantic: Record<SemanticToken, C>;
  tint: Record<Tint, { bg: C; ink: C }>;
  herPalette: Record<HerPalette, { a: C; b: C }>;
  /** Her room only: day and night colors; night runs from `from` to `to` (her local hour). */
  herRoom: { day: Record<RoomColor, C>; night: Record<RoomColor, C>; nightHours: { from: number; to: number } };
}

export type Theme = ThemeSource<string>;

export const defaultTheme: ThemeSource = {
  semantic: {
    'surface-page': 'cream.100',
    'surface-raised': 'cream.50',
    'surface-sunken': 'cream.200',
    'ink': 'ink.900',
    'ink-muted': 'ink.600',
    'ink-disabled': 'ink.400',
    'ink-on-accent': '#FFFFFF',
    'line': 'rgba(59,42,71,0.12)',
    'control-border': 'lavender.500',
    'action-primary': 'lavender.600',
    'action-primary-pressed': 'lavender.700',
    'action-soft': 'lavender.100',
    'action-soft-pressed': 'lavender.200',
    'action-soft-ink': 'lavender.700',
    'focus': 'lavender.500',
    'accent-highlight': 'berry.600',
    'accent-her': 'berry.400',
    'status-success': 'leaf.600',
    'status-warning': 'honey.600',
    'status-danger': 'tomato.600',
    'status-danger-soft': 'tomato.100',
  },
  tint: {
    lavender: { bg: 'lavender.100', ink: 'lavender.700' },
    berry: { bg: 'berry.100', ink: 'berry.600' },
    leaf: { bg: 'leaf.100', ink: 'leaf.600' },
    sky: { bg: 'sky.100', ink: 'sky.600' },
    honey: { bg: 'honey.100', ink: 'honey.600' },
    cream: { bg: 'cream.200', ink: 'ink.900' },
  },
  herPalette: {
    sunny: { a: 'honey.400', b: 'berry.200' },
    dreamy: { a: 'lavender.300', b: 'sky.100' },
    fresh: { a: 'leaf.400', b: 'leaf.100' },
  },
  herRoom: {
    day: { bg: 'cream.100', wall: 'cream.50', paper: '#FFFFFF', ink: 'ink.900', floor: 'cream.200', glow: 'transparent' },
    night: { bg: '#2A2139', wall: '#33294A', paper: '#41355C', ink: '#F3EAF7', floor: '#241C31', glow: 'rgba(255,214,140,0.55)' },
    nightHours: { from: 19, to: 6 },
  },
};

/** All shipped themes. Dark mode and style packs are added here (§8). */
export const themes = { default: defaultTheme } as const;
export type ThemeName = keyof typeof themes;

/** Resolve a palette reference to its hex value; literal colors pass through. */
export function resolveColor(value: string): string {
  const m = /^([a-z]+)\.(\d+)$/.exec(value);
  if (!m) return value;
  const family = (palette as Record<string, Record<string, string>>)[m[1]];
  const hex = family?.[m[2]];
  if (!hex) throw new Error(`Unknown palette reference: ${value}`);
  return hex;
}

const mapValues = <K extends string, V, R>(o: Record<K, V>, f: (v: V) => R): Record<K, R> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v as V)])) as Record<K, R>;

/** A theme with every reference resolved to a concrete color. */
export function resolveTheme(src: ThemeSource): Theme {
  return {
    semantic: mapValues(src.semantic, resolveColor),
    tint: mapValues(src.tint, (t) => ({ bg: resolveColor(t.bg), ink: resolveColor(t.ink) })),
    herPalette: mapValues(src.herPalette, (p) => ({ a: resolveColor(p.a), b: resolveColor(p.b) })),
    herRoom: {
      day: mapValues(src.herRoom.day, resolveColor),
      night: mapValues(src.herRoom.night, resolveColor),
      nightHours: { ...src.herRoom.nightHours },
    },
  };
}

// ─── Typography ────────────────────────────────────────────────────────────

/** Scripts with their own typography values; 'other' falls back to 'latin' (§4.1). */
export type Script = 'latin' | 'cjk' | 'other';

export const TEXT_ROLES = ['display', 'title', 'headline', 'body', 'label', 'caption'] as const;
export type TextRole = (typeof TEXT_ROLES)[number];
export type FontRole = 'display' | 'body';
export type SizeClass = 'large' | 'small';

export interface TextRoleSpec {
  font: FontRole;
  size: number;
  weight: 500 | 600 | 700 | 800;
  lineHeight: { latin: number; cjk: number };
  sizeClass: SizeClass;
}

export const type: Record<TextRole, TextRoleSpec> = {
  display: { font: 'display', size: 32, weight: 600, lineHeight: { latin: 38, cjk: 42 }, sizeClass: 'large' },
  title: { font: 'display', size: 24, weight: 600, lineHeight: { latin: 30, cjk: 34 }, sizeClass: 'large' },
  headline: { font: 'body', size: 17, weight: 800, lineHeight: { latin: 24, cjk: 26 }, sizeClass: 'small' },
  body: { font: 'body', size: 16, weight: 500, lineHeight: { latin: 24, cjk: 26 }, sizeClass: 'small' },
  label: { font: 'body', size: 15, weight: 700, lineHeight: { latin: 20, cjk: 22 }, sizeClass: 'small' },
  caption: { font: 'body', size: 13, weight: 600, lineHeight: { latin: 18, cjk: 20 }, sizeClass: 'small' },
};

/**
 * Bundled fonts (latin script only). Each weight is a separately registered
 * family name, as loaded in src/design/fonts.ts.
 */
export const fonts = {
  display: { family: 'Fredoka', weights: { 500: 'Fredoka_500Medium', 600: 'Fredoka_600SemiBold' } },
  body: {
    family: 'Nunito',
    weights: { 400: 'Nunito_400Regular', 500: 'Nunito_500Medium', 600: 'Nunito_600SemiBold', 700: 'Nunito_700Bold', 800: 'Nunito_800ExtraBold' },
  },
} as const;

/** Scripts without bundled fonts use the system font; display-font roles use this weight. */
export const systemDisplayWeight = 700;

// ─── Other scales ──────────────────────────────────────────────────────────

export const space = { xs: 4, s: 8, m: 16, l: 24, xl: 32, xxl: 48 } as const;
export type Space = keyof typeof space;

export const radius = { s: 10, m: 16, l: 24, full: 999 } as const;
export type Radius = keyof typeof radius;

/** CSS box-shadow strings (React Native supports `boxShadow`). */
export const shadow = {
  none: 'none',
  s: '0 1px 2px rgba(59,42,71,0.06), 0 2px 8px rgba(59,42,71,0.06)',
  m: '0 4px 10px rgba(59,42,71,0.08), 0 10px 28px rgba(59,42,71,0.10)',
} as const;
export type Shadow = keyof typeof shadow;

export const motion = {
  quick: 120,
  base: 220,
  gentle: 420,
  easeOut: [0.2, 0.8, 0.2, 1] as const,
  spring: [0.34, 1.56, 0.64, 1] as const,
} as const;

/**
 * Navigation chrome (docs/ui/design_navigation.md §5.4–5.7): each fill is a
 * semantic color of the theme drawn at an opacity. `dock` sits over a
 * background blur; `dockSolid` replaces it where blur is unavailable or the
 * system asks for less transparency.
 */
export const chrome = {
  scrim: { color: 'ink', opacity: 0.72 },
  dock: { color: 'surface-raised', opacity: 0.78 },
  dockSolid: { color: 'surface-raised', opacity: 0.94 },
  button: { color: 'surface-raised', opacity: 0.88 },
} as const satisfies Record<string, { color: SemanticToken; opacity: number }>;
export type ChromeFill = keyof typeof chrome;

/** `#RRGGBB` at an opacity, as `rgba(...)`. */
export function withAlpha(hex: string, opacity: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${opacity})`;
}

/** Animation presets and where they may be used (§5). */
export const animate = { pop: 'all', sparkle: 'all', wiggle: 'her-room', float: 'her-room' } as const;
export type AnimatePreset = keyof typeof animate;

/** Readability limits (§6.1). */
export const limits = {
  fontScaleMax: 2.0,
  minTextSize: 13,
  minTouch: 44,
  contrastSmall: 4.5,
  contrastLarge: 3.0,
  contrastControl: 3.0,
} as const;
