import type { ShaderPack } from '../../blocks/types';
import { windowSkyAt } from '../../blocks/windowLightSky.ts';

const clamp = (n: number) => Math.max(0, Math.min(1, n));
function fade(distance: number, softness: number) {
  const t = clamp(0.5 + 0.5 * distance / softness);
  return t * t * (3 - 2 * t);
}

type Leaf = { x: number; y: number; dx: number; dy: number; length: number; width: number };

function twig(x: number, y: number, endX: number, endY: number, count: number, scale: number): Leaf[] {
  const dx = endX - x;
  const dy = endY - y;
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  const leaves = [{ x: x + dx / 2, y: y + dy / 2, dx: ux, dy: uy, length: length / 2, width: 0.9 * scale }];
  for (let i = 0; i < count; i++) {
    const t = (i + 0.8) / count;
    const side = i % 2 ? -1 : 1;
    const angle = side * (0.72 + 0.18 * Math.sin(i * 4));
    const lx = ux * Math.cos(angle) - uy * Math.sin(angle);
    const ly = ux * Math.sin(angle) + uy * Math.cos(angle);
    const radius = (3.2 + 1.35 * Math.sin(i * 2 + 1) + 1.8 * (1 - t)) * scale;
    leaves.push({ x: x + dx * t + lx * radius * 0.84, y: y + dy * t + ly * radius * 0.84,
      dx: lx, dy: ly, length: radius, width: radius * 0.42 });
  }
  return leaves;
}

function paintLeaves(bytes: Uint8Array, w: number, h: number, channel: number, leaves: Leaf[], blur: number) {
  for (const s of leaves) {
    const rx = Math.abs(s.dx) * s.length + Math.abs(s.dy) * s.width + blur * 2;
    const ry = Math.abs(s.dy) * s.length + Math.abs(s.dx) * s.width + blur * 2;
    for (let y = Math.max(0, Math.floor(s.y - ry)); y < Math.min(h, Math.ceil(s.y + ry)); y++) {
      for (let x = Math.max(0, Math.floor(s.x - rx)); x < Math.min(w, Math.ceil(s.x + rx)); x++) {
        const px = x + 0.5 - s.x;
        const py = y + 0.5 - s.y;
        const along = (px * s.dx + py * s.dy) / s.length;
        const across = (py * s.dx - px * s.dy) / s.width;
        const cover = fade((1 - Math.hypot(along, across)) * s.width, blur);
        const dst = (y * w + x) * 4 + channel;
        bytes[dst] = Math.round(bytes[dst] + (255 - bytes[dst]) * cover);
      }
    }
  }
}

function mullion(position: number, span: number, panes: number, softness: number) {
  if (panes < 2) return 1;
  const pitch = span / panes;
  const bar = Math.max(1, Math.min(panes - 1, Math.round(position / pitch + panes / 2)));
  return fade(Math.abs(position - (bar - panes / 2) * pitch) - Math.max(1, softness * 0.88), softness * 1.15);
}

/** R stores projected panes, G/B independently swaying foliage. One texel per page block. */
function projectDaylight(w: number, h: number, hour: number, pack: ShaderPack) {
  const options = pack.pageWindow;
  const sky = windowSkyAt(pack, hour);
  if (sky.daylight <= 0 || w <= 0 || h <= 0) return null;
  const east = sky.sun[0];
  const low = 1 - clamp(sky.sun[2]);
  const cx = w * (0.50 + 0.18 * east);
  const cy = h * (0.51 + 0.06 * low);
  const width = w * 0.98 * (0.79 + low * 0.22);
  const height = h * 1.08 * (0.54 + low * 0.55);
  const soft = 2.8;
  const pixels = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const vertical = y + 0.5 - cy;
      const horizontal = x + 0.5 - cx;
      const u = (horizontal + east * vertical * (0.72 + 0.21 * low) * w / h) / (1 + vertical / h * 0.13);
      const v = vertical - east * horizontal * h / w * 0.14;
      const edge = Math.min(width / 2 - Math.abs(u), height / 2 - Math.abs(v));
      const bars = mullion(u, width, 2, soft) * mullion(v, height, 2, soft);
      const pane = fade(edge, soft * 1.65) * bars;
      const bloom = fade(edge + soft, soft * 2.8);
      const tilt = 0.93 + 0.07 * clamp(0.5 + east * u / width - v / height);
      const i = (y * w + x) * 4;
      pixels[i] = Math.round(255 * (0.91 * pane + 0.09 * bloom) * tilt);
      pixels[i + 3] = 255;
    }
  }
  if (options.leaves) {
    const scale = Math.min(1.45, Math.max(0.55, Math.min(w, h) / 63));
    const shift = east * w * 0.07;
    const branch = (ax: number, ay: number, bx: number, by: number, n: number) =>
      twig(w * ax + shift, h * ay, w * bx + shift, h * by, n, scale);
    paintLeaves(pixels, w, h, 1, [
      ...branch(-0.03, 0.19, 0.44, 0.47, 9), ...branch(0.16, 0.30, 0.32, 0.65, 7),
      ...branch(0.13, 0.28, 0.38, 0.18, 6),
    ], soft * 0.60);
    paintLeaves(pixels, w, h, 2, [
      ...branch(1.02, 0.80, 0.61, 0.41, 9), ...branch(0.85, 0.64, 0.87, 0.32, 7),
    ], soft * 0.76);
  }
  const strength = options.strength * (0.68 + low * 0.32) * Math.min(1, sky.daylight * 1.75);
  return { pixels, sunlight: sky.sunlight, strength };
}

// The surface pass and viewer-side scatter read the same immutable projection.
const latest = new WeakMap<ShaderPack, { key: string; field: ReturnType<typeof projectDaylight> }>();
export function pageDaylightField(w: number, h: number, hour: number, pack: ShaderPack) {
  if (!pack.pageWindow.enabled || pack.pageWindow.strength <= 0) return null;
  const key = `${w}:${h}:${hour}`;
  const cached = latest.get(pack);
  if (cached?.key === key) return cached.field;
  const field = projectDaylight(w, h, hour, pack);
  latest.set(pack, { key, field });
  return field;
}

/** Two boughs have separate pivots and periods. Units are page blocks. */
export function leafOffsets(seconds: number, speed: number): number[] {
  'worklet';
  const a = seconds * speed;
  return [1.75 * Math.sin(a), 0.63 * Math.cos(a * 0.88), -1.41 * Math.sin(a * 0.81 + 1.3), 0.95 * Math.cos(a + 0.74)];
}
