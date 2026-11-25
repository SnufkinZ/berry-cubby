import { mix } from '../colour';
import { shade } from '../gate';
import { WARM_CABIN as P } from '../packs/warmCabin';
import { resolveArt } from '../stageA';
import { composite, lightStrength } from '../stageB';
import type { Art, Sheet } from '../types';

const sheet = (legend: Record<string, string>, rows: string[]): Sheet => ({ w: rows[0].length, h: rows.length, legend, rows });
const art = (...base: Sheet[]): Art => ({ grain: 'block', base });
const fill = (ref: string, w: number, h: number) => art(sheet({ a: ref }, Array(h).fill('a'.repeat(w))));
const ramp = (ref: string) => {
  const [t, c] = ref.split(':');
  return P.materials[t].colours[c].ramp;
};

describe('liquids', () => {
  const pond = resolveArt(art(sheet({ s: 'soil:loam', w: 'water:brook' }, [
    'swwwwwwwwwws',
    'swwwwwwwwwws',
    'swwwwwwwwwws',
    'swwwwwwwwwws',
    'swwwwwwwwwws',
    'swwwwwwwwwws',
    'swwwwwwwwwws',
    'swwwwwwwwwws',
    'swwwwwwwwwws',
    'ssssssssssss',
  ])), P, { phase: 0 });
  const at = (x: number, y: number) => pond.cells[y * pond.w + x];
  const brook = ramp('water:brook');

  it('lightens the waterline and darkens in depth bands', () => {
    const top = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(x => at(x, 0)?.tone));
    expect([...top].every(t => t === 3 || t === 4)).toBe(true);
    expect(at(5, 3)?.colour).toBe(brook[2]);
    expect(at(5, 4)?.colour).toBe(brook[1]);
    expect(at(5, 8)?.colour).toBe(brook[0]);
  });

  it('draws foam where the surface rows meet another block', () => {
    // (the soil's top corner is rounded off, so row 0 has no neighbour there)
    expect(at(1, 1)?.colour).toBe(brook[4]);
    expect(at(10, 1)?.colour).toBe(brook[4]);
    expect(at(1, 5)?.colour).not.toBe(brook[4]);
  });

  it('blinks glints with the phase, only near the surface', () => {
    const other = resolveArt(art(sheet({ w: 'water:brook' }, Array(4).fill('w'.repeat(60)))), P, { phase: 1 });
    const now = resolveArt(art(sheet({ w: 'water:brook' }, Array(4).fill('w'.repeat(60)))), P, { phase: 0 });
    const glints = (r: typeof now, row: number) => r.cells.slice(row * 60, row * 60 + 60).filter(c => c?.tone === 4).length;
    expect(glints(now, 0) + glints(now, 1) + glints(other, 0) + glints(other, 1)).toBeGreaterThan(0);
    expect(glints(now, 3)).toBe(0);
    expect(now).not.toEqual(other);
  });
});

describe('glare', () => {
  it('runs diagonal streaks from the lit corner of a glass pane', () => {
    const r = resolveArt(fill('glass:clear', 12, 12), P);
    const inner = (i: number) => i % 12 > 0 && i % 12 < 11 && i >= 12 && i < 132; // the outline has its own bevel
    const glare = r.cells.map((c, i) => (c?.tone === 4 && inner(i) ? [i % 12, Math.floor(i / 12)] : null)).filter(Boolean) as number[][];
    expect(glare.length).toBeGreaterThan(0);
    const sums = new Set(glare.map(([x, y]) => x + y));
    expect(sums.size).toBe(2);
  });
});

describe('cover', () => {
  it('uses the colour cover over the material cover', () => {
    const floor = resolveArt(fill('paint:ink', 5, 5), P);
    const run = (ref: string) =>
      composite([{ raster: floor, x: 0, y: 0 }, { raster: resolveArt(fill(ref, 3, 3), P), x: 1, y: 1 }], 5, 5, P);
    const ink = P.materials.paint.colours.ink.base;
    const centre = 2 * 5 + 2;
    expect(run('glass:clear').colour[centre]).toBe(mix(ink, P.materials.glass.colours.clear.base, 0.18));
    expect(run('glass:rose').colour[centre]).toBe(mix(ink, P.materials.glass.colours.rose.base, 0.42));
  });

  it('draws a glass outline at full cover', () => {
    const floor = resolveArt(fill('paint:ink', 5, 5), P);
    const pane = resolveArt(fill('glass:clear', 3, 3), P);
    const s = composite([{ raster: floor, x: 0, y: 0 }, { raster: pane, x: 1, y: 1 }], 5, 5, P);
    expect(s.colour[1 * 5 + 1]).toBe(pane.cells[0]!.colour);
  });
});

describe('reflection', () => {
  it('mirrors the cells above the surface and ripples alternate rows', () => {
    const sky = resolveArt(art(sheet({ a: 'paint:poppy', b: 'paint:sky' }, ['abab', 'bbbb'])), P);
    const water = resolveArt(fill('water:pool', 4, 2), P);
    const placed = [{ raster: sky, x: 0, y: 0 }, { raster: water, x: 0, y: 2 }];
    const s0 = composite(placed, 4, 4, P, { ripple: 0 });
    const s1 = composite(placed, 4, 4, P, { ripple: 1 });
    // the waterline (row 2) is a highlight: it stays on top of the reflection
    expect(s0.colour.slice(8, 12)).toEqual(water.cells.slice(0, 4).map(c => c!.colour));
    // row 3 (k = 1) mirrors row 0, shifted by the ripple
    expect(s0.colour.slice(12, 16)).not.toEqual(s1.colour.slice(12, 16));
    expect(s0.colour[13]).not.toBe(water.cells[5]?.colour);
  });

  it('does not mirror the material it lies on', () => {
    const floor = resolveArt(fill('planks:oak', 8, 8), P);
    const pool = resolveArt(fill('water:pool', 4, 3), P);
    const s = composite([{ raster: floor, x: 0, y: 0 }, { raster: pool, x: 2, y: 4 }], 8, 8, P);
    const own = pool.cells[1 * 4 + 1]!.colour;
    expect(s.colour[5 * 8 + 3]).toBe(mix(floor.cells[5 * 8 + 3]!.colour, own, P.materials.water.cover!));
  });
});

describe('light by surface', () => {
  it('quantizes strength into levels by distance', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(d => lightStrength(d, 6, 3))).toEqual([1, 1, 2 / 3, 2 / 3, 1 / 3, 1 / 3, 0]);
  });

  it('lifts and tints metal more than matte under the same lamp', () => {
    const lamp = resolveArt(fill('glow:candle', 1, 1), P);
    const brass = resolveArt(fill('paint:ink', 1, 1), P);
    const scene = (ref: string) => {
      const obj = resolveArt(art(sheet({ a: ref }, ['a'])), P);
      return composite([{ raster: brass, x: 0, y: 0 }, { raster: obj, x: 1, y: 0 }, { raster: lamp, x: 0, y: 0 }], 3, 1, P).colour[1]!;
    };
    const candle = P.materials.glow.colours.candle.base;
    const wool = 'wool:berry';
    const metal = 'metal:brass';
    // matte: tint only, no lift
    expect(scene(wool)).toBe(mix(P.materials.wool.colours.berry.ramp[2], candle, 0.29));
    // metal: lifted three ramp steps (clamped) then tinted more strongly
    expect(scene(metal)).toBe(mix(ramp(metal)[4], candle, 0.63));
  });

  it('lifts see-through glossy blocks such as ice, then shows them over what lies beneath', () => {
    const wall = resolveArt(fill('paint:ink', 9, 9), P);
    const ice = resolveArt(fill('ice:glacier', 5, 5), P);
    const lamp = resolveArt(fill('glow:candle', 1, 1), P);
    const lit = composite([{ raster: wall, x: 0, y: 0 }, { raster: ice, x: 2, y: 2 }, { raster: lamp, x: 0, y: 4 }], 9, 9, P);
    const dark = composite([{ raster: wall, x: 0, y: 0 }, { raster: ice, x: 2, y: 2 }], 9, 9, P);
    const at = 4 * 9 + 4; // the ice's centre, distance 4 from the lamp
    const ink = P.materials.paint.colours.ink.base;
    const own = ice.cells[2 * 5 + 2]!;
    const lifted = ramp('ice:glacier')[Math.min(4, own.tone + Math.round(2 * (2 / 3)))];
    const expected = mix(mix(ink, lifted, P.materials.ice.cover!), P.materials.glow.colours.candle.base, 0.36 * (2 / 3));
    expect(lit.colour[at]).toBe(expected);
    expect(lit.colour[at]).not.toBe(dark.colour[at]);
  });

  it('sinks metal one step deeper in shadow', () => {
    const floor = (ref: string) => resolveArt(art(sheet({ a: ref }, Array(8).fill('aaaaaaaa'))), P);
    const box = resolveArt(fill('planks:oak', 4, 4), P);
    const run = (ref: string) => composite([{ raster: floor(ref), x: 0, y: 0 }, { raster: box, x: 1, y: 1 }], 8, 8, P);
    const at = 3 * 8 + 5; // just past the box's straight end edge (its corners are rounded)
    expect(run('wool:berry').shadow[at] + 1).toBe(run('metal:brass').shadow[at]);
    const own = floor('metal:brass').cells[at]!.colour;
    expect(run('metal:brass').colour[at]).toBe(shade(P, own, run('metal:brass').shadow[at]));
  });
});
