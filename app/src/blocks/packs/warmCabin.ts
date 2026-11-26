/**
 * Style pack v0 "Warm Cabin" (docs/ui/design_block_world.md §4.3). Data only.
 * Edge rules per material (plan_block_world §12, decided 2026-11-24): volume
 * materials shade their outline from 8 neighbours and round long corners;
 * paper and decoration stay flat; connected materials meet at a soft seam.
 */
import { BLOCK_TYPES } from '../catalog.ts';
import type { EdgeRule, JoinRule, MaterialStyle, PatternRule, StylePack } from '../types.ts';
import { COLOURS, TEXT } from './warmCabinColours.ts';
import { TEXT_ON } from './warmCabinText.ts';

const VOLUME: EdgeRule = { bevel: 'n8', round: true };
const SOFT_VOLUME: EdgeRule = { bevel: 'n8' };
const CLEAR: EdgeRule = { bevel: 'n4' };
const FLAT: EdgeRule = { bevel: 'none' };

const LOOK: Record<string, { pattern: PatternRule; edges: EdgeRule }> = {
  soil: { pattern: { kind: 'speckle', density: 0.12, offset: -1 }, edges: VOLUME },
  grass: { pattern: { kind: 'noise', amount: 0.3 }, edges: VOLUME },
  stone: { pattern: { kind: 'cluster', size: 2 }, edges: VOLUME },
  ice: { pattern: { kind: 'stripe', w: 5, dir: 'd', offset: 1 }, edges: CLEAR },
  log: { pattern: { kind: 'fibre', dir: 'v', len: 4, density: 0.25 }, edges: VOLUME },
  planks: { pattern: { kind: 'planks', h: 3, len: 9 }, edges: VOLUME },
  leaves: { pattern: { kind: 'cluster', size: 1 }, edges: VOLUME },
  sand: { pattern: { kind: 'speckle', density: 0.15, offset: 1 }, edges: VOLUME },
  snow: { pattern: { kind: 'speckle', density: 0.08, offset: -1 }, edges: VOLUME },
  flower: { pattern: { kind: 'flat' }, edges: FLAT },
  vine: { pattern: { kind: 'flat' }, edges: FLAT },
  brick: { pattern: { kind: 'bond', w: 4, h: 2, line: 1 }, edges: VOLUME },
  metal: { pattern: { kind: 'stripe', w: 5, dir: 'd', offset: 1 }, edges: VOLUME },
  glass: { pattern: { kind: 'flat' }, edges: CLEAR },
  tile: { pattern: { kind: 'grid', step: 4, offset: 1 }, edges: VOLUME },
  plaster: { pattern: { kind: 'noise', amount: 0.05 }, edges: VOLUME },
  cloth: { pattern: { kind: 'grid', step: 3, offset: -1 }, edges: SOFT_VOLUME },
  wool: { pattern: { kind: 'cluster', size: 2 }, edges: VOLUME },
  leather: { pattern: { kind: 'speckle', density: 0.1, offset: -1 }, edges: VOLUME },
  kraft: { pattern: { kind: 'fibre', dir: 'h', len: 5, density: 0.12 }, edges: FLAT },
  dotted: { pattern: { kind: 'dots', step: 4, offset: -1 }, edges: FLAT },
  grid: { pattern: { kind: 'grid', step: 5, offset: -1 }, edges: FLAT },
  washi: { pattern: { kind: 'stripe', w: 2, dir: 'd', offset: 1 }, edges: FLAT },
  torn: { pattern: { kind: 'flat' }, edges: FLAT },
  rim: { pattern: { kind: 'flat' }, edges: FLAT },
  felt: { pattern: { kind: 'noise', amount: 0.2 }, edges: SOFT_VOLUME },
  cardboard: { pattern: { kind: 'stripe', w: 1, dir: 'h', offset: -1 }, edges: VOLUME },
  water: { pattern: { kind: 'flat' }, edges: FLAT },
  stream: { pattern: { kind: 'fibre', dir: 'v', len: 3, density: 0.3, cycle: { fps: 8 } }, edges: FLAT },
  fire: { pattern: { kind: 'noise', amount: 0.5, cycle: { fps: 8 } }, edges: FLAT },
  glow: { pattern: { kind: 'flat' }, edges: FLAT },
  cloud: { pattern: { kind: 'flat' }, edges: SOFT_VOLUME },
  mist: { pattern: { kind: 'flat' }, edges: FLAT },
  paint: { pattern: { kind: 'flat' }, edges: FLAT },
};

const SOFT_SEAM: JoinRule = { seam: 'soft' };

/** Surface rules and cover, from GPT's water and glass study (2026-11-25). */
const EXTRA: Record<string, Partial<MaterialStyle>> = {
  water: {
    cover: 0.58,
    liquid: { waterline: 1, foam: 2, depth: { every: 4, max: 2 }, glint: { density: 0.035, fps: 4 } },
  },
  glass: { cover: 0.18, glare: { width: 1, streaks: 2, offset: 2 } },
  ice: { cover: 0.72, glare: { width: 1, streaks: 1, offset: 1 } },
  stream: { cover: 0.75 },
  mist: { cover: 0.34 },
  washi: { cover: 0.7 },
};

function materials(): Record<string, MaterialStyle> {
  const out: Record<string, MaterialStyle> = {};
  for (const t of BLOCK_TYPES) {
    const look = LOOK[t.id];
    const joins: Record<string, JoinRule> = {};
    for (const c of t.placement?.connects ?? []) joins[c] = SOFT_SEAM;
    out[t.id] = {
      colours: COLOURS[t.id],
      pattern: look.pattern,
      edges: look.edges,
      ...(Object.keys(joins).length ? { joins } : {}),
      ...EXTRA[t.id],
    };
  }
  return out;
}

export const WARM_CABIN: StylePack = {
  id: 'warm-cabin',
  name: 'packs.warm_cabin',
  version: 0,
  materials: materials(),
  shadow: { tint: '#482638', mix: [0.13, 0.24, 0.36] },
  glass: { glass: 0.18, mist: 0.34 },
  light: {
    levels: 3,
    surfaces: {
      matte: { tint: 0.29, lift: 0, shade: 0 },
      glossy: { tint: 0.36, lift: 2, shade: 0 },
      metal: { tint: 0.63, lift: 3, shade: 1 },
    },
  },
  reflect: { mix: 0.32, fade: 0.036, ripple: { fps: 4 } },
  text: TEXT,
  textOn: TEXT_ON,
  reveal: { plate: '#FFF4E3' },
  fonts: { short: 'Fredoka', long: 'Nunito' },
  chrome: { navBar: 'pixel' },
  transitions: { add: 'pop', remove: 'puff', move: 'dust', redraw: 'sparkle' },
};
