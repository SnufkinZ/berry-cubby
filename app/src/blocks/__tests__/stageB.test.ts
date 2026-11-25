import { mix } from '../colour';
import { shade } from '../gate';
import { WARM_CABIN as P } from '../packs/warmCabin';
import { resolveArt } from '../stageA';
import { composite, shadowStep } from '../stageB';
import type { Art } from '../types';

const fill = (ref: string, w: number, h: number): Art => ({
  grain: 'block',
  base: [{ w, h, legend: { a: ref }, rows: Array(h).fill('a'.repeat(w)) }],
});
const paintBase = (c: string) => P.materials.paint.colours[c].base;

describe('stage B', () => {
  it('maps height differences to depth steps', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(shadowStep)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });

  it('casts a shadow down and toward the end, fading over its reach', () => {
    const floor = resolveArt(fill('paint:cream', 12, 12), P); // thickness 1
    const box = resolveArt(fill('planks:oak', 4, 4), P); // thickness 3 → Δ 3 → step 2
    const s = composite([{ raster: floor, x: 0, y: 0 }, { raster: box, x: 2, y: 2 }], 12, 12, P);
    const at = (x: number, y: number) => y * 12 + x;
    expect(s.height[at(3, 3)]).toBe(4);
    // along the box's straight end edge (its corners are rounded off)
    expect(s.shadow[at(6, 4)]).toBe(2);
    expect(s.shadow[at(7, 5)]).toBe(1);
    expect(s.shadow[at(8, 6)]).toBe(0);
    expect(s.shadow[at(1, 1)]).toBe(0);
    expect(s.colour[at(6, 4)]).toBe(shade(P, paintBase('cream'), 2));
    expect(s.colour[at(0, 0)]).toBe(paintBase('cream'));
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
    expect(s.colour[0]).toBe(P.materials.glow.colours.honey.base);
    // quantized: only `levels` distinct lit colours
    expect(new Set(s.colour.slice(1, 7)).size).toBeLessThanOrEqual(P.light.levels);
  });

  it('gives the same scene for the same input', () => {
    const a = resolveArt(fill('stone:river', 6, 6), P);
    const run = () => composite([{ raster: a, x: 1, y: 1 }], 9, 9, P);
    expect(run()).toEqual(run());
  });
});
