/**
 * Check Warm Cabin recommendations, or a measured page {w,h,pieces,texts}.
 *   npm run blocks:contrast
 *   npm run blocks:contrast -- page.json [--official]
 * A page may supply physical pixelsPerBlock and fontScale from its layout.
 */
import { readFileSync } from 'node:fs';
import { registerHooks, createRequire } from 'node:module';
import { BLOCK_TYPES } from '../src/blocks/catalog.ts';
import { allowedText, checkPack } from '../src/blocks/gate.ts';
import { art1, rect } from '../src/blocks/build.ts';
import { WARM_CABIN } from '../src/blocks/packs/warmCabin.ts';
import { WARM_CABIN_SHADER } from '../src/blocks/packs/warmCabinShader.ts';

const require = createRequire(import.meta.url);
globalThis.CanvasKit = await require('canvaskit-wasm')();
const headless = require('@shopify/react-native-skia/lib/commonjs/headless');
globalThis.blockCheckerSkia = { ...headless, ...headless.getSkiaExports() };
// Only the platform binding changes. Both drawing passes and pixel readback use production code.
const binding = 'export const {Skia, AlphaType, BlendMode, ColorType, FilterMode, MipmapMode, TileMode, processUniforms} = globalThis.blockCheckerSkia;';
const hook = registerHooks({ resolve(specifier, context, next) {
  if (specifier === '@shopify/react-native-skia') {
    return { url: 'data:text/javascript,' + encodeURIComponent(binding), shortCircuit: true };
  }
  return next(specifier, context);
} });
const { checkShaderContrast } = await import('../src/render/blocks/checkShaderContrast.ts');
hook.deregister();

const problems = [];
const source = process.argv.includes('--official') ? 'official' : 'authored';
const file = process.argv.slice(2).find(arg => !arg.startsWith('--'));
if (file) {
  const page = JSON.parse(readFileSync(file, 'utf8'));
  for (const piece of page.pieces) {
    if (piece.variant?.states) piece.variant.states = new Set(piece.variant.states);
  }
  problems.push(...checkShaderContrast(page, WARM_CABIN, WARM_CABIN_SHADER, source,
    page.pixelsPerBlock ?? 3, page.fontScale ?? 1));
} else {
  problems.push(...checkPack(WARM_CABIN).map(p => ({ ...p, severity: 'error' })));
  for (const type of BLOCK_TYPES) {
    for (const colour of type.colours) {
      const ref = type.id + ':' + colour;
      const names = allowedText(WARM_CABIN, ref);
      if (!names.length) continue;
      const backdrop = { id: '/backdrop', hash: WARM_CABIN.page.backdrop, x: 0, y: 0, depth: 'far',
        pageBackdrop: true,
        art: art1(rect(24, 24, WARM_CABIN.page.backdrop)) };
      const piece = { id: ref, hash: ref, x: 0, y: 0, art: art1(rect(24, 24, ref)) };
      // Interior colours are recommended for text; exposed rims are outside this sample.
      const texts = names.map(name => ({ node: ref, colour: name, text: name, x: 2, y: 2, w: 20, h: 20 }));
      const findings = checkShaderContrast({ w: 24, h: 24, pieces: [backdrop, piece], texts },
        WARM_CABIN, WARM_CABIN_SHADER, 'pack', 3);
      problems.push(...findings);
    }
  }
}
console.log(JSON.stringify(problems, null, 2));
if (problems.some(p => p.severity === 'error')) process.exitCode = 1;
