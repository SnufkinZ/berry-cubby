import type { ShaderScene, ShaderTile } from '../../../blocks/shaderBuffers';
import { windowSkyAt } from '../../../blocks/windowLightSky';
import { WARM_CABIN_SHADER as pack } from '../../../blocks/packs/warmCabinShader';
import { blur, makeWindowFields, type WindowField } from '../windowField';

const width = 40;
const height = 38;

function pane(occluded = false): ShaderTile {
  const w = 32;
  const buffers = Array.from({ length: 4 }, () => new Uint8Array(w * height * 4));
  const [, geometry, optics] = buffers;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const glass = y >= 3 && y < 11 && x >= 8 && x < 25 && x !== 16;
      const desk = occluded && y === 20;
      // Mid glass over a far backing, or an opaque mid/near receiver.
      optics[i] = glass ? 1 + 9 + 3 * 27 : desk ? 2 : 1;
      optics[i + 1] = glass ? 48 : 255;
      geometry[i + 1] = desk ? 3 : 1;
    }
  }
  return { x: 0, y: 0, w, h: height, buffers, bottom: Array(w).fill(-1) };
}

const scene = (tile: ShaderTile): ShaderScene => ({ w: width, h: height, tiles: [tile], lights: [], rebuilt: 0 });
const air = (field: WindowField, x: number, y: number) => field.pixels[4 * (y * width + x)];
const sun = (x: number): ReturnType<typeof windowSkyAt> => ({ ...windowSkyAt(pack, 18), sun: [x, -1, 0.22] });
function centre(field: WindowField, y: number) {
  let energy = 0;
  let weightedX = 0;
  for (let x = 0; x < width; x++) {
    energy += air(field, x, y);
    weightedX += x * air(field, x, y);
  }
  return weightedX / energy;
}

test('the two solar directions move the beam to opposite sides of the window', () => {
  const page = scene(pane());
  const morning = makeWindowFields(sun(0.5), pack.windowLight)(page);
  const dusk = makeWindowFields(sun(-0.5), pack.windowLight)(page);
  expect(centre(morning, 21)).toBeLessThan(12);
  expect(centre(dusk, 21)).toBeGreaterThan(20);
  const night = makeWindowFields(windowSkyAt(pack, 0), pack.windowLight)(page);
  expect(night.pixels.every((v, i) => i % 4 === 3 || v === 0)).toBe(true);
});

test('a narrow mullion divides the beam and a solid near receiver cuts it off', () => {
  const build = makeWindowFields(sun(0), pack.windowLight);
  const open = build(scene(pane()));
  const covered = build(scene(pane(true)));
  expect(air(open, 16, 17)).toBeLessThan(air(open, 12, 17) * 0.6);
  expect(air(open, 12, 26)).toBeGreaterThan(5);
  expect(air(covered, 12, 26)).toBe(0);
  expect(covered.pixels[4 * (20 * width + 12) + 1]).toBeGreaterThan(5);
});

test('palette phases reuse the field while layout and aperture changes invalidate it', () => {
  const build = makeWindowFields(sun(0), pack.windowLight);
  const tile = pane();
  const first = build(scene(tile));
  const recoloured = pane();
  recoloured.buffers[0].fill(71);
  expect(build(scene(recoloured))).toBe(first);
  const shifted = build(scene({ ...tile, x: 4 }));
  expect(shifted).not.toBe(first);
  expect(centre(shifted, 18) - centre(first, 18)).toBeCloseTo(4);
  const shut = pane();
  shut.buffers[2].fill(0);
  expect(air(build(scene(shut)), 12, 18)).toBe(0);
});

test('window light reaches distant surfaces in the morning and afternoon, until a foreground solid intercepts it', () => {
  const w = 120, h = 70;
  const field = (hour: number, blocked: boolean) => {
    const buffers = Array.from({ length: 4 }, () => new Uint8Array(w * h * 4));
    const [, geometry, optics] = buffers;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      const glass = y >= 4 && y < 12 && x >= 53 && x < 68;
      const stop = blocked && y === 40;
      optics[i] = glass ? 1 + 9 + 3 * 27 : stop ? 2 : 1;
      optics[i + 1] = glass ? 40 : 255;
      geometry[i + 1] = stop ? 4 : 1;
    }
    const page: ShaderScene = {
      w, h, lights: [], rebuilt: 1,
      tiles: [{ x: 0, y: 0, w, h, buffers, bottom: Array(w).fill(-1) }],
    };
    return makeWindowFields(windowSkyAt(pack, hour), pack.windowLight)(page);
  };
  const strongest = (f: WindowField, y: number, channel = 0) =>
    Math.max(...Array.from({ length: w }, (_, x) => f.pixels[4 * (y * w + x) + channel]));
  for (const hour of [9, 15]) {
    const long = field(hour, false);
    expect(strongest(long, h - 1)).toBeGreaterThan(12);
    expect(strongest(long, 55)).toBeLessThan(strongest(long, 25));
    const cut = field(hour, true);
    expect(strongest(cut, 40, 1)).toBeGreaterThan(strongest(long, 40, 1));
    expect(strongest(cut, 45)).toBe(0);
  }
  expect(strongest(field(12, false), 55)).toBeLessThan(strongest(field(9, false), 55) / 4);
  expect(strongest(field(19.5, false), 25)).toBe(0);
});

test('a blur that leaves out where there is nothing is the same blur, byte for byte', () => {
  const plain = (data: Float32Array, w: number, h: number, sigma: number, cutoff: number) => {
    const radius = Math.ceil(cutoff * sigma), kernel = Array.from({ length: radius + 1 }, (_, i) => Math.exp(-0.5 * (i / sigma) ** 2));
    const sum = 2 * kernel.reduce((a, b) => a + b, 0) - kernel[0], pass = (from: Float32Array, step: number, at: (i: number) => number, n: number) =>
      from.map((v, i) => { let s = v * kernel[0]; for (let k = 1; k <= radius; k++) s += kernel[k] * ((at(i) >= k ? from[i - k * step] : 0) + (at(i) + k < n ? from[i + k * step] : 0)); return s / sum; });
    return pass(pass(data, 1, (i) => i % w, w), w, (i) => Math.floor(i / w), h);
  };
  const w = 37, h = 41;
  for (const [x0, x1, y0, y1] of [[0, w, 0, h], [10, 14, 20, 23], [0, 3, 38, 41], [36, 37, 0, 1], [0, 0, 0, 0]]) {
    const data = new Float32Array(w * h);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[y * w + x] = ((x * 7 + y * 13) % 11) / 10;
    for (const [sigma, cutoff] of [[0.54, 2], [5, 2], [3, 3.25]]) expect(blur(data, w, h, sigma, cutoff)).toEqual(plain(data, w, h, sigma, cutoff));
  }
});
