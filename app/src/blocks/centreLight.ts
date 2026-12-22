import type { ShaderScene } from './shaderBuffers';
import { skyAt } from './shaderBuffers.ts';
import { TILE } from './playback.ts';
import type { ShaderPack } from './types';
import { coneFactor, lightFalloff, lightOrigin, resolveLight } from './lightSpec.ts';

/** Incident diffuse light on a small actor or glyph run, sampled once at its centre. */
export function centreLighting(
  scene: ShaderScene,
  pack: ShaderPack,
  sky: ReturnType<typeof skyAt>,
  x: number,
  y: number,
) {
  'worklet';
  function value(px: number, py: number, buffer: number, channel: number) {
    const col = Math.max(0, Math.min(scene.w - 1, Math.floor(px)));
    const row = Math.max(0, Math.min(scene.h - 1, Math.floor(py)));
    const tile = scene.tiles[Math.floor(row / TILE) * Math.ceil(scene.w / TILE) + Math.floor(col / TILE)];
    return tile.buffers[buffer][4 * ((row - tile.y) * tile.w + col - tile.x) + channel];
  }
  const h = value(x, y, 1, 0);
  const nx = value(x - 1, y, 1, 0) - value(x + 1, y, 1, 0),
    ny = value(x, y - 1, 1, 0) - value(x, y + 1, 1, 0);
  const norm = Math.hypot(nx, ny, 2);
  const neighbours = [
    [1.5, 0],
    [-1.5, 0],
    [0, 1.5],
    [0, -1.5],
  ];
  const contact = neighbours.reduce((sum, [dx, dy]) => sum + Math.max(0, value(x + dx, y + dy, 1, 1) - h), 0);
  const tint = sky.sky.map((c) => c * pack.ambient * (1 - pack.occlusion * Math.min(1, 0.18 * contact)));
  function incoming(dx: number, dy: number, dz: number, colour: number[], strength: number) {
    const reach = Math.max(0.001, Math.hypot(dx, dy));
    let v = 1;
    // The shader's march (lightEffect.ts): once in every row or column the ray crosses.
    const across = Math.abs(dx) > Math.abs(dy);
    const along = (across ? dx : dy) / reach;
    const at = across ? x - Math.floor(x) : y - Math.floor(y);
    const stride = 1 / Math.max(Math.abs(along), 0.7);
    let d = (along > 0 ? 1.5 - at : 0.5 + at) * stride;
    for (let j = 0; j < 24; j++, d += stride) {
      if (d >= reach) break;
      const px = x + (dx * d) / reach - (across ? 0 : 0.5), py = y + (dy * d) / reach - (across ? 0.5 : 0);
      const f = across ? py - Math.floor(py) : px - Math.floor(px);
      const near = Math.max(0, value(px, py, 1, 1) - h) * Math.min(1, 2 - 2 * f);
      const far = Math.max(0, value(px + (across ? 0 : 1), py + (across ? 1 : 0), 1, 1) - h) * Math.min(1, 2 * f);
      const gap = 0.4 + (dz * d) / reach - Math.max(near, far);
      const t = Math.max(
        0,
        Math.min(1, (gap + pack.shadow.softness * d) / (0.12 + 2 * pack.shadow.softness * d)),
      );
      v = Math.min(v, t * t * (3 - 2 * t));
    }
    const dot = (nx * dx + ny * dy + 2 * dz) / (norm * Math.max(0.001, Math.hypot(dx, dy, dz)));
    const k = strength * (0.2 + 0.8 * Math.max(0, dot)) * (1 - pack.shadow.strength * (1 - v));
    for (let c = 0; c < 3; c++) tint[c] += colour[c] * k;
  }
  incoming(sky.sun[0] * 30, sky.sun[1] * 30, sky.sun[2] * 30, sky.sunlight, sky.daylight);
  for (const l of scene.lights) {
    const r = resolveLight(l.spec, l.radius, pack);
    const o = lightOrigin(x, y, { shape: r.shape, x: l.x, y: l.y, box: l.box });
    const f = lightFalloff(Math.hypot(o.x - x, o.y - y), r) * coneFactor(x - l.x, y - l.y, r);
    if (f <= 0) continue;
    incoming(o.x - x, o.y - y, Math.max(1, l.z - h), l.colour, 1.2 * r.strength * f);
  }
  if (pack.sampling === 'block' && pack.levels) {
    const n = Math.max(3, Math.min(8, Math.round(pack.levels)));
    const v = Math.max(0.0001, 0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2]);
    const band = Math.round(Math.max(0, Math.min(1, (Math.log2(v) + 2) / 3)) * (n - 1)) / (n - 1);
    const gain = 2 ** (-2 + 3 * band) / v;
    for (let i = 0; i < 3; i++) tint[i] *= gain;
  }
  const field = scene.windowField;
  if (field) {
    const sx = Math.max(0, Math.min(scene.w - 1, x - 0.5));
    const sy = Math.max(0, Math.min(scene.h - 1, y - 0.5));
    const left = Math.floor(sx), top = Math.floor(sy);
    const right = Math.min(left + 1, scene.w - 1), bottom = Math.min(top + 1, scene.h - 1);
    const u = sx - left, v = sy - top;
    const incident = (col: number, row: number) => {
      const i = 4 * (row * scene.w + col);
      return (field[i] + field[i + 1] + field[i + 2]) / 255;
    };
    const light = (1 - v) * ((1 - u) * incident(left, top) + u * incident(right, top))
      + v * ((1 - u) * incident(left, bottom) + u * incident(right, bottom));
    for (let i = 0; i < 3; i++) tint[i] += light * sky.sunlight[i];
  }
  return tint;
}

export function tinted(colour: string, light: number[], weight: number, shoulder: number) {
  'worklet';
  const base = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255);
  const c = base.map((v, i) => v * light[i]);
  const peak = Math.max(...c),
    range = 1 - shoulder;
  const gain = peak > shoulder ? (shoulder + range * (1 - Math.exp(-(peak - shoulder) / range))) / peak : 1;
  const w = Math.max(0, Math.min(1, weight));
  return (
    '#' +
    c
      .map((v, i) =>
        Math.round(Math.min(1, base[i] * (1 - w) + v * gain * w) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/** Daylight on bare wall with nothing near it: no lamp, no shadow. */
export function bareLight({ sky, sun, sunlight, daylight }: ReturnType<typeof skyAt>, pack: ShaderPack): number[] {
  const facing = Math.max(0, sun[2] / Math.max(0.001, Math.hypot(...sun)));
  return sky.map((c, i) => c * pack.ambient + sunlight[i] * daylight * (0.2 + 0.8 * facing));
}

/** Unit translations around a glyph, at a radius of one physical pixel. */
export function outlineOffsets(density: number) {
  const pixel = 1 / density;
  const diagonal = Math.SQRT1_2 * pixel;
  return [
    [-pixel, 0], [-diagonal, -diagonal], [0, -pixel], [diagonal, -diagonal],
    [pixel, 0], [diagonal, diagonal], [0, pixel], [-diagonal, diagonal],
  ];
}

export function frameInks(
  fill: string,
  outline: string | undefined,
  weight: number | undefined,
  x: number,
  y: number,
  scenes: readonly ShaderScene[],
  pack: ShaderPack,
  sky: ReturnType<typeof skyAt>,
) {
  const amount = weight ?? 0;
  if (!amount || !scenes.length) return { fill: [fill], outline: outline ? [outline] : [] };
  const lights = scenes.map(scene => centreLighting(scene, pack, sky, x, y));
  function shades(base: string) {
    const colours = lights.map(light => tinted(base, light, amount, pack.grade.shoulder));
    return colours.every(c => c === colours[0]) ? colours.slice(0, 1) : colours;
  }
  return { fill: shades(fill), outline: outline ? shades(outline) : [] };
}
