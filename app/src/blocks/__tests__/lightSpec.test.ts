import { WARM_CABIN_SHADER } from '../packs/warmCabinShader';
import { coneFactor, lightFalloff, lightFromProps, lightOrigin, outOfRange, pickLights, resolveLight } from '../lightSpec';

const pack = WARM_CABIN_SHADER;

it('reproduces the light of 0.6.1 when she sets nothing', () => {
  const r = resolveLight(undefined, 6, pack);
  expect(r).toMatchObject({ shape: 'point', reach: 42, core: 0, falloff: 2, strength: 1 });
  for (const d of [0, 5, 10, 21, 30, 41.9, 42, 50]) {
    const t = Math.min(1, d / 42);
    const old = d >= 42 ? 0 : (1 - t * t * (3 - 2 * t)) ** 2;
    expect(lightFalloff(d, r)).toBeCloseTo(old, 10);
  }
});

it('keeps full strength in the core and fades by the falloff after it', () => {
  const r = resolveLight({ reach: 40, core: 0.5, falloff: 1 }, 6, pack);
  expect(lightFalloff(0, r)).toBe(1);
  expect(lightFalloff(20, r)).toBe(1);
  expect(lightFalloff(30, r)).toBeCloseTo(0.5, 10);
  expect(lightFalloff(40, r)).toBe(0);
});

it('clamps to the ranges and the pack, and names what it clamped', () => {
  const spec = { reach: 200, core: 2, falloff: 0.1, strength: 9, cone: 5, edge: -1 };
  expect(resolveLight(spec, 6, pack)).toMatchObject({ reach: 96, core: 0.9, falloff: 0.5, strength: 1.5, cone: 10, edge: 0 });
  expect(outOfRange(spec, pack).map(o => [o.field, o.used])).toEqual([
    ['reach', 96], ['core', 0.9], ['falloff', 0.5], ['strength', 1.5], ['cone', 10], ['edge', 0],
  ]);
  expect(outOfRange({ reach: 40, aim: 450 }, pack)).toEqual([]);
});

it('lights a spot only inside its cone, softened over its edge', () => {
  const r = resolveLight({ shape: 'spot', aim: 90, cone: 60, edge: 0.5 }, 6, pack);
  expect(coneFactor(0, 10, r)).toBe(1);
  expect(coneFactor(10, 0, r)).toBe(0);
  const atEdge = Math.tan((25 * Math.PI) / 180);
  expect(coneFactor(atEdge * 10, 10, r)).toBeGreaterThan(0);
  expect(coneFactor(atEdge * 10, 10, r)).toBeLessThan(1);
  expect(coneFactor(10, 0, resolveLight({ shape: 'point' }, 6, pack))).toBe(1);
});

it('lights from the nearest point of an area light\'s box', () => {
  const box = { x0: 10, y0: 5, x1: 90, y1: 5 };
  expect(lightOrigin(50, 30, { shape: 'area', x: 50, y: 5, box })).toEqual({ x: 50, y: 5 });
  expect(lightOrigin(100, 30, { shape: 'area', x: 50, y: 5, box })).toEqual({ x: 90, y: 5 });
  expect(lightOrigin(100, 30, { shape: 'point', x: 50, y: 5, box })).toEqual({ x: 50, y: 5 });
});

it('reads a light from her props, and none when she sets none', () => {
  expect(lightFromProps({ light: 'spot', 'light-reach': 40, 'light-aim': 90, depth: 'near' })).toEqual({ shape: 'spot', reach: 40, aim: 90 });
  expect(lightFromProps({ light: 'beam', 'light-reach': 'far' })).toBeUndefined();
  expect(lightFromProps({ art: 'lamp' })).toBeUndefined();
});

it('picks the four lights nearest the screen by their emitting cells, in a stable order', () => {
  const at = (id: string, y0: number, y1 = y0) => ({ id, box: { x0: 0, y0, x1: 0, y1 } });
  const lights = [at('far', 500), at('a', 260), at('strip', 240, 600), at('b', 270), at('c', 280)];
  expect(pickLights(lights, { x: 0, y: 0, w: 100, h: 250 }).map(l => l.id)).toEqual(['strip', 'a', 'b', 'c']);
});
