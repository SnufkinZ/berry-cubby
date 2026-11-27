import { art1, rect as artRect, tile } from '../../../blocks/build';
import { requiresSharedScene } from '../../../blocks/playback';
import type { RenderNode } from '../../../protocol';
import { WARM_CABIN } from '../../../blocks/packs/warmCabin';
import { WARM_CABIN_SHADER } from '../../../blocks/packs/warmCabinShader';
import type { PageBox } from '../pageLayout';
import { sceneFor } from '../pageScene';
import { statusSampler } from '../statusBand';
import { projectScrollLayers, scrollLayers } from '../scrollLayers';

const rect = (id: string, x: number, y: number, w: number, h: number, scrollParent?: string): PageBox =>
  ({ id, x, y, w, h, content: { x, y, w, h }, scrollParent });

const scroll = { ...rect('scroll', 5, 10, 30, 20), scrollHeight: 100 };
const nested = { ...rect('nested', 7, 50, 10, 10, 'scroll'), scrollHeight: 30 };
const row = rect('row', 8, 52, 8, 8, 'nested');
const outside = rect('outside', 5, 0, 30, 9);

it('keeps nested viewports in their parent and places each row in local coordinates once', () => {
  const { outer, layers } = scrollLayers([outside, scroll, nested, row], id => id === 'row' || id === 'outside');
  expect(outer.map(b => b.id)).toEqual(['outside', 'scroll']);
  expect(layers[0].children.map(b => b.id)).toEqual(['nested']);
  expect(layers[0].layers[0].region.content).toEqual({ x: 2, y: 40, w: 10, h: 10 });
  expect(layers[0].layers[0].children[0].content).toEqual({ x: 1, y: 2, w: 8, h: 8 });
});

it('keeps paint crossing a viewport in the page compositor in either tree order', () => {
  const cover = rect('cover', 7, 12, 5, 5);
  for (const boxes of [[cover, scroll, nested, row], [scroll, nested, row, cover]]) {
    const scene = scrollLayers(boxes, id => id === 'row' || id === 'cover');
    expect(scene.layers).toHaveLength(0);
    expect(scene.outer).toEqual(boxes);
  }
});

it('finds cross-surface materials in variants as well as in the base art', () => {
  const art = art1(tile(1, 1, 'planks:oak'));
  expect(requiresSharedScene(art)).toBe(false);
  const light = tile(1, 1, 'glow');
  const water = tile(1, 1, 'water');
  expect(requiresSharedScene({ ...art, states: { pressed: { sheets: [light] } } })).toBe(true);
  expect(requiresSharedScene(art1(water))).toBe(true);
});

it('samples the visible content of an independently painted scroll layer', () => {
  const region = { ...rect('scroll', 0, 20, 100, 16), scrollHeight: 40 };
  const ink = rect('ink', 0, 36, 100, 16, 'scroll');
  const nodes = new Map<string, RenderNode>([
    ['scroll', { id: 'scroll', type: 'scroll', props: {}, children: ['ink'] }],
    ['ink', { id: 'ink', type: 'stack', props: {}, art: 'ink' }],
  ]);
  const boxes = [region, ink];
  const { layers, outer } = scrollLayers(boxes, id => id === 'ink');
  expect(layers).toHaveLength(1);
  expect(outer).toEqual([region]);
  function iconsAt(offset: number) {
    const projected = projectScrollLayers(boxes, layers, new Map(), new Map([['scroll', offset]]));
    const scene = sceneFor(projected, nodes, WARM_CABIN, () => art1(artRect(100, 16, 'paint:ink')),
      () => undefined, undefined, undefined, 60, 100);
    return statusSampler(scene.pieces, WARM_CABIN, 100)(20, 16, 12, WARM_CABIN_SHADER, false);
  }
  expect(iconsAt(0)).toBe('dark');
  expect(iconsAt(16)).toBe('light');
});
