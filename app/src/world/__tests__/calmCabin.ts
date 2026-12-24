/**
 * Style pack "Calm Cabin": the look of the motion sample (design/motion.html),
 * for the rooms of the world engine's tests (docs/ui/design_world_engine.md §7.4).
 * Warm Cabin's materials with wider, paler boards, fewer shades on a face,
 * controls whose edge and depth are drawn in their own blocks, and plain light.
 */
import { sheet } from '../../blocks/build.ts';
import type { Art, BlockRef, ControlKind, PackColour, ShaderPack, StylePack } from '../../blocks/types.ts';
import { WARM_CABIN } from '../../blocks/packs/warmCabin.ts';
import { WARM_CABIN_SHADER } from '../../blocks/packs/warmCabinShader.ts';

const { planks, plaster } = WARM_CABIN.materials;

/** Walls: boards one step apart, with a seam that is clear and never dark. */
const BIRCH: PackColour = { base: '#EFCFB2', ramp: ['#DDB491', '#EBC8A9', '#EFCFB2', '#F2D5BA', '#F8E2CC'] };
const CHERRY: PackColour = { base: '#EBC3C0', ramp: ['#D5A3A1', '#E6BBB8', '#EBC3C0', '#EFCBC7', '#F6DCD8'] };
/** Furniture, posts and controls. */
const WALNUT: PackColour = { base: '#A8623F', ramp: ['#6B3826', '#7E4630', '#A8623F', '#C98056', '#DE9A6E'] };
const OAK: PackColour = { base: '#E9A06B', ramp: ['#B5653F', '#CF8150', '#E9A06B', '#F3BE90', '#FAD5B0'] };

interface Face { edge: BlockRef; top: BlockRef; face: BlockRef; low: BlockRef }

/**
 * A control: edge, a light row on top, its face, a darker row below. Rounded
 * by leaving the corner out, so what lies behind shows there.
 */
function control({ edge, top, face, low }: Face, round = 1): Art {
  const n = 2 * round + 7;
  const at = (x: number, y: number) => {
    const inset = round - Math.min(y, n - 1 - y);
    const from = Math.max(0, inset);
    if (x < from || x > n - 1 - from) return null;
    if (x === from || x === n - 1 - from || y === 0 || y === n - 1) return edge;
    // The stair of a round corner is edge on both sides of each step.
    if (inset > 0 && (x === from + 1 || x === n - 2 - from)) return edge;
    return y === 1 ? top : y === n - 2 ? low : face;
  };
  const ring = (ref: BlockRef) => (x: number, y: number) => {
    const cell = at(x, y);
    return cell === edge ? ref : null;
  };
  const side = round + 2;
  const stretch = { kind: 'nine' as const, left: side, right: side, top: side, bottom: side };
  return {
    grain: 'block',
    base: [{ ...sheet(n, n, at), stretch }],
    states: {
      pressed: { offset: { x: 0, y: 1 } },
      focus: { sheets: [{ ...sheet(n, n, ring('paint:ink')), stretch }] },
      disabled: { sheets: [{ ...sheet(n, n, (x, y) => at(x, y) && (at(x, y) === edge ? 'planks:ash' : 'stone:chalk')), stretch }], replace: true },
      checked: { sheets: [{ ...sheet(n, n, ring('planks:pine')), stretch }] },
      selected: { sheets: [{ ...sheet(n, n, ring('stone:jade')), stretch }] },
    },
  };
}

const TICK = ['.........', '.eeeeeee.', '.eoooooe.', '.eoooooe.', '.eoooooe.', '.eoooooe.', '.eoooooe.', '.eeeeeee.', '.........'];

/** A row of paper with a box to tick. The box stays in the sheet's fixed corner. */
function checkbox(): Art {
  const left = 13, w = left + 5, h = 14;
  const mark = (checked: boolean) => (x: number, y: number): BlockRef => {
    if (!x || !y || x === w - 1 || y === h - 1) return 'planks:birch:0';
    const c = TICK[y - 2]?.[x - 2];
    return c === 'e' ? 'planks:walnut:1' : c === 'o' && checked ? 'grass:emerald' : 'paint:cream';
  };
  const stretch = { kind: 'nine' as const, left, right: 2, top: 12, bottom: 1 };
  const ring = (ref: BlockRef) => ({ ...sheet(w, h, (x, y) => (!x || !y || x === w - 1 || y === h - 1 ? ref : null)), stretch });
  return {
    grain: 'block',
    base: [{ ...sheet(w, h, mark(false)), stretch }],
    states: {
      checked: { sheets: [{ ...sheet(w, h, mark(true)), stretch }], replace: true },
      pressed: { offset: { x: 0, y: 1 } },
      focus: { sheets: [ring('paint:ink')] },
      selected: { sheets: [ring('stone:jade')] },
      disabled: { sheets: [ring('planks:ash')] },
    },
  };
}

const button = control({ edge: 'planks:oak:0', top: 'paint:pumpkin:3', face: 'paint:pumpkin:2', low: 'paint:pumpkin:1' });
const portal = control({ edge: 'brick:rose:0', top: 'felt:peach:3', face: 'felt:peach:2', low: 'felt:peach:1' });
const skins: Record<ControlKind, Art> = { ...WARM_CABIN.skins, button, portal, checkbox: checkbox() };

export const CALM_CABIN: StylePack = {
  ...WARM_CABIN,
  id: 'calm-cabin',
  name: 'packs.calm_cabin',
  skins,
  // The seams of these boards are darker than Warm Cabin's, so text stands on fewer of them.
  textOn: { ...WARM_CABIN.textOn, 'planks:oak': [], 'planks:pine': [], 'planks:ash': [], 'planks:birch': ['ink', 'cocoa'] },
  materials: {
    ...WARM_CABIN.materials,
    planks: {
      ...planks,
      colours: { ...planks.colours, birch: BIRCH, cherry: CHERRY, walnut: WALNUT, oak: OAK },
      pattern: { kind: 'boards', h: 7, len: [18, 40], seam: -2, tones: 0.18 },
      edges: { lip: false },
    },
    plaster: { ...plaster, pattern: { kind: 'flat' } },
  },
};

/** Evenings stay warm and light enough for the dark ink of the text; only the windows and the lamps say it is night. */
const INDOORS: Record<number, string> = { 0: '#CBBAC6', 6: '#D1BFC0', 12: '#A9B5BE', 18: '#CDBBBF', 22: '#CBBAC6' };

const SUN = 0.6;

/** Plain light: one soft sun, lamps, contact and short shadows. No haze and no halo over the page. */
export const CALM_CABIN_SHADER: ShaderPack = {
  ...WARM_CABIN_SHADER,
  id: 'calm-cabin',
  name: 'packs.calm_cabin',
  ambient: 1,
  occlusion: 0.12,
  shadow: { strength: 0.5, softness: 0.05 },
  viewerHalo: { ...WARM_CABIN_SHADER.viewerHalo, strength: 0 },
  bloom: 0.3,
  haze: { far: 0, mid: 0, near: 0 },
  // The sun warms a face and does not bleach it; its beam through the window keeps its strength.
  exterior: WARM_CABIN_SHADER.exterior.map((key) => ({ ...key, strength: key.strength * SUN })),
  windowLight: { ...WARM_CABIN_SHADER.windowLight, strength: WARM_CABIN_SHADER.windowLight.strength / SUN },
  skyFloor: '#B4A5B2',
  sky: WARM_CABIN_SHADER.sky.map((key) => ({ ...key, sky: INDOORS[key.hour] ?? key.sky })),
};
