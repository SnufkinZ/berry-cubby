/**
 * The light on her (docs/ui/design_world_engine.md §5.6): the same that falls on the wall behind her, so
 * a lamp she walks past lights her up. It is worked out once for a few points of each place, on the JS
 * thread; the UI thread only looks up where she is. She never gets darker than she can be seen.
 */
import { centreLighting } from '../blocks/centreLight';
import type { ShaderScene, skyAt } from '../blocks/shaderBuffers';
import type { ShaderPack } from '../blocks/types';
import { breathe } from './painter';
import { lump } from './products';
import { clamp, mix } from './springs';

/** Blocks between two points, about. */
const EVERY = 26;
/** Light by points of a page, row by row, as red, green and blue; `w`, `h`: the page, in blocks. */
export interface Glow { w: number; h: number; cols: number; rows: number; rgb: number[] }

export async function glowOf(scene: ShaderScene, shader: ShaderPack, sky: ReturnType<typeof skyAt>, stopped: () => boolean): Promise<Glow | null> {
  const { w, h } = scene, cols = Math.max(2, Math.round(w / EVERY)), rows = Math.max(2, Math.round(h / EVERY)), rgb: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) rgb.push(...lump('light', () => centreLighting(scene, shader, sky, ((col + 0.5) * w) / cols, ((row + 0.5) * h) / rows)));
    await breathe();
    if (stopped()) return null;
  }
  return { w, h, cols, rows, rgb };
}

/** At a point of the page, in blocks. */
export function glowAt({ w, h, cols, rows, rgb }: Glow, x: number, y: number): number[] {
  'worklet';
  const col = clamp((x / w) * cols - 0.5, 0, cols - 1), row = clamp((y / h) * rows - 0.5, 0, rows - 1);
  const left = Math.floor(col), top = Math.floor(row), right = Math.min(cols - 1, left + 1), low = Math.min(rows - 1, top + 1);
  const at = (c: number, r: number, i: number) => rgb[3 * (r * cols + c) + i];
  return [0, 1, 2].map((i) => mix(mix(at(left, top, i), at(right, top, i), col - left), mix(at(left, low, i), at(right, low, i), col - left), row - top));
}

/** She is never darker than this, and then only a little in the colour of the night. */
const LEAST = 0.95, TINGE = 0.2;
/** What her colours are multiplied with in this light. `lightest`: of her colours, which must not burn out. */
export function onHerself(light: readonly number[], lightest: number, shoulder: number): number[] {
  'worklet';
  const bright = Math.max(1e-3, 0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2]);
  // From dark to light without a step: what is missing to the least is made up for.
  const lift = Math.max(bright, LEAST) / bright, dark = clamp((LEAST - bright) / LEAST, 0, 1);
  const own = light.map((v) => mix(v * lift, Math.max(bright, LEAST), dark * (1 - TINGE)));
  const peak = Math.max(...own) * lightest, range = 1 - shoulder;
  const gain = peak > shoulder ? (shoulder + range * (1 - Math.exp(-(peak - shoulder) / range))) / peak : 1;
  return own.map((v) => v * gain);
}
