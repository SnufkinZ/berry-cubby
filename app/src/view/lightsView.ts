/**
 * The page's lights in her view (block world §5.9.5, design_her_view §4.2):
 * each emitting piece with the light it gives, as the shader resolves it,
 * and whether it is one of the lights the page computes or only glows.
 */
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import { resolveLight, type LightSpec } from '../blocks/lightSpec';
import type { ShaderPack } from '../blocks/types';

/** The lights computed per page (§5.9.1); the rest only glow. */
export const COMPUTED_LIGHTS = 4;

interface Emitting {
  id: string;
  x: number;
  y: number;
  raster: { w: number; h: number; offset: { x: number; y: number }; cells: readonly ({ light: number } | null | undefined)[] };
}

/** One line per light, nearest the top of the page first, as the shader picks them. */
export function lightLines(pieces: readonly Emitting[], spec: (id: string) => LightSpec | undefined, screenRows: number,
  pack: Pick<ShaderPack, 'reach' | 'lightLimits'> = WARM_CABIN_SHADER): string[] {
  const found = pieces.flatMap(p => {
    let sx = 0, sy = 0, count = 0, radius = 0;
    p.raster.cells.forEach((c, i) => {
      if (!c?.light) return;
      count++;
      sx += (i % p.raster.w) + 0.5;
      sy += Math.floor(i / p.raster.w) + 0.5;
      radius = Math.max(radius, c.light);
    });
    if (!count) return [];
    const x = p.x + p.raster.offset.x + sx / count, y = p.y + p.raster.offset.y + sy / count;
    return [{ id: p.id, x, y, light: resolveLight(spec(p.id), radius, pack), set: !!spec(p.id) }];
  });
  // As the shader picks: nearest the visible area (the top of the page at rest) first.
  const away = (l: { y: number }) => Math.max(0, l.y - screenRows);
  found.sort((a, b) => away(a) - away(b));
  return found.map((l, i) => {
    const r = l.light;
    const shape = r.shape === 'spot' ? `spot aim ${Math.round(r.aim)}° cone ${Math.round(r.cone)}° edge ${r.edge}` : r.shape;
    const values = `${shape}, reach ${Math.round(r.reach)}, core ${r.core}, falloff ${r.falloff}, strength ${r.strength}`;
    const at = `${Math.round(l.x)},${Math.round(l.y)}`;
    const state = i < COMPUTED_LIGHTS ? 'lights the page' : `only glows: past the ${COMPUTED_LIGHTS} lights a page computes`;
    return `light ${l.id} at ${at}: ${values}${l.set ? '' : ' (its blocks\' own light)'}; ${state}`;
  });
}
