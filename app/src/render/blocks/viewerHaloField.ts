import type { ShaderScene, ShaderTile } from '../../blocks/shaderBuffers';
import type { ShaderPack, ViewerHaloOptions } from '../../blocks/types';
import { windowSkyAt } from '../../blocks/windowLightSky.ts';
import { pageDaylightField } from './pageDaylightField.ts';
import { blur, type WindowField } from './windowField.ts';

/** RGB is an additive, positive source colour. Rectangles are in page blocks. */
export interface ViewerHaloImage {
  x: number;
  y: number;
  width: number;
  height: number;
  pixels: Uint8Array;
  lampId?: string;
}
type Halos = { field: ViewerHaloImage | null; lamps: ViewerHaloImage[] };
type Sample = { x: number; y: number; rgb: number[] };
type Sky = ReturnType<typeof windowSkyAt>;
type Projection = ReturnType<typeof pageDaylightField>;
const sat = (v: number) => Math.max(0, Math.min(1, v));
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function coefficients(width: number, height: number, read: (x: number, y: number, i: number) => number[]) {
  const pixels = new Uint8Array(width * height * 4);
  let lit = false;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const rgb = read(x, y, i);
    for (let k = 0; k < 3; k++) pixels[4 * i + k] = Math.round(255 * sat(rgb[k]));
    pixels[4 * i + 3] = 255;
    lit ||= pixels[4 * i] + pixels[4 * i + 1] + pixels[4 * i + 2] > 0;
  }
  return lit ? pixels : null;
}

/** Omit zero-radiance texels from a screen-blended page image. A transparent border
 * preserves the complete bilinear footprint, including a halo touching a page edge. */
export function cropHalo(image: ViewerHaloImage): ViewerHaloImage | null {
  const { pixels, width, height } = image;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (!(pixels[i] || pixels[i + 1] || pixels[i + 2])) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (right < 0) return null;
  left = Math.max(0, left - 1);
  top = Math.max(0, top - 1);
  right = Math.min(width - 1, right + 1);
  bottom = Math.min(height - 1, bottom + 1);
  if (left === 0 && top === 0 && right === width - 1 && bottom === height - 1) return image;
  const w = right - left + 1, h = bottom - top + 1;
  const cropped = new Uint8Array(4 * w * h);
  for (let y = 0; y < h; y++) {
    const start = 4 * ((top + y) * width + left);
    cropped.set(pixels.subarray(start, start + 4 * w), 4 * y * w);
  }
  return { x: image.x + left, y: image.y + top, width: w, height: h, pixels: cropped };
}

// The halo is many blocks wide. Integrate source area on a two-block grid,
// blur there, then linearly reconstruct; the optical input still includes
// each original cell (including narrow mullions and a one-cell lamp wick).
function daylightHalo(scene: ShaderScene, field: WindowField, projection: Projection, sky: Sky,
  options: ViewerHaloOptions, leafShade: number): ViewerHaloImage | null {
  if (!sky.daylight || (!options.window && !options.pool)) return null;
  const width = Math.ceil(scene.w / 2), height = Math.ceil(scene.h / 2);
  const channels = () => Array.from({ length: 3 }, () => new Float32Array(width * height));
  const narrow = channels(), wide = channels();
  const lowSun = 1 - sat(sky.sun[2]);
  const paneBrightness = Math.min(1, 1.9 * sky.daylight) * (0.45 + 0.65 * lowSun);
  let energy = 0;
  for (const tile of scene.tiles) {
    const [albedo, , optics, backing] = tile.buffers;
    for (let j = 0; j < tile.h; j++) for (let i = 0; i < tile.w; i++) {
      const x = tile.x + i, y = tile.y + j, t = 4 * (j * tile.w + i);
      if (!albedo[t + 3]) continue;
      const p = 4 * (y * scene.w + x);
      const dst = (y >> 1) * width + (x >> 1);
      const state = Math.floor(optics[t] / 27) % 4;
      const cover = optics[t + 1] / 255;
      const outdoors = state === 3 ? luma(backing[t], backing[t + 1], backing[t + 2]) / 255 : 1;
      const pane = state < 2 ? 0 : (1 - cover) * (0.56 + 0.44 * outdoors) * paneBrightness;
      let incident = field.pixels[p + 1] / 255;
      if (projection) {
        const a = projection.pixels[p + 1] / 255, b = projection.pixels[p + 2] / 255;
        // The wide atmosphere uses the mean leaf position; it does not rebuild
        // or flicker as the two leaf silhouettes slowly cross the surface.
        incident += projection.strength * projection.pixels[p] / 255 * (1 - leafShade * (a + b - a * b));
      }
      const brightness = luma(albedo[t], albedo[t + 1], albedo[t + 2]) / 255;
      const pool = incident * brightness;
      const reflected = Math.max(0, pool - 0.14) * options.pool;
      const transmitted = pane * options.window;
      if (transmitted + reflected <= 0) continue;
      energy += transmitted + reflected;
      // High radiance moves more energy into the wider lobe.
      const broad = 0.08 + 0.70 * sat(Math.max(pane, pool));
      for (let k = 0; k < 3; k++) {
        const v = 0.25 * sky.sunlight[k] * (transmitted + reflected * (0.30 + 0.70 * albedo[t + k] / 255));
        narrow[k][dst] += (1 - broad) * v;
        wide[k][dst] += broad * v;
      }
    }
  }
  if (!energy) return null;
  const filtered = narrow.map((v, k) => {
    const local = blur(v, width, height, options.radius * 0.33, 3.25);
    const outer = blur(wide[k], width, height, options.radius * 0.78, 3.25);
    return local.map((n, i) => n + outer[i]);
  });
  const pixels = coefficients(scene.w, scene.h, (x, y) => {
    const u = Math.max(0, (x + 0.5) / 2 - 0.5), v = Math.max(0, (y + 0.5) / 2 - 0.5);
    const left = Math.floor(u), top = Math.floor(v), a = u - left, b = v - top;
    const right = Math.min(left + 1, width - 1), bottom = Math.min(top + 1, height - 1);
    return filtered.map(ch => options.strength * (
      (1 - b) * ((1 - a) * ch[top * width + left] + a * ch[top * width + right]) +
      b * ((1 - a) * ch[bottom * width + left] + a * ch[bottom * width + right])
    ));
  });
  return pixels && cropHalo({ x: 0, y: 0, width: scene.w, height: scene.h, pixels });
}

function lampHalo(samples: Sample[], owner: string, sky: Sky, opts: ViewerHaloOptions): ViewerHaloImage | null {
  if (!samples.length || opts.lamp <= 0) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, light = 0;
  for (const s of samples) {
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
    minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
    light += luma(s.rgb[0], s.rgb[1], s.rgb[2]);
  }
  const exposure = 1 - 0.81 * sat(sky.daylight / 0.86);
  const brightness = Math.sqrt(light / samples.length) * exposure * (0.68 + 0.32 * (1 - Math.exp(-samples.length / 10)));
  const radius = Math.max(0.7, opts.radius * (0.42 + 0.87 * brightness));
  const pad = Math.ceil(3.25 * radius);
  const x = minX - pad, y = minY - pad, width = maxX - minX + 1 + 2 * pad, height = maxY - minY + 1 + 2 * pad;
  const channels = Array.from({ length: 3 }, () => new Float32Array(width * height));
  for (const s of samples) for (let k = 0; k < 3; k++) channels[k][(s.y - y) * width + s.x - x] = s.rgb[k];
  const filtered = channels.map(ch => blur(ch, width, height, radius, 3.25));
  // A one-cell-wide shade still glows. Tie the peak to its emitting radiance
  // while retaining the true coloured footprint and area-dependent spread.
  let peak = 0;
  for (const ch of filtered) for (const v of ch) peak = Math.max(peak, v);
  const gain = opts.strength * opts.lamp * brightness / Math.max(1e-5, peak);
  const pixels = coefficients(width, height, (_x, _y, i) => filtered.map(ch => ch[i] * gain));
  return pixels && { x, y, width, height, lampId: owner, pixels };
}

export function makeViewerHaloFields(hour: number, pack: ShaderPack) {
  const sky = windowSkyAt(pack, hour);
  const options = pack.viewerHalo;
  const tileIds = new WeakMap<ShaderTile, number>();
  const signatures = new Map<string, number>();
  const fields = new WeakMap<WindowField, Map<string, Halos>>();
  const lampImages = new Map<string, ViewerHaloImage | null>();
  function tileKey(tile: ShaderTile) {
    const known = tileIds.get(tile);
    if (known !== undefined) return known;
    const [albedo, , optics, backing] = tile.buffers;
    const values = [];
    for (let j = 0; j < tile.w * tile.h; j++) {
      const i = 4 * j;
      const src = Math.floor(optics[i] / 27) % 4;
      if (optics[i] >= 108) values.push(5004, albedo[i], albedo[i+1], albedo[i+2]);
      else if (sky.daylight && albedo[i+3]) {
        // Source colours contribute to this wide filter at low precision;
        // sub-band palette noise should share an image across animation ticks.
        values.push(1 + (albedo[i] >> 4) + 16 * (albedo[i+1] >> 4) + 256 * (albedo[i+2] >> 4));
        if (src >= 2) values.push(5000 + src, optics[i+1], backing[i] >> 4, backing[i+1] >> 4, backing[i+2] >> 4);
      } else values.push(0);
    }
    const key = String.fromCharCode(...values) + '|' + JSON.stringify(tile.emitterOwners ?? {});
    const id = signatures.get(key) ?? signatures.size;
    signatures.set(key, id); tileIds.set(tile, id);
    return id;
  }
  return (scene: ShaderScene, windowField: WindowField): Halos => {
    let byGeometry = fields.get(windowField);
    if (!byGeometry) fields.set(windowField, (byGeometry = new Map()));
    const key = JSON.stringify(scene.tiles.map(t => [t.x, t.y, t.w, t.h, tileKey(t)]));
    const ready = byGeometry.get(key);
    if (ready) return ready;
    const projection = pack.pageWindow.enabled && options.pool > 0
      ? pageDaylightField(scene.w, scene.h, hour, pack) : null;
    const field = daylightHalo(scene, windowField, projection, sky, options, pack.pageWindow.leafShade);
    // Visible emitter ownership survives depth compositing, including sources outside the four direct-light slots.
    const sources = new Map<string, Sample[]>();
    if (options.lamp > 0) for (const tile of scene.tiles) {
      const [albedo] = tile.buffers;
      for (const [cell, owner] of Object.entries(tile.emitterOwners ?? {})) {
        const index = Number(cell), t = index * 4;
        if (!albedo[t + 3]) continue;
        let samples = sources.get(owner);
        if (!samples) sources.set(owner, samples = []);
        samples.push({ x: tile.x + index % tile.w, y: tile.y + Math.floor(index / tile.w),
          rgb: [albedo[t] / 255, albedo[t + 1] / 255, albedo[t + 2] / 255] });
      }
    }
    const lamps: ViewerHaloImage[] = [];
    for (const [i, cells] of sources.entries()) {
      if (!cells.length) continue;
      const signature = JSON.stringify([i, cells]);
      if (!lampImages.has(signature)) lampImages.set(signature, lampHalo(cells, i, sky, options));
      const lamp = lampImages.get(signature);
      if (lamp) lamps.push(lamp);
    }
    const result = { field, lamps };
    byGeometry.set(key, result);
    return result;
  };
}
