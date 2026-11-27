/**
 * Style pack v1 "Warm Cabin" (docs/ui/design_block_world.md §4.3). Data only.
 * Quiet faces (0.3.0): broad boards, bricks and facets at the scale of the
 * atmosphere reference art, detail at joins and edges. Wood, glass, ice,
 * metal and tile take a lip on the outline facing the light; paper, plaster,
 * cloth and wool end at their own colour. Connected materials meet at a
 * soft seam.
 */
import { cabinChrome, cabinIcons } from './warmCabinChrome.ts';
import { cabinSkins } from './warmCabinSkins.ts';
import { BLOCK_TYPES } from '../catalog.ts';
import type { EdgeRule, JoinRule, MaterialStyle, PatternRule, StylePack } from '../types.ts';
import { COLOURS, TEXT } from './warmCabinColours.ts';
import { TEXT_ON } from './warmCabinText.ts';

const LIPPED: EdgeRule = { lip: true, round: true };
const CLEAR: EdgeRule = { lip: true };
const ROUND: EdgeRule = { lip: false, round: true };
const FLAT: EdgeRule = { lip: false };

const LOOK: Record<string, { pattern: PatternRule; edges: EdgeRule }> = {
  soil: { pattern: { kind: 'pockets', len: [2, 3], density: 0.25, offset: -1 }, edges: ROUND },
  grass: { pattern: { kind: 'pockets', len: [1, 2], density: 0.2, offset: 1 }, edges: ROUND },
  stone: { pattern: { kind: 'facets', size: [5, 12] }, edges: ROUND },
  ice: { pattern: { kind: 'flat' }, edges: CLEAR },
  log: { pattern: { kind: 'fibre', dir: 'v', len: 6, density: 0.12 }, edges: LIPPED },
  planks: { pattern: { kind: 'boards', h: 6, len: [16, 40], seam: -1, grain: { len: [3, 8], share: 0.4 } }, edges: LIPPED },
  leaves: { pattern: { kind: 'facets', size: [3, 7] }, edges: ROUND },
  sand: { pattern: { kind: 'pockets', len: [1, 2], density: 0.15, offset: 1 }, edges: ROUND },
  snow: { pattern: { kind: 'flat' }, edges: ROUND },
  flower: { pattern: { kind: 'flat' }, edges: FLAT },
  vine: { pattern: { kind: 'flat' }, edges: FLAT },
  brick: { pattern: { kind: 'bond', w: 10, h: 5, line: -1 }, edges: ROUND },
  metal: { pattern: { kind: 'flat' }, edges: CLEAR },
  glass: { pattern: { kind: 'flat' }, edges: CLEAR },
  tile: { pattern: { kind: 'grid', step: 6, offset: -1 }, edges: CLEAR },
  plaster: { pattern: { kind: 'pockets', len: [2, 3], density: 0.03, offset: -1 }, edges: FLAT },
  cloth: { pattern: { kind: 'hem', w: 1, offset: -1 }, edges: FLAT },
  wool: { pattern: { kind: 'hem', w: 2, offset: -1 }, edges: ROUND },
  leather: { pattern: { kind: 'flat' }, edges: ROUND },
  kraft: { pattern: { kind: 'fibre', dir: 'h', len: 5, density: 0.08 }, edges: FLAT },
  dotted: { pattern: { kind: 'dots', step: 4, offset: -1 }, edges: FLAT },
  grid: { pattern: { kind: 'grid', step: 5, offset: -1 }, edges: FLAT },
  washi: { pattern: { kind: 'dots', step: 3, offset: 1 }, edges: FLAT },
  torn: { pattern: { kind: 'flat' }, edges: FLAT },
  rim: { pattern: { kind: 'flat' }, edges: FLAT },
  felt: { pattern: { kind: 'flat' }, edges: ROUND },
  cardboard: { pattern: { kind: 'fibre', dir: 'h', len: 6, density: 0.15 }, edges: FLAT },
  water: { pattern: { kind: 'flat' }, edges: FLAT },
  stream: { pattern: { kind: 'fibre', dir: 'v', len: 3, density: 0.3, cycle: { fps: 8 } }, edges: FLAT },
  fire: { pattern: { kind: 'noise', amount: 0.5, cycle: { fps: 8 } }, edges: FLAT },
  glow: { pattern: { kind: 'flat' }, edges: FLAT },
  cloud: { pattern: { kind: 'flat' }, edges: ROUND },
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
  skins: cabinSkins,
  page: { backdrop: 'planks:birch', text: 'ink' },
  name: 'packs.warm_cabin',
  version: 1,
  materials: materials(),
  contact: 1,
  glass: { glass: 0.18, mist: 0.34 },
  light: {
    levels: 3,
    emit: 1,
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
  chrome: cabinChrome,
  icons: cabinIcons,
  transitions: { add: 'pop', remove: 'puff', move: 'dust', redraw: 'sparkle' },
};
