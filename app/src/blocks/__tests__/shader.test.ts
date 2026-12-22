import { art1, rect, sheet } from '../build';
import { WARM_CABIN } from '../packs/warmCabin';
import { WARM_CABIN_SHADER } from '../packs/warmCabinShader';
import type { Piece } from '../playback';
import { makeShaderBuilder, resolveDraggedLight, skyAt, texel } from '../shaderBuffers';
import { centreLighting, tinted, frameInks, outlineOffsets } from '../centreLight';
import { demoScene, START } from '../../dev/blocksDemoScene';
const tick = { at: 0, phase: 0, ripple: 0, frames: {} };
const piece = (id: string, ref: string, x = 0, depth?: Piece['depth']): Piece => ({
  id,
  hash: ref,
  art: art1(rect(3, 3, ref)),
  x,
  y: 0,
  depth,
});
const flag = (s: ReturnType<ReturnType<typeof makeShaderBuilder>['build']>, x: number, y: number) => {
  const t = texel(s, x, y);
  return Math.floor(t.bytes[2][t.i] / 54) % 2;
};
describe('production shader material buffers', () => {
  const build = (pieces: Piece[]) => makeShaderBuilder(WARM_CABIN).build(pieces, 8, 6, tick);
  it.each(['glass:clear', 'mist:seafoam'])('classifies %s by its top solid backing', (ref) => {
    const cover = piece('renamed', ref);
    expect(flag(build([cover]), 1, 1)).toBe(1);
    expect(flag(build([piece('outside', 'paint:sky', 0, 'far'), cover]), 1, 1)).toBe(1);
    expect(flag(build([piece('inside', 'planks:oak'), { ...cover, depth: 'far' }]), 1, 1)).toBe(0);
    expect(
      flag(build([piece('outside', 'paint:sky', 0, 'far'), piece('inside', 'planks:oak'), cover]), 1, 1),
    ).toBe(0);
    expect(flag(build([cover, piece('bar', 'planks:oak')]), 1, 1)).toBe(0);
  });
  it('excludes bare empty cells, uncovered scenery and reflecting water', () => {
    for (const p of [[], [piece('sky', 'paint:sky', 0, 'far')], [piece('water', 'water:pool')]])
      expect(flag(build(p), 1, 1)).toBe(0);
  });
  it('sees the backing inside a jar as well as across pieces', () => {
    const jar = piece('vessel', 'glass:honey');
    jar.art = { ...jar.art, base: [rect(3, 3, 'paint:honey'), ...jar.art.base] };
    const s = build([jar]);
    expect(flag(s, 1, 1)).toBe(0);
    const { bytes, i } = texel(s, 1, 1);
    expect(bytes[1][i + 1]).toBeGreaterThan(0);
    expect(bytes[1][i + 1]).toBeLessThan(bytes[1][i]);
  });
  it('separates the real window halves and excludes the entire honey jar', () => {
    const s = makeShaderBuilder(WARM_CABIN).build(demoScene(START), 106, 96, tick);
    expect([flag(s, 15, 15), flag(s, 22, 15), flag(s, 28, 15)]).toEqual([1, 0, 1]);
    for (let y = 9; y < 20; y++) for (let x = 66; x < 76; x++) expect(flag(s, x, y)).toBe(0);
  });
  it('samples the prepared smooth beam and landing field at a glyph or actor centre', () => {
    const page = build([piece('label', 'paint:inkblue')]);
    const field = new Uint8Array(4 * page.w * page.h);
    const sky = skyAt(WARM_CABIN_SHADER, 18);
    field.set([64, 32, 16, 255], 4 * (page.w + 1));
    for (const [x, amount] of [[1.5, 112 / 255], [2, 56 / 255], [2.5, 0]]) {
      const base = centreLighting(page, WARM_CABIN_SHADER, sky, x, 1.5);
      const lit = centreLighting({ ...page, windowField: field }, WARM_CABIN_SHADER, sky, x, 1.5);
      lit.forEach((v, i) => expect(v - base[i]).toBeCloseTo(amount * sky.sunlight[i]));
    }
  });
  it('rebuilds only touched tiles and propagates joined waterlines across tile rows', () => {
    const b = makeShaderBuilder(WARM_CABIN),
      glass = piece('a', 'glass:clear');
    const scene = (p: Piece[]) => b.build(p, 96, 96, tick);
    const a = scene([glass]),
      next = scene([{ ...glass, x: 32 }]);
    expect(a.rebuilt).toBe(9);
    expect(next.rebuilt).toBe(2);
    expect(next.tiles[2]).toBe(a.tiles[2]);
    expect(scene([{ ...glass, x: 32 }]).rebuilt).toBe(0);
    const pond = { ...piece('pond', 'water:pool'), art: art1(rect(3, 70, 'water:pool')), hash: 'long' };
    const getDepth = (s: typeof a) => {
      const t = texel(s, 1, 64);
      return t.bytes[2][t.i + 2];
    };
    expect(getDepth(scene([pond]))).toBe(64);
    expect(getDepth(scene([pond, { ...piece('bridge', 'planks:oak'), y: 30 }]))).toBe(31);
  });
  it('keeps material stops, leaves covered art fully lit, and lights the exposed note just like its surroundings', () => {
    const b = makeShaderBuilder(WARM_CABIN),
      bg = piece('note', 'paint:inkblue:4');
    const s = b.build(
      [bg, piece('sticker', 'planks:oak', 2)],
      8,
      6,
      tick,
    );
    const a = texel(s, 1, 1),
      c = texel(s, 2, 1);
    expect(a.bytes[1][a.i + 2]).toBe(255);
    expect(c.bytes[1][c.i + 2]).toBe(255);
    expect([...a.bytes[0].slice(a.i, a.i + 3)]).toEqual(
      WARM_CABIN.materials.paint.colours.inkblue.ramp[4]
        .slice(1)
        .match(/../g)!
        .map((v) => parseInt(v, 16)),
    );
    const sky = skyAt(WARM_CABIN_SHADER, 0),
      tint = centreLighting(s, WARM_CABIN_SHADER, sky, 1.5, 1.5);
    expect(tinted('#ffffff', tint, 0, 0.72)).toBe('#ffffff');
    expect(tinted('#ffffff', tint, 1, 0.72)).not.toBe('#ffffff');
  });
  it('clamps each incident sky channel after interpolation and leaves the noon sky intact', () => {
    const channels = (hour: number) => skyAt(WARM_CABIN_SHADER, hour).sky.map(c => Math.round(c * 255));
    expect(channels(0)).toEqual([0x68, 0x7a, 0x9e]);
    expect(channels(3)).toEqual([0x6d, 0x7a, 0x9e]);
    expect(channels(12)).toEqual([0xb5, 0xcc, 0xd9]);
  });

  it('preserves default glyph and outline ink at midnight and beside a lamp, and tints both at lit=1', () => {
    const pack = WARM_CABIN_SHADER;
    const ink = WARM_CABIN.text.ink;
    const paper = WARM_CABIN.text.paper;
    const wall = piece('sign', 'planks:birch');
    const dark = build([wall]);
    const warm = build([wall, piece('lamp', 'glow:honey', 3)]);
    const sky = skyAt(pack, 0);
    for (const scene of [dark, warm]) {
      expect(frameInks(ink, paper, undefined, 1, 1, [scene], pack, sky)).toEqual({
        fill: [ink], outline: [paper],
      });
      const lit = frameInks(ink, paper, 1, 1, 1, [scene], pack, sky);
      const light = centreLighting(scene, pack, sky, 1, 1);
      expect(lit.fill).toEqual([tinted(ink, light, 1, pack.grade.shoulder)]);
      expect(lit.outline).toEqual([tinted(paper, light, 1, pack.grade.shoulder)]);
      expect(lit.fill[0].toLowerCase()).not.toBe(ink.toLowerCase());
    }
    const animated = frameInks(ink, paper, 1, 1, 1, [dark, warm], pack, sky);
    expect(new Set(animated.fill).size).toBe(2);
    expect(new Set(animated.outline).size).toBe(2);
  });

  it.each([1, 2.625, 3])('covers all eight directions at one device pixel at density %s', density => {
    const offsets = outlineOffsets(density);
    expect(new Set(offsets.map(([x, y]) => Math.sign(x) + ',' + Math.sign(y)))).toEqual(
      new Set(['-1,0', '-1,-1', '0,-1', '1,-1', '1,0', '1,1', '0,1', '-1,1']),
    );
    for (const [x, y] of offsets) expect(Math.hypot(x, y) * density).toBeCloseTo(1);
  });

  it('keeps a held piece bound to its current light slot and animated emitter centre', () => {
    const builder = makeShaderBuilder(WARM_CABIN);
    const lamps = Array.from({ length: 5 }, (_, i) => piece('l' + i, 'glow:honey', i * 10));
    const frame = (column: number) => sheet(3, 1, (x) => (x === column ? 'glow:honey' : null));
    lamps[0].art = { ...art1(rect(3, 1, 'paint:ink')), frames: { fps: 4, sheets: [[frame(0)], [frame(2)]] } };
    const target = { id: 'l0', x: 20.25, y: 3 };
    const resolve = (viewX: number, frame: number) => {
      const scene = builder.build(
        lamps,
        64,
        8,
        { ...tick, frames: { l0: frame } },
        { x: viewX, y: 0, w: 3, h: 3 },
      );
      return resolveDraggedLight(scene.lights, target);
    };
    expect(resolve(0, 0)).toEqual({ index: 0, x: 20.75, y: 3.5 });
    expect(resolve(10, 1)).toEqual({ index: 1, x: 22.75, y: 3.5 });
    expect(resolve(40, 0)).toBeNull();
    lamps[0] = { ...lamps[0], x: 20, y: 3 };
    expect(resolve(19, 1)).toEqual({ index: 1, x: 22.75, y: 3.5 });
  });
  it('selects four nearby emitting pieces independently of their IDs and wraps the sky at midnight', () => {
    const lamps = Array.from({ length: 5 }, (_, i) => piece('l' + i, 'glow:honey', i * 10));
    const s = makeShaderBuilder(WARM_CABIN).build(lamps, 64, 8, tick, { x: 40, y: 0, w: 3, h: 3 });
    expect(s.lights.map((l) => l.id)).toEqual(['l4', 'l3', 'l2', 'l1']);
    expect(s.lights[0].x).toBe(41.5);
    expect(s.lights[0].radius).toBeGreaterThan(0);
    expect(skyAt(WARM_CABIN_SHADER, 24)).toEqual(skyAt(WARM_CABIN_SHADER, 0));
    expect(skyAt(WARM_CABIN_SHADER, 23).daylight).toBe(0);
  });
});

it('casts one soft shadow from something one block thick, without stripes', () => {
  const rail: Piece = { id: 'rail', hash: 'rail', art: art1(rect(40, 1, 'planks:oak')), x: 0, y: 2 };
  const floor: Piece = { id: 'floor', hash: 'floor', art: art1(rect(40, 40, 'paint:sky')), x: 0, y: 0 };
  const scene = makeShaderBuilder(WARM_CABIN).build([floor, rail], 40, 40, tick);
  const sky = skyAt(WARM_CABIN_SHADER, 17);
  const light = Array.from({ length: 160 }, (_, i) => centreLighting(scene, WARM_CABIN_SHADER, sky, 20.3, 4.05 + i / 10)[0]);
  // Away from the rail it only ever gets lighter.
  light.slice(1).forEach((v, i) => expect(v).toBeGreaterThan(light[i] - 0.004));
  expect(light.at(-1)! - light[0]).toBeGreaterThan(0.05);
});
