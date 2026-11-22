/**
 * Contrast by outcome (docs/ui/design_visual_system.md §6.1).
 * Pure functions over a resolved theme; used by tests now and by the checker later.
 */
import { limits, SURFACES, TINTS, type SemanticToken, type SizeClass, type Theme, type Tint } from './tokens';

/** WCAG relative luminance of an opaque #RRGGBB color. */
export function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`Contrast needs an opaque #RRGGBB color, got ${hex}`);
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/** Required ratio for text of a size class (§6.1.1). */
export const requiredForText = (c: SizeClass): number => (c === 'large' ? limits.contrastLarge : limits.contrastSmall);

/** A color or background reference: a semantic token, or `tint:<name>` (its bg) / `tint:<name>.ink`. */
export type ColorRef = SemanticToken | `tint:${Tint}` | `tint:${Tint}.ink`;

export function resolveRef(theme: Theme, ref: ColorRef): string {
  if (ref.startsWith('tint:')) {
    const [name, part] = ref.slice(5).split('.') as [Tint, 'ink' | undefined];
    return part === 'ink' ? theme.tint[name].ink : theme.tint[name].bg;
  }
  return theme.semantic[ref as SemanticToken];
}

export interface RequiredPair {
  fg: ColorRef;
  bg: ColorRef;
  need: number;
  kind: 'text' | 'control';
}

export const ALL_BACKGROUNDS: ColorRef[] = [...SURFACES, ...TINTS.map((t) => `tint:${t}` as const)];

/** Every text color she can pick (InkColor, §4.3) as a reference. */
export const TEXT_COLORS: ColorRef[] = [
  'ink', 'ink-muted', 'accent-highlight', 'status-success', 'status-warning', 'status-danger',
  ...TINTS.map((t) => `tint:${t}.ink` as const),
];

/** The defaults that must pass in every theme (§6.1.7) and the control boundaries (§6.1.2). */
export function requiredPairs(): RequiredPair[] {
  const text = (fg: ColorRef, bg: ColorRef): RequiredPair => ({ fg, bg, need: limits.contrastSmall, kind: 'text' });
  const control = (fg: ColorRef, bg: ColorRef): RequiredPair => ({ fg, bg, need: limits.contrastControl, kind: 'control' });
  return [
    ...TINTS.map((t) => text(`tint:${t}.ink`, `tint:${t}`)),
    ...(['ink', 'ink-muted'] as const).flatMap((fg) => ALL_BACKGROUNDS.map((bg) => text(fg, bg))),
    text('ink-on-accent', 'action-primary'),
    text('ink-on-accent', 'accent-highlight'),
    text('action-soft-ink', 'action-soft'),
    text('status-danger', 'status-danger-soft'),
    ...(['control-border', 'focus', 'action-primary'] as const).flatMap((fg) => ALL_BACKGROUNDS.map((bg) => control(fg, bg))),
  ];
}

export interface PairResult extends RequiredPair {
  ratio: number;
  ok: boolean;
}

export function checkRequiredPairs(theme: Theme): PairResult[] {
  return requiredPairs().map((p) => {
    const ratio = contrastRatio(resolveRef(theme, p.fg), resolveRef(theme, p.bg));
    return { ...p, ratio, ok: ratio >= p.need };
  });
}

/** What a text color on a background is allowed for: both size classes, large only, or decorative only. */
export function allowedUse(theme: Theme, fg: ColorRef, bg: ColorRef): 'small+large' | 'large' | 'decorative' {
  const r = contrastRatio(resolveRef(theme, fg), resolveRef(theme, bg));
  if (r >= limits.contrastSmall) return 'small+large';
  if (r >= limits.contrastLarge) return 'large';
  return 'decorative';
}
