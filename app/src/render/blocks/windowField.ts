import type { ShaderScene, ShaderTile } from '../../blocks/shaderBuffers.ts';
import type { WindowLightOptions } from '../../blocks/types';
import type { windowSkyAt } from '../../blocks/windowLightSky.ts';

type Sky = ReturnType<typeof windowSkyAt>;
type TileMask = { id: number; cells: Uint8Array; opening: boolean };
export type WindowField = { pixels: Uint8Array; width: number; height: number; active: boolean };

/** One material-independent optical field per distinct set of openings and occluders.
 * Colour-only animation phases share the field, including water and lamp flicker. */
export function makeWindowFields(sky: Sky, options: WindowLightOptions) {
  const seen = new WeakMap<ShaderTile, TileMask>();
  const shapes = new Map<string, TileMask>();
  const fields = new Map<string, WindowField>();
  function mask(tile: ShaderTile) {
    const previous = seen.get(tile);
    if (previous) return previous;
    const cells = new Uint8Array(tile.w * tile.h * 3);
    const [, geometry, optics] = tile.buffers;
    let opening = false;
    for (let i = 0; i < tile.w * tile.h; i++) {
      const code = optics[i * 4];
      const state = Math.floor(code / 27) % 4;
      cells[3 * i] = state >= 2 ? 255 - optics[4 * i + 1] : 0;
      opening ||= cells[3 * i] > 0;
      cells[3 * i + 1] = code % 3 + (Math.floor(code / 9) % 3 === 0 ? 4 : 0);
      cells[3 * i + 2] = geometry[4 * i + 1];
    }
    const key = String.fromCharCode(...cells);
    const shape = shapes.get(key) ?? { id: shapes.size, cells, opening };
    shapes.set(key, shape);
    seen.set(tile, shape);
    return shape;
  }
  return (scene: ShaderScene) => {
    const masks = sky.daylight > 0 && sky.sun[2] > 0 && options.strength > 0 ? scene.tiles.map(mask) : [];
    if (!masks.some(m => m.opening)) {
      const key = 'empty:' + scene.w + ':' + scene.h;
      let empty = fields.get(key);
      if (!empty) {
        empty = { width: scene.w, height: scene.h, pixels: new Uint8Array(scene.w * scene.h * 4), active: false };
        fields.set(key, empty);
      }
      return empty;
    }
    const layout = scene.tiles.map((tile, i) => [tile.x, tile.y, tile.w, tile.h, masks[i].id].join(':'));
    const key = [scene.w, scene.h, ...layout].join(',');
    let field = fields.get(key);
    if (!field) {
      const cells = new Uint8Array(scene.w * scene.h * 3);
      for (const [i, tile] of scene.tiles.entries()) {
        const bytes = masks[i].cells;
        for (let row = 0; row < tile.h; row++) {
          cells.set(bytes.subarray(row * tile.w * 3, (row + 1) * tile.w * 3), 3 * ((tile.y + row) * scene.w + tile.x));
        }
      }
      field = projectWindow(cells, scene.w, scene.h, sky, options);
      fields.set(key, field);
    }
    return field;
  };
}

// Separable Gaussian, truncated at the page boundary so light outside stays outside.
export function blur(data: Float32Array, w: number, h: number, sigma: number, cutoff = 2) {
  if (sigma < 0.1) return data;
  const radius = Math.ceil(cutoff * sigma);
  const kernel = Array.from({ length: radius + 1 }, (_, i) => Math.exp(-0.5 * (i / sigma) ** 2));
  const sum = 2 * kernel.reduce((a, b) => a + b, 0) - kernel[0];
  const mid = new Float32Array(data.length);
  const out = new Float32Array(data.length);
  // Farther than the kernel from anything there is nothing, and most of a page is that far from its window's light.
  let left = w, right = -1, top = h, bottom = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x] !== 0) {
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    bottom = y;
  }
  const x0 = Math.max(0, left - radius), x1 = Math.min(w, right + radius + 1), y0 = Math.max(0, top - radius), y1 = Math.min(h, bottom + radius + 1);
  for (let y = top; y <= bottom; y++) for (let x = x0; x < x1; x++) {
    const i = y * w + x;
    let v = data[i] * kernel[0];
    for (let k = 1; k <= radius; k++) v += kernel[k] * ((x >= k ? data[i - k] : 0) + (x + k < w ? data[i + k] : 0));
    mid[i] = v / sum;
  }
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * w + x;
    let v = mid[i] * kernel[0];
    for (let k = 1; k <= radius; k++) v += kernel[k] * ((y >= k ? mid[i - k * w] : 0) + (y + k < h ? mid[i + k * w] : 0));
    out[i] = v / sum;
  }
  return out;
}

function projectWindow(cells: Uint8Array, w: number, h: number, sky: Sky, options: WindowLightOptions): WindowField {
  const n = w * h;
  const pixels = new Uint8Array(4 * n);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const result = { pixels, width: w, height: h, active: true };
  if (!sky.daylight || sky.sun[2] <= 0) return result;

  const air = new Float32Array(n);
  const land = new Float32Array(n);
  const sources = new Float32Array(n);

  // Horizontal displacement distinguishes 09/15 from the steep noon:
  // altitude alone made their columns almost as short and faint as noon.
  const oblique = Math.min(1, Math.abs(sky.sun[0]) / 0.83) ** 0.8;
  const decay = options.length * (84 / 46) * (0.13 + 0.87 * oblique);
  const reach = Math.hypot(w, h);
  const power = options.strength * Math.min(1, 1.85 * sky.daylight)
    * (0.30 + 0.98 * oblique);
  const hyp = Math.hypot(sky.sun[0], sky.sun[1]);
  const dx = -sky.sun[0] / hyp;
  const dy = -sky.sun[1] / hyp;
  if (dy <= 0 || decay <= 0) return result;

  function deposit(field: Float32Array, x: number, row: number, value: number) {
    const left = Math.floor(x);
    const f = x - left;
    if (left >= 0 && left < w) field[row * w + left] += (1 - f) * value;
    if (left + 1 >= 0 && left + 1 < w) field[row * w + left + 1] += f * value;
  }

  // Each contiguous vertical aperture segment emits across its lower face. Following
  // each visible column preserves a narrow mullion all the way along the shaft,
  // unlike averaging the entire projected window into one solid quadrilateral.
  for (let x = 0; x < w; x++) {
    let start = -1;
    let transmission = 0;
    for (let y = 0; y <= h; y++) {
      const t = y < h ? cells[3 * (y * w + x)] / 255 : 0;
      if (t > 0) {
        if (start < 0) start = y;
        transmission += t;
        sources[y * w + x] = t;
        continue;
      }
      if (start < 0) continue;
      const height = y - start;
      const flux = (transmission / height) * Math.min(1, 0.25 + height / 10);
      const origin = y - 0.25 - Math.min(2.5, 0.2 * height);
      const end = h - 1;
      let hit = Infinity;
      let stop = reach;
      let lastHeight = -1;
      for (let row = y + 1; row <= end; row++) {
        const d = (row - origin) / dy;
        const col = Math.round(x + d * dx);
        if (col < 0 || col >= w) break;
        const i = 3 * (row * w + col);
        const solid = cells[i + 1] >= 4;
        if (d > 3 && solid && cells[i + 1] % 4 === 2) {
          hit = d;
          stop = d;
          break;
        }
        if (d > 5 && solid && lastHeight >= 0 && cells[i + 2] > lastHeight)
          hit = Math.min(hit, d);
        lastHeight = cells[i + 2];
      }
      const penumbra = Math.max(0.001, 3.5 * options.softness);
      for (let row = Math.max(0, Math.ceil(origin)); row <= end; row++) {
        const d = (row - origin) / dy;
        if (d > stop) break;
        const col = x + dx * d;
        if (col <= -1 || col >= w) break;
        const near = Math.min(1, 0.22 + d / 3);
        const attenuation = Math.exp(-d / decay);
        deposit(air, col, row, flux * near * attenuation);
        const falloff = Math.exp(-0.5 * ((d - hit) / penumbra) ** 2);
        const receiver = cells[3 * (row * w + Math.min(w - 1, Math.max(0, Math.round(col)))) + 1];
        const surface = attenuation * ((receiver >= 4 ? 0.40 : 0) + 0.96 * falloff);
        deposit(land, col, row, flux * surface);
      }
      start = -1;
      transmission = 0;
    }
  }

  const beams = blur(air, w, h, 0.54 * options.softness);
  const pool = blur(land, w, h, 1.30 * options.softness);
  for (let i = 0; i < n; i++)
    sources[i] = (2.8 * 1.28) * sources[i] + 0.68 * pool[i];
  const bounce = blur(sources, w, h, 5);
  for (let i = 0; i < n; i++) {
    const near = cells[i * 3 + 1] === 6;
    pixels[4 * i] = Math.round(255 * Math.min(1, power * options.scatter * beams[i] * (near ? 0.16 : 1)));
    pixels[4 * i + 1] = Math.round(255 * Math.min(1, power * options.pool * pool[i]));
    pixels[4 * i + 2] = Math.round(255 * Math.min(1, power * options.spill * bounce[i]));
  }
  return result;
}
