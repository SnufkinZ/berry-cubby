import type { ShaderScene } from './shaderBuffers';
import { skyAt } from './shaderBuffers.ts';
import { TILE } from './playback.ts';
import type { ShaderPack } from './types';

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
    for (let j = 0; j < 12; j++) {
      const d = 0.85 + j * (0.9 + j * 0.12);
      if (d >= reach) break;
      const gap = h + 0.4 + (dz * d) / reach - value(x + (dx * d) / reach, y + (dy * d) / reach, 1, 1);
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
    const t = Math.hypot(l.x - x, l.y - y) / (l.radius * pack.reach);
    if (t >= 1) continue;
    const f = 1 - t * t * (3 - 2 * t);
    incoming(l.x - x, l.y - y, Math.max(1, l.z - h), l.colour, 1.2 * f * f);
  }
  const ray = Math.hypot(sky.sun[0], sky.sun[1]);
  const travel = 14.2 / Math.max(0.15, sky.sun[2]);
  if (ray > 0.001 && sky.daylight > 0.01 && value(x, y, 2, 0) % 3 !== 0) {
    const dx = sky.sun[0] / ray,
      dy = sky.sun[1] / ray,
      sx = x + dx * travel,
      sy = y + dy * travel;
    if (
      sx >= 0 &&
      sy >= 0 &&
      sx < scene.w &&
      sy < scene.h &&
      Math.floor(value(sx, sy, 2, 0) / 54) % 2 === 1
    ) {
      let beam =
        (1 - value(sx, sy, 2, 1) / 255) *
        pack.shafts *
        sky.daylight *
        (1 - pack.occlusion * Math.min(1, 0.18 * contact));
      for (let j = 1; j <= 48 && beam > 0; j++) {
        const d = (j * travel) / 49,
          px = x + dx * d,
          py = y + dy * d;
        if (value(px, py, 2, 0) % 3 === 2 && value(px, py, 1, 1) > h + 0.35 + d * 0.018) beam = 0;
      }
      for (let i = 0; i < 3; i++) tint[i] += beam * sky.sunlight[i];
    }
  }
  if (pack.sampling === 'block' && pack.levels) {
    const n = Math.max(3, Math.min(8, Math.round(pack.levels)));
    const v = Math.max(0.0001, 0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2]);
    const band = Math.round(Math.max(0, Math.min(1, (Math.log2(v) + 2) / 3)) * (n - 1)) / (n - 1);
    return tint.map((c) => (c * 2 ** (-2 + 3 * band)) / v);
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
