import { art1, rect } from '../build';
import { mix } from '../colour';
import { WARM_CABIN } from '../packs/warmCabin';
import { WARM_CABIN_SHADER as pack } from '../packs/warmCabinShader';
import { makeSceneBuilder, playback, requiresSharedScene, type Piece } from '../playback';
import { makeShaderBuilder, skyAt, texel } from '../shaderBuffers';
import { flatWindowSky, windowSkyAt } from '../windowLightSky';

const rest = { at: 0, phase: 0, ripple: 0, frames: {} };
const piece = (id: string, ref: string, depth?: Piece['depth']): Piece => ({
  id, hash: ref, x: 0, y: 0, art: art1(rect(3, 3, ref)), depth,
});
const backdrop = { ...piece('base', 'paint:ink', 'far'), pageBackdrop: true } as const;
const farArt = piece('scenery', 'paint:ink', 'far');

it('shares the east-to-west solar arc and eases cyclically through every exterior keyframe', () => {
  const [east, noon, west] = [6, 12, 18].map(hour => windowSkyAt(pack, hour));
  expect(east.sun[0]).toBeGreaterThan(0);
  expect(noon.sun[0]).toBeCloseTo(0);
  expect(west.sun[0]).toBeLessThan(0);
  expect(noon.sun[2]).toBeGreaterThan(3 * east.sun[2]);
  expect(west.sun[2]).toBeCloseTo(east.sun[2]);
  expect(west.sunlight[2]).toBeLessThan(noon.sunlight[2]);
  expect(skyAt(pack, 18).sunlight).toEqual(west.sunlight);
  expect(flatWindowSky(pack, 19.5)).toBe('#64739E');
  expect(windowSkyAt(pack, -1)).toEqual(windowSkyAt(pack, 23));
  for (const h of [19, 19.5, 22, 0, 4, 5]) expect(windowSkyAt(pack, h).daylight).toBe(0);
  for (const { hour } of pack.exterior) {
    const a = windowSkyAt(pack, hour - 0.00001), b = windowSkyAt(pack, hour + 0.00001);
    for (const key of ['sky', 'sun', 'sunlight'] as const)
      a[key].forEach((v, i) => expect(v).toBeCloseTo(b[key][i], 4));
    expect(a.daylight).toBeCloseTo(b.daylight, 4);
  }
});

it('reads exterior data from the selected pack, with optional direct colours independent of indoor ambient', () => {
  const exterior = [
    { hour: 2, sky: '#000000', strength: 0 },
    { hour: 12, sky: '#257700', sun: '#FF8800', strength: 0.2 },
    { hour: 20, sky: '#000000', strength: 0 },
  ];
  const custom = { ...pack, exterior };
  expect(flatWindowSky(custom, 12)).toBe('#257700');
  expect(windowSkyAt(custom, 8).sunlight).toEqual([1, 0x88 / 255, 0]);
  expect(skyAt(custom, 12).daylight).toBe(0.2);
  expect(skyAt(custom, 12).sky).toEqual(skyAt(pack, 12).sky);
  expect(windowSkyAt({ exterior: [{ hour: 0, sky: '#000000', strength: 0 }] }, 5).sunlight).toEqual([1, 1, 1]);
});

it.each(['glass:clear', 'mist:seafoam'])('distinguishes an unbacked %s from far art and solid indoor backing', ref => {
  const pane = piece('glazing', ref);
  const b = makeShaderBuilder(WARM_CABIN);
  const state = (pieces: Piece[]) => {
    const { bytes, i } = texel(b.build(pieces, 3, 3, rest), 1, 1);
    return Math.floor(bytes[2][i] / 27) % 4;
  };
  expect(state([pane])).toBe(2);
  expect(state([backdrop, pane])).toBe(2);
  expect(state([backdrop, farArt, pane])).toBe(3);
  expect(state([backdrop, piece('wall', 'planks:oak'), pane])).toBe(0);
  expect(state([backdrop])).toBe(0);
  expect(state([backdrop, piece('water', 'water:brook')])).toBe(1);
  expect(requiresSharedScene(pane.art)).toBe(true);
  expect(requiresSharedScene(piece('plain', 'paint:ink').art)).toBe(false);
});

it('recolours only empty sky behind fallback glass and reuses tiles that cannot see the window', () => {
  const pane = piece('pane', 'glass:clear');
  const right = { ...piece('right', 'planks:oak'), x: 35 };
  const b = makeSceneBuilder(WARM_CABIN);
  const src = [backdrop, pane, right];
  const flat = (pieces: Piece[], hour: number) => playback(pieces, WARM_CABIN, 40, 3, true, b, flatWindowSky(pack, hour));
  const centre = (p: ReturnType<typeof flat>) => {
    const tile = p.data.get(p.tiles[0].keys[0])!;
    const start = 4 * (tile.w + 1);
    return '#' + [...tile.bytes.slice(start, start + 3)].map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  const sky = flatWindowSky(pack, 0);
  const material = WARM_CABIN.materials.glass;
  const cover = material.colours.clear.cover ?? material.cover ?? WARM_CABIN.glass.glass;
  const glass = b.raster(pane, rest).cells[4]!.colour;
  const night = flat(src, 0), day = flat(src, 12);
  expect(centre(night)).toBe(mix(sky, glass, cover));
  expect(centre(night)).not.toBe(centre(day));
  expect(day.data.get(day.tiles[1].keys[0])).toBe(night.data.get(night.tiles[1].keys[0]));
  expect(centre(flat([backdrop, farArt, pane], 0))).toBe(centre(flat([backdrop, farArt, pane], 12)));
  expect(centre(flat([backdrop], 0))).toBe(centre(flat([backdrop], 12)));
});
