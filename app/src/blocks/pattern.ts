/**
 * Regional patterns (docs/ui/design_block_world.md §4.3, §5.1). A pattern
 * gives a ramp offset from a block's position in its own sheet and a fixed
 * seed, so identical art resolves identically wherever it is placed (§6 inv. 9).
 */
import type { PatternRule } from './types.ts';

/** A small integer hash; the same inputs give the same output on every platform. */
export function hash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

const unit = (x: number, y: number, seed: number) => hash(x, y, seed) / 4294967296;
const mod = (a: number, n: number) => ((a % n) + n) % n;
const within = ([lo, hi]: [number, number], u: number) => lo + Math.floor(u * (hi - lo + 1));

/** The board of row `row` that holds column x: its index and first column. */
function boardAt(x: number, row: number, len: [number, number], seed: number) {
  let start = -Math.floor(unit(row, 0, seed + 11) * len[1]);
  let k = 0;
  for (;;) {
    const l = within(len, unit(k, row, seed + 13));
    if (x < start + l) return { k, start, l };
    start += l;
    k++;
  }
}

/** Facets: the nearest of jittered points on a grid of spacing `s`; its value by its own hash. */
function facet(x: number, y: number, s: number, seed: number): number {
  const gx = Math.floor(x / s), gy = Math.floor(y / s);
  let best = Infinity, value = 0;
  for (let j = gy - 1; j <= gy + 1; j++)
    for (let i = gx - 1; i <= gx + 1; i++) {
      const px = (i + unit(i, j, seed + 21)) * s, py = (j + unit(i, j, seed + 23)) * s;
      const d = (px - x) ** 2 + (py - y) ** 2;
      if (d < best) {
        best = d;
        const u = unit(i, j, seed + 29);
        value = u < 0.15 ? -1 : u > 0.88 ? 1 : 0;
      }
    }
  return value;
}

/**
 * The ramp offset (-2..2) for the block at (x, y). `phase` is the palette
 * cycling step; patterns without `cycle` ignore it.
 */
export function patternOffset(rule: PatternRule | undefined, x: number, y: number, seed: number, phase = 0): number {
  if (!rule) return 0;
  // cycling moves a pattern one block per step: falling for vertical fibre, sideways otherwise
  if (rule.cycle) {
    if (rule.kind === 'fibre' && rule.dir === 'v') y -= phase;
    else x += phase;
  }
  switch (rule.kind) {
    case 'flat':
      return 0;
    case 'planks': {
      if (mod(y, rule.h) === rule.h - 1) return -1;
      const row = Math.floor(y / rule.h);
      const shift = mod(row, 2) ? Math.floor(rule.len / 2) : 0;
      if (mod(x + shift, rule.len) === 0) return -1;
      // a faint grain line inside a board, varied per board
      return unit(Math.floor((x + shift) / rule.len), row, seed) < 0.3 && mod(y, rule.h) === 0 ? 1 : 0;
    }
    case 'bond': {
      if (mod(y, rule.h) === rule.h - 1) return rule.line;
      const shift = mod(Math.floor(y / rule.h), 2) ? Math.floor(rule.w / 2) : 0;
      return mod(x + shift, rule.w) === rule.w - 1 ? rule.line : 0;
    }
    case 'speckle':
      return unit(x, y, seed) < rule.density ? rule.offset : 0;
    case 'noise': {
      const u = unit(x, y, seed);
      return u < rule.amount / 2 ? -1 : u < rule.amount ? 1 : 0;
    }
    case 'dots':
      return mod(x, rule.step) === 0 && mod(y, rule.step) === 0 ? rule.offset : 0;
    case 'grid':
      return mod(x, rule.step) === 0 || mod(y, rule.step) === 0 ? rule.offset : 0;
    case 'stripe': {
      const p = rule.dir === 'h' ? y : rule.dir === 'v' ? x : x + y;
      return mod(Math.floor(p / rule.w), 2) ? rule.offset : 0;
    }
    case 'fibre': {
      const [along, across] = rule.dir === 'v' ? [y, x] : [x, y];
      return unit(across, Math.floor(along / rule.len), seed) < rule.density ? -1 : 0;
    }
    case 'cluster': {
      const u = unit(Math.floor(x / rule.size), Math.floor(y / rule.size), seed);
      return u < 0.25 ? -1 : u > 0.8 ? 1 : 0;
    }
    case 'boards': {
      const row = Math.floor(y / rule.h);
      const ry = mod(y, rule.h);
      if (ry === rule.h - 1) return rule.seam;
      const b = boardAt(x, row, rule.len, seed);
      if (x === b.start) return rule.seam;
      const g = rule.grain;
      if (g && rule.h > 2 && unit(b.k, row, seed + 17) < g.share) {
        const gy = 1 + Math.floor(unit(b.k, row, seed + 19) * (rule.h - 2));
        const gl = Math.min(b.l - 2, within(g.len, unit(b.k, row, seed + 23)));
        const gx = b.start + 1 + Math.floor(unit(b.k, row, seed + 27) * Math.max(1, b.l - 1 - gl));
        if (ry === gy && x >= gx && x < gx + gl) return 1;
      }
      if (rule.tones) {
        const u = unit(b.k, row, seed + 33);
        return u < rule.tones ? -1 : u > 1 - rule.tones ? 1 : 0;
      }
      return 0;
    }
    case 'facets':
      return facet(x, y, (rule.size[0] + rule.size[1]) / 2, seed);
    case 'pockets': {
      const slot = rule.len[1] * 3;
      const shift = Math.floor(unit(y, 0, seed + 31) * slot);
      const k = Math.floor((x + shift) / slot);
      if (unit(k, y, seed + 37) >= rule.density) return 0;
      const l = within(rule.len, unit(k, y, seed + 41));
      const at = k * slot - shift + Math.floor(unit(k, y, seed + 43) * (slot - l));
      return x >= at && x < at + l ? rule.offset : 0;
    }
    case 'hem':
      // drawn along the cluster's outline in stage A
      return 0;
  }
}

/** The quiet-face size and minimum base share of the pack gate (§4.3). */
export const QUIET = { face: 24, share: 0.6 };

/** The share of blocks at the base shade on a face of QUIET.face blocks; cycling patterns count as quiet. */
export function quietShare(rule: PatternRule | undefined, seed: number): number {
  if (!rule || rule.cycle) return 1;
  const f = QUIET.face;
  if (rule.kind === 'hem') return Math.max(0, f - 2 * rule.w) ** 2 / (f * f);
  let base = 0;
  for (let y = 0; y < f; y++) for (let x = 0; x < f; x++) if (patternOffset(rule, x, y, seed) === 0) base++;
  return base / (f * f);
}

/** Every offset a pattern can produce, for the pack gate (§4.3). */
export function patternOffsets(rule: PatternRule | undefined): number[] {
  if (!rule) return [0];
  switch (rule.kind) {
    case 'flat':
      return [0];
    case 'planks':
      return [-1, 0, 1];
    case 'boards':
      return [...new Set([0, rule.seam, ...(rule.grain ? [1] : []), ...(rule.tones ? [-1, 1] : [])])].sort();
    case 'facets':
      return [-1, 0, 1];
    case 'pockets':
    case 'hem':
      return [0, rule.offset].sort();
    case 'bond':
    case 'speckle':
    case 'dots':
    case 'grid':
    case 'stripe':
      return [...new Set([0, 'line' in rule ? rule.line : rule.offset])].sort();
    case 'noise':
    case 'cluster':
      return [-1, 0, 1];
    case 'fibre':
      return [-1, 0];
  }
}
