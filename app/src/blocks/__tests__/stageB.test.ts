import { mix } from '../colour';
import { WARM_CABIN as P } from '../packs/warmCabin';
import { resolveArt } from '../stageA';
import { composite } from '../stageB';
import type { Art } from '../types';

const fill = (ref: string, w: number, h: number): Art => ({
  grain: 'block',
  base: [{ w, h, legend: { a: ref }, rows: Array(h).fill('a'.repeat(w)) }],
});
const paintBase = (c: string) => P.materials.paint.colours[c].base;

describe('stage B', () => {
  const at = (x: number, y: number) => y * 12 + x;
  const cream = P.materials.paint.colours.cream.ramp;
  const floor = resolveArt(fill('paint:cream', 12, 12), P);

  it('darkens only what a piece rests on, one block deep, for its own width', () => {
    const box = resolveArt(fill('paint:ink', 4, 4), P); // rows 2–5, columns 2–5
    const s = composite([{ raster: floor, x: 0, y: 0 }, { raster: box, x: 2, y: 2 }], 12, 12, P);
    for (let x = 2; x <= 5; x++) expect(s.contact[at(x, 6)]).toBe(P.contact);
    expect(s.colour[at(3, 6)]).toBe(cream[2 - P.contact]);
    // height alone casts nothing: not beside it, not above it, not further down
    expect(s.contact[at(1, 6)]).toBe(0);
    expect(s.contact[at(6, 4)]).toBe(0);
    expect(s.contact[at(3, 1)]).toBe(0);
    expect(s.contact[at(3, 7)]).toBe(0);
    expect(s.colour[at(0, 0)]).toBe(paintBase('cream'));
  });

  it('rests on declared supports only, and an empty list touches nothing', () => {
    const hooked = resolveArt({ ...fill('paint:ink', 4, 4), support: [{ x: 1, y: 3, w: 1 }] }, P);
    const s = composite([{ raster: floor, x: 0, y: 0 }, { raster: hooked, x: 2, y: 2 }], 12, 12, P);
    expect(s.contact.filter(c => c > 0)).toHaveLength(1);
    expect(s.contact[at(3, 6)]).toBe(P.contact);
    const cloud = resolveArt({ ...fill('paint:ink', 4, 4), support: [] }, P);
    const c = composite([{ raster: floor, x: 0, y: 0 }, { raster: cloud, x: 2, y: 2 }], 12, 12, P);
    expect(c.contact.every(v => v === 0)).toBe(true);
  });

  it('never darkens a piece drawn later, nor the piece itself', () => {
    const box = resolveArt(fill('paint:ink', 4, 4), P);
    const rug = resolveArt(fill('paint:berry', 12, 2), P);
    const s = composite([{ raster: box, x: 2, y: 2 }, { raster: rug, x: 0, y: 6 }], 12, 12, P);
    expect(s.contact.every(v => v === 0)).toBe(true);
  });

  it('draws emitters lighter, so the light source is the brightest thing near it', () => {
    const lamp = resolveArt(fill('glow:candle', 2, 2), P);
    const s = composite([{ raster: floor, x: 0, y: 0 }, { raster: lamp, x: 5, y: 2 }], 12, 12, P);
    const candle = P.materials.glow.colours.candle.ramp;
    expect(s.colour[at(5, 2)]).toBe(candle[2 + P.light.emit]);
  });

  it('applies a state offset when placing', () => {
    const r = { ...resolveArt(fill('paint:ink', 1, 1), P), offset: { x: 0, y: 1 } };
    const s = composite([{ raster: r, x: 0, y: 0 }], 2, 2, P);
    expect(s.ref).toEqual([null, null, 'paint:ink', null]);
  });

  it('shows what lies beneath glass from another art', () => {
    const floor = resolveArt(fill('paint:poppy', 5, 5), P);
    const pane = resolveArt(fill('glass:clear', 3, 3), P);
    const s = composite([{ raster: floor, x: 0, y: 0 }, { raster: pane, x: 1, y: 1 }], 5, 5, P);
    const glass = P.materials.glass.colours.clear.base;
    expect(s.colour[12]).toBe(mix(paintBase('poppy'), glass, P.materials.glass.cover!));
    expect(s.ref[12]).toBe('glass:clear');
  });

  it('tints cells within a light radius, stronger when closer', () => {
    const floor = resolveArt(fill('paint:ink', 15, 1), P);
    const lamp = resolveArt(fill('glow:honey', 1, 1), P); // light 6
    const s = composite([{ raster: floor, x: 0, y: 0 }, { raster: lamp, x: 0, y: 0 }], 15, 1, P);
    const ink = paintBase('ink');
    expect(s.colour[1]).not.toBe(ink);
    expect(s.colour[6]).not.toBe(ink);
    expect(s.colour[7]).toBe(ink);
    // the emitter itself is drawn lighter
    expect(s.colour[0]).toBe(P.materials.glow.colours.honey.ramp[2 + P.light.emit]);
    // quantized: only `levels` distinct lit colours
    expect(new Set(s.colour.slice(1, 7)).size).toBeLessThanOrEqual(P.light.levels);
  });

  it('gives the same scene for the same input', () => {
    const a = resolveArt(fill('stone:river', 6, 6), P);
    const run = () => composite([{ raster: a, x: 1, y: 1 }], 9, 9, P);
    expect(run()).toEqual(run());
  });
});

describe('stage B, light she shapes (§5.9.5)', () => {
  const W = 40, H = 30;
  const wall = resolveArt(fill('paint:cream', W, H), P);
  const lift = (s: ReturnType<typeof composite>, x: number, y: number) => (s.colour[y * W + x] !== wall.cells[y * W + x]!.colour ? 1 : 0);
  const litCells = (s: ReturnType<typeof composite>) => {
    let n = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) n += lift(s, x, y);
    return n;
  };
  // An L of glow: a row along the top and a column down the left.
  const L: Art = { grain: 'block', base: [{ w: 12, h: 12, legend: { a: 'glow:honey' },
    rows: ['a'.repeat(12), ...Array(11).fill('a' + '.'.repeat(11))] }] };
  const lamp = resolveArt(L, P);
  const scene = (light?: object) => composite([{ raster: wall, x: 0, y: 0 }, { raster: lamp, x: 4, y: 4, ...(light && { light }) }], W, H, P);

  it('lights a shaped piece as one light: an area from its cells, a point from their centre', () => {
    const area = scene({ shape: 'area', reach: 6 });
    const point = scene({ shape: 'point', reach: 6 });
    // Below the far end of the top row: an area light reaches it, a point at the centre does not.
    expect(lift(area, 15, 7)).toBe(1);
    expect(lift(point, 15, 7)).toBe(0);
    expect(litCells(area)).toBeGreaterThan(litCells(point));
  });

  it('casts one cone for a spot of many blocks, not one per block', () => {
    const spot = scene({ shape: 'spot', reach: 20, aim: 90, cone: 30, edge: 0 });
    // The centre of the L's cells is near (6.6, 6.6) on the page; straight below it is lit,
    // well to the side at the same depth is outside the cone.
    expect(lift(spot, 7, 22)).toBe(1);
    expect(lift(spot, 20, 22)).toBe(0);
  });

  it('keeps the light of 0.6.1 for a piece with no shape: each block lights around itself', () => {
    const plain = scene();
    // Beside both far ends of the L, within a block's own radius (6) of them, and not between.
    expect(lift(plain, 20, 5)).toBe(1);
    expect(lift(plain, 5, 20)).toBe(1);
    expect(lift(plain, 18, 18)).toBe(0);
  });
});
