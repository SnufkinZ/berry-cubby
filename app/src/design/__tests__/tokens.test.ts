import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { ALL_BACKGROUNDS, allowedUse, checkRequiredPairs, TEXT_COLORS } from '../contrast';
import { HER_PALETTES, limits, resolveTheme, ROOM_COLORS, SEMANTIC_TOKENS, themes, TINTS, type } from '../tokens';

const HEX = /^#[0-9A-F]{6}$/i;

describe.each(Object.entries(themes))('theme %s', (_name, source) => {
  const theme = resolveTheme(source);

  it('defines every semantic token, tint, her palette and room color (§6.3.3)', () => {
    expect(Object.keys(theme.semantic).sort()).toEqual([...SEMANTIC_TOKENS].sort());
    expect(Object.keys(theme.tint).sort()).toEqual([...TINTS].sort());
    expect(Object.keys(theme.herPalette).sort()).toEqual([...HER_PALETTES].sort());
    for (const mode of ['day', 'night'] as const) {
      expect(Object.keys(theme.herRoom[mode]).sort()).toEqual([...ROOM_COLORS].sort());
    }
  });

  it('uses opaque colors for every tint', () => {
    for (const t of TINTS) {
      expect(theme.tint[t].bg).toMatch(HEX);
      expect(theme.tint[t].ink).toMatch(HEX);
    }
  });

  it('passes every required default pair (§6.1.7) and control boundary (§6.1.2)', () => {
    const failures = checkRequiredPairs(theme)
      .filter((r) => !r.ok)
      .map((r) => `${r.fg} on ${r.bg}: ${r.ratio.toFixed(2)} < ${r.need}`);
    expect(failures).toEqual([]);
  });

  it('gives every text color on every background a computable use', () => {
    for (const fg of TEXT_COLORS) for (const bg of ALL_BACKGROUNDS) expect(allowedUse(theme, fg, bg)).toBeDefined();
  });
});

describe('text roles', () => {
  it('are at least the minimum text size (§6.1.5)', () => {
    for (const spec of Object.values(type)) expect(spec.size).toBeGreaterThanOrEqual(limits.minTextSize);
  });

  it('declare the WCAG size class matching their size and weight (§4.1)', () => {
    for (const [role, spec] of Object.entries(type)) {
      const large = spec.size >= 24 || (spec.size >= 18.66 && spec.weight >= 700);
      expect([role, spec.sizeClass]).toEqual([role, large ? 'large' : 'small']);
    }
  });

  it('give CJK at least as much line height as Latin', () => {
    for (const spec of Object.values(type)) expect(spec.lineHeight.cjk).toBeGreaterThanOrEqual(spec.lineHeight.latin);
  });
});

describe('showcase', () => {
  it('has a token block generated from tokens.ts (§6.3.4)', () => {
    const script = resolve(__dirname, '../../../scripts/generate-showcase-tokens.mjs');
    expect(() =>
      execFileSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', script, '--check'], { stdio: 'pipe' }),
    ).not.toThrow();
  });
});
