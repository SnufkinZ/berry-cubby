/**
 * The page's lights in her view (block world §5.9.5, design_her_view §4.2):
 * each emitting piece with the light it gives, as the shader resolves it,
 * and whether it is one of the lights the page computes or only glows.
 */
import { WARM_CABIN_SHADER } from '../blocks/packs/warmCabinShader';
import { COMPUTED_LIGHTS, pickLights, resolveLight, type LightSpec } from '../blocks/lightSpec';
import type { ShaderPack } from '../blocks/types';

interface Emitting {
  id: string;
  x: number;
  y: number;
  raster: { w: number; h: number; offset: { x: number; y: number }; cells: readonly ({ light: number } | null | undefined)[] };
}

/** One line per light, in page order, and whether the shader computes it. */
export function lightLines(pieces: readonly Emitting[], spec: (id: string) => LightSpec | undefined, pageWidth: number, screenRows: number,
  pack: Pick<ShaderPack, 'reach' | 'lightLimits'> = WARM_CABIN_SHADER): string[] {
  const found = pieces.flatMap(p => {
    let sx = 0, sy = 0, count = 0, radius = 0;
    const ox = p.x + p.raster.offset.x, oy = p.y + p.raster.offset.y;
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    p.raster.cells.forEach((c, i) => {
      if (!c?.light) return;
      count++;
      const cx = ox + (i % p.raster.w) + 0.5, cy = oy + Math.floor(i / p.raster.w) + 0.5;
      sx += cx;
      sy += cy;
      box.x0 = Math.min(box.x0, cx); box.y0 = Math.min(box.y0, cy);
      box.x1 = Math.max(box.x1, cx); box.y1 = Math.max(box.y1, cy);
      radius = Math.max(radius, c.light);
    });
    if (!count) return [];
    return [{ id: p.id, x: sx / count, y: sy / count, box, light: resolveLight(spec(p.id), radius, pack), set: !!spec(p.id) }];
  });
  // As the shader picks, with the page at rest at its top (block world §5.9.1).
  const lit = new Set(pickLights(found, { x: 0, y: 0, w: pageWidth, h: screenRows }));
  return found.map(l => {
    const r = l.light;
    const shape = r.shape === 'spot' ? `spot aim ${Math.round(r.aim)}° cone ${Math.round(r.cone)}° edge ${r.edge}` : r.shape;
    const values = `${shape}, reach ${Math.round(r.reach)}, core ${r.core}, falloff ${r.falloff}, strength ${r.strength}`;
    const at = `${Math.round(l.x)},${Math.round(l.y)}`;
    const state = lit.has(l) ? 'lights the page' : `only glows: past the ${COMPUTED_LIGHTS} lights a page computes`;
    return `light ${l.id} at ${at}: ${values}${l.set ? '' : ' (its blocks\' own light)'}; ${state}`;
  });
}
