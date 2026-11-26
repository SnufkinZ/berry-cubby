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
