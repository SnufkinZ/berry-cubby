import { format, parse } from './colour.ts';
import type { RGB, ShaderPack } from './types';

/** Neighbours in a sorted 24-hour palette. The final interval crosses midnight. */
export function hourInterval<T extends { hour: number }>(keys: readonly T[], hour: number) {
  const h = ((hour % 24) + 24) % 24;
  const next = keys.findIndex(key => key.hour > h);
  const a = keys[(next <= 0 ? keys.length : next) - 1];
  const b = keys[Math.max(next, 0)];
  const duration = (b.hour - a.hour + 24) % 24 || 24;
  return { a, b, t: ((h - a.hour + 24) % 24) / duration };
}

export function blendRgb(a: RGB, b: RGB, t: number) {
  const end = parse(b);
  return parse(a).map((n, i) => (n + t * (end[i] - n)) / 255);
}

const ease = (t: number) => t * t * (3 - 2 * t);

/** Direction towards the sun in page coordinates. Physical right is always east. */
function sunDirection(hour: number): [number, number, number] {
  const h = ((hour % 24) + 24) % 24;
  const phase = h >= 5 && h < 19
    ? Math.PI * (h - 5) / 14
    : Math.PI * (1 + ((h + 5) % 24) / 10);
  const altitude = Math.sin(phase);
  return [0.83 * Math.cos(phase), -0.64 - 0.16 * Math.max(0, altitude), 0.96 * altitude];
}

/** The exterior palette is independent of the indoor ambient floor. */
export function windowSkyAt(pack: Pick<ShaderPack, 'exterior'>, hour: number) {
  const { a, b, t } = hourInterval(pack.exterior, hour);
  const f = ease(t);
  // A frame can omit the sun colour, including every dark-hour frame. Ease
  // between the defined colours independently so the hue never steps.
  const sunKeys = pack.exterior.filter((key): key is typeof key & { sun: RGB } => key.sun !== undefined);
  const solar = sunKeys.length ? hourInterval(sunKeys, hour) : undefined;
  const sun = sunDirection(hour);
  return {
    sun,
    sunlight: solar ? blendRgb(solar.a.sun, solar.b.sun, ease(solar.t)) : [1, 1, 1],
    daylight: sun[2] > 0 ? a.strength + (b.strength - a.strength) * f : 0,
    sky: blendRgb(a.sky, b.sky, f),
  };
}

export function flatWindowSky(pack: ShaderPack, hour: number): RGB {
  const [r, g, b] = windowSkyAt(pack, hour).sky;
  return format([255 * r, 255 * g, 255 * b]);
}
