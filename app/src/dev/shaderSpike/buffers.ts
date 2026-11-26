import { resolveRef } from '../../blocks/catalog';
import { WARM_CABIN as pack } from '../../blocks/packs/warmCabin';
import { makeSceneBuilder, type Piece } from '../../blocks/playback';
import type { MaterialStyle } from '../../blocks/types';
import { H, W } from './room';

function withoutLightMarks(style: MaterialStyle): MaterialStyle {
  const liquid = style.liquid;
  return {
    ...style,
    edges: { ...style.edges, bevel: 'none' },
    glare: undefined,
    liquid: liquid && { ...liquid, glint: undefined, foam: 0 },
  };
}

// Stage A caches include the art hash, not the pack. Keep the two variants separate.
const paintedBuilder = makeSceneBuilder(pack);
const cleanBuilder = makeSceneBuilder({
  ...pack,
  materials: Object.fromEntries(Object.entries(pack.materials).map(([id, style]) => [id, withoutLightMarks(style)])),
});
const still = { at: 0, ripple: 0, phase: 0, frames: {} };
const far = new Set(['sky', 'cloud', 'hills']);
const near = new Set(['desk', 'brass', 'foot', 'pot', 'fern', 'puddle', 'pool', 'lamp', 'lamp-cap', 'lamp-rod']);
const material = new Map<string, { cover: number; rgb: number }>();
const colour = (hex: string) => parseInt(hex.slice(1), 16);

function bitmap() {
  const bytes = new Uint8Array(W * H * 4);
  for (let i = 3; i < bytes.length; i += 4) bytes[i] = 255;
  return bytes;
}

function put(bytes: Uint8Array, i: number, value: number) {
  bytes[i] = value >> 16;
  bytes[i + 1] = value >> 8;
  bytes[i + 2] = value;
}

export const MAX_LIGHTS = 4;
export function buildBuffers(pieces: Piece[], paintedMarks = true) {
  const builder = paintedMarks ? paintedBuilder : cleanBuilder;
  const albedo = bitmap(), geometry = bitmap(), optics = bitmap(), backing = bitmap();
  const lights: number[][] = [], colours: number[][] = [];
  for (const piece of pieces) {
    const raster = builder.raster(piece, still);
    if (raster.unknown.length) throw new Error('Unknown material: ' + raster.unknown.join(', '));
    // Keep the original aperture transmission fixed across albedo comparisons.
    // The pane's visible glare and rim coverage can still disappear completely.
    const aperture = piece.id === 'pane';
    const referencePane = aperture ? paintedBuilder.raster(piece, still) : undefined;
    let sx = 0, sy = 0, sz = 0, count = 0, radius = 0, tint = 0;
    for (let j = 0; j < raster.cells.length; j++) {
      const cell = raster.cells[j];
      if (!cell) continue;
      const x = piece.x + raster.offset.x + j % raster.w;
      const y = piece.y + raster.offset.y + Math.floor(j / raster.w);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = (y * W + x) * 4;
      let mat = material.get(cell.ref);
      if (!mat) {
        const ref = resolveRef(cell.ref)!;
        const style = pack.materials[ref.type.id];
        const paint = style.colours[ref.colour];
        mat = {
          rgb: colour(paint.base), cover: cell.opacity === 'solid' ? 1 :
            paint.cover ?? style.cover ?? pack.glass[cell.opacity]
        };
        material.set(cell.ref, mat);
      }
      if (cell.beneath) put(backing, i, colour(cell.beneath.colour));
      else backing.set(albedo.subarray(i, i + 3), i);
      put(albedo, i, colour(cell.colour));
      geometry[i] = Math.min(255, geometry[i] + cell.height);
      // Transparent top layers transmit incident light. Keep the supporting solid relief.
      if (cell.opacity === 'solid') geometry[i + 1] = geometry[i];
      const surface = cell.surface === 'metal' ? 2 : cell.surface === 'glossy' ? 1 : 0;
      geometry[i + 2] = surface + (cell.light ? 4 : 0);

      const plane = aperture ? optics[i] % 4 : far.has(piece.id) ? 0 : near.has(piece.id) ? 2 : 1;
      const opacity = cell.opacity === 'mist' ? 2 : cell.opacity === 'glass' ? 1 : 0;
      optics[i] = plane + 4 * opacity + (cell.reflect ? 16 : 0) + (aperture ? 32 : 0);
      optics[i + 1] = Math.round((cell.opaque ? Math.max(0.52, mat.cover) : mat.cover) * 255);
      if (referencePane) {
        const cover = referencePane.cells[j]?.opaque ? Math.max(0.52, mat.cover) : mat.cover;
        optics[i + 2] = 255 - Math.round(cover * 255);
      }
      if (cell.light > 0) {
        sx += x + 0.5; sy += y + 0.5; sz += geometry[i]; count++;
        radius = Math.max(radius, cell.light); tint = mat.rgb;
      }
    }
    if (count && lights.length < MAX_LIGHTS) {
      // One finite source per emissive piece. The spike exaggerates the six-cell radius.
      lights.push([sx / count, sy / count, sz / count + 9, radius * (count > 5 ? 7 : 3)]);
      colours.push([((tint >> 16) & 255) / 255, ((tint >> 8) & 255) / 255, (tint & 255) / 255]);
    }
  }
  // Cache each reflecting column's first row for the shader's mirror lookup.
  for (let x = 0; x < W; x++) {
    let line = -1;
    for (let y = 0; y < H; y++) {
      const i = (y * W + x) * 4;
      if (optics[i] & 16) {
        if (line < 0) line = y;
        optics[i + 2] = line;
      } else line = -1;
    }
  }
  while (lights.length < MAX_LIGHTS) { lights.push([0, 0, 0, 0]); colours.push([0, 0, 0]); }
  return { bytes: [albedo, geometry, optics, backing], lights, colours };
}
