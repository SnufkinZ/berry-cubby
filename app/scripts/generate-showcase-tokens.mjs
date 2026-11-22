#!/usr/bin/env node
/**
 * Generates the token block of design/showcase.html from app/src/design/tokens.ts
 * (docs/ui/design_visual_system.md §3, §6.3.4). The block between the marker
 * comments is never edited by hand.
 *
 *   node scripts/generate-showcase-tokens.mjs          rewrite the block
 *   node scripts/generate-showcase-tokens.mjs --check  exit 1 if the block is stale
 *
 * Needs Node >= 22.18 (loads tokens.ts with built-in type stripping).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SHOWCASE = resolve(here, '../../design/showcase.html');
const BEGIN = '// <generated:tokens> from app/src/design/tokens.ts by app/scripts/generate-showcase-tokens.mjs; do not edit';
const END = '// </generated:tokens>';

const t = await import('../src/design/tokens.ts');

// Web-only fallbacks after the bundled family (the app uses the system font for CJK).
const WEB_FALLBACK = "system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
const bezier = (b) => `cubic-bezier(${b.join(',')})`;
const theme = t.defaultTheme;

const showcaseTokens = {
  palette: t.palette,
  semantic: theme.semantic,
  tint: theme.tint,
  herPalette: theme.herPalette,
  herRoom: theme.herRoom,
  font: {
    display: `'${t.fonts.display.family}', ${WEB_FALLBACK}`,
    body: `'${t.fonts.body.family}', ${WEB_FALLBACK}`,
  },
  type: Object.fromEntries(
    Object.entries(t.type).map(([role, s]) => [
      role,
      { font: s.font, size: s.size, weight: s.weight, lh: { en: s.lineHeight.latin, zh: s.lineHeight.cjk }, sizeClass: s.sizeClass },
    ]),
  ),
  space: t.space,
  radius: t.radius,
  shadow: t.shadow,
  motion: { quick: t.motion.quick, base: t.motion.base, gentle: t.motion.gentle, easeOut: bezier(t.motion.easeOut), spring: bezier(t.motion.spring) },
  animate: t.animate,
};

export const block = `${BEGIN}\nconst tokens = ${JSON.stringify(showcaseTokens, null, 2)};\n${END}`;

const html = readFileSync(SHOWCASE, 'utf8');
const start = html.indexOf(BEGIN);
const end = html.indexOf(END);
if (start < 0 || end < start) {
  console.error(`Markers not found in ${SHOWCASE}`);
  process.exit(2);
}
const next = html.slice(0, start) + block + html.slice(end + END.length);

if (process.argv.includes('--check')) {
  if (next !== html) {
    console.error('design/showcase.html token block is stale. Run: npm run tokens:showcase');
    process.exit(1);
  }
  console.log('showcase tokens up to date');
} else if (next !== html) {
  writeFileSync(SHOWCASE, next);
  console.log('showcase tokens regenerated');
} else {
  console.log('showcase tokens already up to date');
}
