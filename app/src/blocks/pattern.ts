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
  }
}

/** Every offset a pattern can produce, for the pack gate (§4.3). */
export function patternOffsets(rule: PatternRule | undefined): number[] {
  if (!rule) return [0];
  switch (rule.kind) {
    case 'flat':
      return [0];
    case 'planks':
      return [-1, 0, 1];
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
