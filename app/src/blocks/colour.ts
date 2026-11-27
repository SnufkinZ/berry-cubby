/** Colour arithmetic for packs and stage B: parsing, OKLab mixing, WCAG contrast. */
import type { PackColour, RGB } from './types.ts';

type Tri = [number, number, number];

export function tone(colour: PackColour, offset: number): RGB {
  const i = Math.max(0, Math.min(colour.ramp.length - 1, 2 + offset));
  return colour.ramp[i];
}

export function parse(hex: RGB): Tri {
  const h = hex.charAt(0) === '#' ? hex.slice(1) : hex;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function format([r, g, b]: Tri): RGB {
  const p = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).toUpperCase().padStart(2, '0');
  return `#${p(r)}${p(g)}${p(b)}`;
}

const toLin = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLin = (c: number) => {
  const v = Math.max(0, Math.min(1, c));
  return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
};

function toOklab(hex: RGB): Tri {
  const [r, g, b] = parse(hex).map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, A, B]: Tri): RGB {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return format([
    fromLin(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLin(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLin(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ]);
}

const mixCache = new Map<string, RGB>();

/** Mixes `a` toward `b` by `t` (0–1) in OKLab. Deterministic and cached. */
export function mix(a: RGB, b: RGB, t: number): RGB {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const key = `${a}${b}${t}`;
  let out = mixCache.get(key);
  if (out === undefined) {
    const x = toOklab(a);
    const y = toOklab(b);
    out = fromOklab([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
    if (mixCache.size > 50000) mixCache.clear();
    mixCache.set(key, out);
  }
  return out;
}

export function luminance(hex: RGB): number {
  const [r, g, b] = parse(hex).map(toLin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio. */
export function contrast(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Contrast minimums by text size (WCAG AA). */
export const MIN_CONTRAST = { small: 4.5, large: 3 } as const;
